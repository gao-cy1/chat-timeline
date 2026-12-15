import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TailReader } from './tail_reader.mjs';
import { contentText, entries } from './antigravity_adapter.mjs';

function* rollouts(dir) {
  for (const entry of entries(dir)) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* rollouts(file);
    else if (entry.isFile() && /^rollout-.*\.jsonl$/.test(entry.name)) yield file;
  }
}

const toolCalls = new Set(['function_call', 'custom_tool_call', 'web_search_call']);

function projectRecord(record) {
  const payload = record?.payload;
  if (!payload) return;
  const { type, timestamp } = record;
  const { type: kind, role, phase, turn_id, duration_ms, last_agent_message } = payload;
  const order = record.metadata?.user_input_order ?? payload.metadata?.user_input_order;
  let text;
  if (type === 'response_item' && kind === 'message' &&
      (role === 'assistant' || (role === 'user' && order != null))) {
    text = contentText(payload.content);
  } else if (type === 'event_msg' && kind === 'user_message') {
    text = contentText(payload.message ?? payload.content);
  } else if (!(type === 'response_item' && toolCalls.has(kind)) &&
             !(type === 'event_msg' && ['task_complete', 'turn_aborted'].includes(kind))) {
    return;
  }
  return { type, timestamp, order, text, payload: { type: kind, role, phase, turn_id, duration_ms, last_agent_message } };
}

function assemble(records) {
  const turns = [];
  let turn;
  let userKind;
  for (const record of records) {
    const payload = record?.payload;
    if (!payload) continue;
    const { type, timestamp, order, text } = record;
    const message = type === 'response_item' && payload.type === 'message';
    const event = type === 'event_msg';
    const modern = message && payload.role === 'user' && order != null;
    const legacy = event && payload.type === 'user_message';
    if (modern || legacy) {
      if (!text.trim() || text.trim().startsWith('Side conversation boundary.')) continue;
      const kind = modern ? 'modern' : 'legacy';
      if (turn && userKind && userKind !== kind && turn.question.text === text) {
        if (modern) turn.question = { text, timestamp };
        userKind = undefined;
        continue;
      }
      turn = { turnId: String(payload.turn_id ?? order ?? turns.length + 1),
        question: { text, timestamp }, answer: {}, commentary: [] };
      turns.push(turn);
      userKind = kind;
    } else if (turn && message && payload.role === 'assistant') {
      userKind = undefined;
      if (!text.trim()) continue;
      if (payload.phase === 'commentary') turn.commentary.push({ text, timestamp });
      else if (!payload.phase || payload.phase === 'final_answer') {
        Object.assign(turn.answer, { text, timestamp, phaseOrStatus: 'final_answer' });
      }
    } else if (turn && event && payload.type === 'task_complete') {
      userKind = undefined;
      const fallback = payload.last_agent_message;
      if (!turn.answer.text && typeof fallback === 'string' && fallback.trim()) {
        Object.assign(turn.answer, { text: fallback, timestamp });
      }
      Object.assign(turn.answer, { phaseOrStatus: 'completed', durationMs: payload.duration_ms, lastAgentMessage: fallback });
    } else if (turn && event && payload.type === 'turn_aborted') {
      userKind = undefined;
      turn.answer.phaseOrStatus = 'aborted';
    } else if (turn && type === 'response_item' && toolCalls.has(payload.type)) {
      userKind = undefined;
      turn.answer.toolCount = (turn.answer.toolCount ?? 0) + 1;
    }
  }
  for (const item of turns) {
    const latest = item.commentary.at(-1);
    if (!item.answer.text && latest) Object.assign(item.answer, latest, {
      fromCommentary: true, phaseOrStatus: item.answer.phaseOrStatus ?? 'commentary'
    });
  }
  return turns;
}

function classifyCodexSession(meta) {
  if (meta?.thread_source === 'guardian_review' || meta?.source?.subagent?.other === 'guardian') return 'guardian';
  if (meta?.source === 'exec') return 'exec';
  if (meta?.thread_source === 'automation') return 'automation';
  if (meta?.attached_thread === true && meta?.forked_from_id) return 'side';
  if (meta?.thread_source === 'subagent' || Boolean(meta?.source?.subagent) || Boolean(meta?.parent_thread_id)) return 'subagent';
  return 'main';
}

