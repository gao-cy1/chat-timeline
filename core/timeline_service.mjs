import { antigravityAdapter } from './antigravity_adapter.mjs';
import { codexAdapter } from './codex_adapter.mjs';

function plain(text) {
  return text.replace(/^\s*(?:[-+>]\s+|#{1,6}\s+)/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*`>~]/g, '').replace(/\s+/g, ' ').trim();
}

export function anchorText(text) {
  const lines = text.split(/\r?\n/).map(plain).filter(Boolean);
  const line = lines.find(value => Array.from(value).length >= 30) ?? lines.join(' ');
  return Array.from(line).slice(0, 60).join('').trimEnd();
}

function normalize(message) {
  const text = message.text ?? '';
  const characters = Array.from(plain(text));
  return { text, summary: characters.slice(0, 112).join('') + (characters.length > 112 ? '…' : ''),
    timestamp: message.timestamp ?? null, truncated: message.truncated ?? false, anchorText: anchorText(text) };
}

const contains = (text, query) => String(text ?? '').toLowerCase().includes(query);

export function createTimelineService({ antigravityDir, codexDir, archived } = {}) {
  const adapters = new Map([
    ['antigravity', antigravityAdapter(antigravityDir)],
    ['codex', codexAdapter(codexDir, { archived })]
  ]);
  return {
    async listSessions({ source = 'codex', query = '', includeSubagents = false } = {}) {
      const sessions = await adapters.get(source)?.list() ?? [];
      const keyword = query.trim().toLowerCase();
      return sessions.filter(item => (includeSubagents || !item.isSubagent) &&
        (contains(item.title, keyword) || contains(item.id, keyword)))
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id));
    },
    async getTimeline({ source = 'codex', sessionId, query = '', includeCommentary = false } = {}) {
      const turns = adapters.get(source)?.timeline(sessionId);
      if (!turns) return null;
      const keyword = query.trim().toLowerCase();
      return turns.map((turn, index) => ({ turn, turnIndex: index + 1 }))
        .filter(({ turn }) => !keyword || contains(turn.question.text, keyword) ||
          (!turn.answer.fromCommentary && contains(turn.answer.text, keyword)) ||
          (includeCommentary && turn.commentary.some(item => contains(item.text, keyword))))
        .map(({ turn, turnIndex }) => ({
        ...turn, turnIndex, question: normalize(turn.question),
        answer: { ...normalize(turn.answer), phaseOrStatus: turn.answer.phaseOrStatus ?? 'pending',
          toolCount: turn.answer.toolCount ?? 0, durationMs: turn.answer.durationMs,
          lastAgentMessage: turn.answer.lastAgentMessage }
      }));
    }
  };
}

const defaultService = createTimelineService();
export const { listSessions, getTimeline } = defaultService;

export async function apiResult(service, route, query) {
  const source = query.get('source') ?? 'codex';
  if (route === 'health') return { status: 200, body: { ok: true, service: 'chat-timeline' } };
  if (!['codex', 'antigravity'].includes(source)) return { status: 400, body: { error: '数据源无效' } };
  const options = { source, query: query.get('query') ?? '' };
  if (route === 'sessions') {
    const sessions = await service.listSessions({ ...options, includeSubagents: query.get('includeSubagents') === '1' });
    return { status: 200, body: { sessions } };
  }
  const sessionId = query.get('sessionId');
  if (!sessionId) return { status: 400, body: { error: '缺少会话 ID' } };
  const turns = await service.getTimeline({ ...options, sessionId, includeCommentary: query.get('includeCommentary') === '1' });
  return turns ? { status: 200, body: { turns } } : { status: 404, body: { error: '未找到会话' } };
}
