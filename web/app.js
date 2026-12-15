(async () => {
const { renderMarkdown } = globalThis.ChatTimelineMarkdown;

const el = id => document.getElementById(id);
const source = el('source');
const session = el('session');
const keyword = el('keyword');
const follow = el('follow');
const subagents = el('subagents');
const preview = el('preview');
const params = new URLSearchParams(location.search);
const sourceLocked = params.get('lock') === '1' && ['codex', 'antigravity'].includes(params.get('source'));
source.value = params.get('source') === 'antigravity' ? 'antigravity' : 'codex';

let current = '';
let activeThreadId = '';
let selected = 0;
let turns = [];
let requestedTurn = /^\d+$/.test(params.get('turn')) ? Number(params.get('turn')) : 0;
let detailOpen = false;
let reversed = false;
let raw = false;
let scrollToLatest = true;
let listScroll = 0;
const list = document.querySelector('.index');
let revision = 0;
let searchTimer;
let toastTimer;

function syncHost() {
  const host = window.sidecar;
  for (const field of ['session-search', 'session', 'follow']) el(field + '-field').hidden = Boolean(host);
  el('source-field').hidden = Boolean(host) || sourceLocked;
  if (host) source.value = 'antigravity';
  const lockedStandalone = !host && sourceLocked;
  document.body.classList.toggle('source-locked', lockedStandalone);
  if (lockedStandalone && source.value === 'codex') {
    document.title = 'Codex 对话时间轴';
    const heading = document.querySelector('header h1');
    if (heading) heading.textContent = 'Codex 对话时间轴';
  }
  el('subagent-field').hidden = source.value !== 'codex';
  return host;
}

async function api(route, options) {
  const url = '/api/' + route + '?' + new URLSearchParams(options);
  const response = await (window.sidecar?.fetch ? window.sidecar.fetch(url) : fetch(url));
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '加载失败');
  return result;
}

function highlight(parent, text) {
  const query = keyword.value.trim();
  if (!query) { parent.textContent = text; return; }
  const escaped = Array.from(query, character => '\\^$.*+?()[]{}|'.includes(character) ? '\\' + character : character).join('');
  const parts = text.split(new RegExp('(' + escaped + ')', 'giu'));
  parts.forEach((part, index) => {
    if (index % 2) {
      const mark = document.createElement('mark');
      mark.textContent = part;
      parent.append(mark);
    } else parent.append(part);
  });
}

function dateText(value) {
  const date = new Date(value);
  return !value || Number.isNaN(+date) ? '' : date.toLocaleString('zh-CN', { hour12: false });
}

const statuses = { pending: '等待回答', commentary: '进行中 · 最新播报', completed: '已完成',
  final_answer: '回答', aborted: '已中止' };

function toast(text) {
  clearTimeout(toastTimer);
  el('toast').textContent = text;
  el('toast').hidden = false;
  toastTimer = setTimeout(() => { el('toast').hidden = true; }, 1800);
}

const copyDialog = el('copy-dialog');
const copyText = el('copy-text');
el('copy-close').onclick = () => {
  if (typeof copyDialog.close === 'function') copyDialog.close();
  else {
    copyDialog.removeAttribute('open');
    copyDialog.hidden = true;
  }
};
copyDialog.addEventListener('close', () => {
  copyDialog.hidden = true;
  copyText.value = '';
});

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制');
    return;
  } catch {}
  const temporary = document.createElement('textarea');
  const focus = document.activeElement;
  temporary.className = 'clipboard-buffer';
  temporary.value = text;
  temporary.readOnly = true;
  document.body.append(temporary);
  let copied = false;
  try {
    temporary.select();
    copied = document.execCommand('copy');
  } catch {} finally {
    temporary.remove();
    focus?.focus();
  }
  if (copied) {
    toast('已复制');
    return;
  }
  copyText.value = text;
  copyDialog.hidden = false;
  if (!copyDialog.hasAttribute('open')) {
    if (typeof copyDialog.showModal === 'function') copyDialog.showModal();
    else copyDialog.setAttribute('open', '');
  }
  copyText.focus();
  copyText.select();
}

function button(label, action, disabled = false) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.onclick = action;
  element.disabled = disabled;
  return element;
}

function messageBody(text) {
  const body = document.createElement('div');
  body.className = 'message';
  body.innerHTML = renderMarkdown(text, { query: keyword.value, raw });
  return body;
}