export function codexAdapter(root = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), { archived = false } = {}) {
  const tail = new TailReader();
  const indexReader = new TailReader();
  const headers = new Map();
  let sessionCache;
  let scannedAt = -Infinity;

  function scanSessions() {
    const index = new Map(indexReader.read(path.join(root, 'session_index.jsonl'), { acceptFinalLine: true })
      .filter(item => item?.id).map(item => [item.id, item]));
    const result = new Map();
    const dirs = archived ? ['sessions', 'archived_sessions'] : ['sessions'];
    const seen = new Set();
    for (const dir of dirs) {
      for (const file of rollouts(path.join(root, dir))) {
        const stat = fs.statSync(file, { throwIfNoEntry: false });
        if (!stat) continue;
        seen.add(file);
        let header = headers.get(file);
        if (!header || header.ino !== stat.ino || stat.size < header.size ||
            (stat.size === header.size && stat.mtimeMs !== header.mtimeMs)) {
          let meta;
          try {
            const first = fs.openSync(file, 'r');
            try {
              const chunks = [];
              const buffer = Buffer.alloc(4096);
              let count;
              while ((count = fs.readSync(first, buffer)) > 0) {
                const end = buffer.subarray(0, count).indexOf(10);
                chunks.push(Buffer.from(buffer.subarray(0, end === -1 ? count : end)));
                if (end !== -1) {
                  const record = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                  if (record?.type === 'session_meta' && record.payload) {
                    const { id, thread_source, source, parent_thread_id, attached_thread, forked_from_id } = record.payload;
                    meta = { id, thread_source, source, parent_thread_id, attached_thread, forked_from_id };
                  }
                  break;
                }
              }
            } finally { fs.closeSync(first); }
          } catch (error) {
            if (!(error instanceof SyntaxError) && error.code !== 'ENOENT') throw error;
          }
          header = { meta, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs };
          if (meta) headers.set(file, header);
        }
        header.size = stat.size;
        header.mtimeMs = stat.mtimeMs;
        const id = header.meta?.id ?? path.basename(file, '.jsonl');
        const item = index.get(id);
        const updatedAt = Date.parse(item?.updated_at) > stat.mtimeMs ? item.updated_at : stat.mtime.toISOString();
        const kind = classifyCodexSession(header.meta);
        if (!result.has(id)) result.set(id, { id, file, title: item?.thread_name || id, updatedAt,
          kind, attachedTo: kind === 'side' ? header.meta?.forked_from_id : undefined,
          isSubagent: !['main', 'side'].includes(kind) });
      }
    }
    for (const file of headers.keys()) if (!seen.has(file)) headers.delete(file);
    sessionCache = result;
    scannedAt = performance.now();
    return sessionCache;
  }

  return {
    list() {
      const sessions = performance.now() - scannedAt < 4000 ? sessionCache : scanSessions();
      const map = new Map();
      const sides = [];
      for (const { file, ...session } of sessions.values()) {
        if (session.kind === 'side' && session.attachedTo) sides.push(session);
        else map.set(session.id, { ...session, sideThreads: [] });
      }
      for (const side of sides) {
        const parent = map.get(side.attachedTo);
        if (parent) {
          parent.sideThreads.push({ id: side.id, title: side.title, updatedAt: side.updatedAt });
          if (Date.parse(side.updatedAt) > Date.parse(parent.updatedAt)) parent.updatedAt = side.updatedAt;
        } else {
          map.set(side.id, { ...side, sideThreads: [] });
        }
      }
      for (const session of map.values()) {
        if (session.sideThreads.length > 1) {
          session.sideThreads.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
        }
      }
      return [...map.values()];
    },
    timeline(id) {
      const session = sessionCache?.get(id) ?? scanSessions().get(id);
      return session ? assemble(tail.read(session.file, { project: projectRecord })) : null;
    }
  };
}