preview.addEventListener('click', event => {
  const control = event.target.closest('[data-copy-code]');
  if (control) copy(control.closest('.code-block').querySelector('code').textContent);
});

function selectTurn(turn) {
  if (list.clientHeight) listScroll = list.scrollTop;
  selected = turn.turnIndex;
  detailOpen = true;
  preview.scrollTop = 0;
  render();
}

function renderPreview() {
  const index = turns.findIndex(item => item.turnIndex === selected);
  const turn = turns[index];
  const open = preview.querySelector('details')?.open;
  const previous = preview.dataset.turn;
  preview.replaceChildren();
  if (!turn) { preview.textContent = '暂无可预览的轮次'; return; }
  preview.dataset.turn = String(selected);
  const navigation = document.createElement('div');
  navigation.className = 'actions detail-nav';
  const back = button('← 返回时间轴', () => {
    detailOpen = false;
    render();
    el('turns').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  });
  back.className = 'back';
  navigation.append(back, button('上一轮', () => selectTurn(turns[index - 1]), index === 0),
    button('下一轮', () => selectTurn(turns[index + 1]), index === turns.length - 1),
    button(raw ? '原文' : '渲染', () => {
      raw = !raw;
      renderPreview();
      preview.querySelector('.detail-nav button:last-child').focus();
    }));
  navigation.lastElementChild.setAttribute('aria-label', raw ? '切换到渲染' : '切换到原文');
  preview.append(navigation);
  const actions = document.createElement('div');
  actions.className = 'actions';
  for (const [label, text] of [
    ['复制提问锚点', turn.question.anchorText],
    ['复制回答锚点', turn.answer.anchorText],
    ['复制本轮 Q&A', '提问\n' + turn.question.text + '\n\n回答\n' + turn.answer.text]
  ]) {
    actions.append(button(label, () => copy(text), !text));
  }
  preview.append(actions);
  for (const [label, message] of [['提问', turn.question], [statuses[turn.answer.phaseOrStatus] ?? '回答', turn.answer]]) {
    const heading = document.createElement('h2');
    heading.textContent = label + (message.truncated ? '（已截断）' : '');
    preview.append(heading, messageBody(message.text || '暂无正文'));
  }
  if (el('commentary').checked && turn.commentary.length) {
    const details = document.createElement('details');
    details.open = previous === String(selected) && Boolean(open);
    const summary = document.createElement('summary');
    summary.textContent = '中间播报（' + turn.commentary.length + '）';
    details.append(summary);
    for (const item of turn.commentary) {
      details.append(messageBody(item.text));
    }
    preview.append(details);
  }
}

function render() {
  if (list.clientHeight) listScroll = list.scrollTop;
  if (requestedTurn && turns.length) {
    if (turns.some(turn => turn.turnIndex === requestedTurn)) {
      selected = requestedTurn;
      detailOpen = true;
    }
    requestedTurn = 0;
  }
  if (!turns.some(turn => turn.turnIndex === selected)) selected = turns.at(-1)?.turnIndex ?? 0;
  document.body.classList.toggle('detail-open', detailOpen && Boolean(selected));
  const rows = document.createDocumentFragment();
  for (const turn of reversed ? [...turns].reverse() : turns) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.className = 'turn';
    button.setAttribute('aria-pressed', String(turn.turnIndex === selected));
    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = '#' + turn.turnIndex + ' · ' + dateText(turn.question.timestamp);
    if (turn.answer.toolCount) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = turn.answer.toolCount + ' 次工具调用';
      meta.append(badge);
    }
    button.append(meta);
    for (const [label, summary, cls] of [['问', turn.question.summary, 'turn-q'], ['答', turn.answer.summary, 'turn-a']]) {
      const line = document.createElement('span');
      line.className = cls;
      highlight(line, label + ' · ' + (summary || '等待回答'));
      button.append(line);
    }
    button.onclick = () => {
      selectTurn(turn);
      const back = preview.querySelector('.back');
      if (back?.offsetWidth) back.focus();
      else el('turns').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    };
    li.append(button);
    rows.append(li);
  }
  el('turns').replaceChildren(rows);
  if (list.clientHeight) {
    list.scrollTop = scrollToLatest ? (reversed ? 0 : list.scrollHeight) : listScroll;
    if (turns.length) scrollToLatest = false;
  }
  renderPreview();
}

function renderThreadPills(groupSession) {
  const box = el('thread-pills');
  const sides = groupSession?.sideThreads ?? [];
  if (!groupSession || !sides.length) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  box.hidden = false;
  const items = [{ id: groupSession.id, label: '主对话' }, ...sides.map(side => ({ id: side.id, label: '侧边 · ' + side.title }))];
  const buttons = items.map(item => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pill';
    btn.textContent = item.label;
    btn.title = item.label;
    btn.setAttribute('aria-pressed', String(item.id === activeThreadId));
    btn.onclick = () => {
      if (activeThreadId === item.id) return;
      activeThreadId = item.id;
      refresh();
    };
    return btn;
  });
  box.replaceChildren(...buttons);
}

let rendered = '';
let renderedSession = '';
async function refresh() {
  const ticket = ++revision;
  const host = syncHost();
  const activeSource = source.value;
  const query = keyword.value;
  const includeCommentary = el('commentary').checked ? '1' : '0';
  try {
    let next = host?.conversationId ?? '';
    let groupSession = null;
    if (!host) {
      const { sessions } = await api('sessions', { source: activeSource, includeSubagents: subagents.checked ? '1' : '0' });
      if (ticket !== revision) return;
      const search = el('session-search').value.trim().toLowerCase();
      const matches = sessions.filter(item =>
        (item.title + ' ' + item.id + ' ' + (item.sideThreads ?? []).map(s => s.title).join(' ')).toLowerCase().includes(search));
      next = follow.checked ? sessions[0]?.id : (sessions.some(item => item.id === current) ? current : matches[0]?.id);
      const shown = sessions.filter(item => item.id === next || matches.includes(item));
      const kindLabels = { guardian: '（护栏审查）', exec: '（exec 工单）', automation: '（自动化）', side: '（侧边聊天）' };
      const options = shown.map(item => {
        const tag = kindLabels[item.kind] ?? (item.isSubagent ? '（子代理）' : '');
        const sideSuffix = item.sideThreads?.length ? `（+${item.sideThreads.length} 侧边）` : '';
        return new Option(item.title + tag + sideSuffix, item.id);
      });
      if (JSON.stringify(options.map(item => [item.value, item.text])) !== session.dataset.options) {
        session.replaceChildren(...options);
        session.dataset.options = JSON.stringify(options.map(item => [item.value, item.text]));
      }
      session.value = next ?? '';
      groupSession = sessions.find(item => item.id === next) ?? null;
    }
    if (next !== current) {
      activeThreadId = next ?? '';
    } else if (groupSession) {
      const validIds = new Set([groupSession.id, ...(groupSession.sideThreads ?? []).map(s => s.id)]);
      if (!validIds.has(activeThreadId)) activeThreadId = groupSession.id;
    } else {
      activeThreadId = next ?? '';
    }
    renderThreadPills(groupSession);
    const targetId = activeThreadId || next;
    const result = targetId ? await api('timeline', { source: activeSource, sessionId: targetId, query, includeCommentary }) : { turns: [] };
    if (ticket !== revision) return;
    current = next ?? '';
    const sessionKey = JSON.stringify([activeSource, current, targetId]);
    if (renderedSession !== sessionKey) {
      renderedSession = sessionKey;
      selected = 0;
      detailOpen = false;
      scrollToLatest = true;
      preview.scrollTop = 0;
    }
    turns = result.turns;
    const snapshot = JSON.stringify([sessionKey, query, includeCommentary, turns]);
    if (snapshot !== rendered) { render(); rendered = snapshot; }
    el('status').textContent = next ? turns.length + ' 轮对话' : (host ? '正在连接当前会话…' : '暂无可用会话');
  } catch (error) {
    if (ticket !== revision) return;
    turns = [];
    rendered = '';
    render();
    el('status').textContent = error.message;
  }
}

source.onchange = () => { current = ''; refresh(); };
session.onchange = () => { current = session.value; follow.checked = false; refresh(); };
follow.onchange = subagents.onchange = refresh;
el('commentary').onchange = refresh;
el('order').onclick = () => {
  reversed = !reversed;
  el('order').textContent = reversed ? '倒序' : '正序';
  scrollToLatest = true;
  render();
};
for (const field of [keyword, el('session-search')]) field.oninput = () => {
  revision++;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(refresh, 120);
};
await refresh();
setInterval(refresh, 2500);
})();

