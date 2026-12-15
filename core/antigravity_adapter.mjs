import fs from 'node:fs';
import { open } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { TailReader } from './tail_reader.mjs';

export function entries(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); }
  catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return [];
    throw error;
  }
}

export function contentText(value) {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value.map(part => typeof part === 'string' ? part :
    (part?.text ?? part?.input_text ?? part?.content ?? '')).join('');
}

export function cleanUserRequest(text) {
  const source = String(text ?? '');
  const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(source);
  if (reqMatch) return reqMatch[1].trim();
  return source
    .replace(/<(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>[\s\S]*?<\/(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>/gi, '')
    .trim();
}

const isExplicitUser = record => record?.type === 'USER_INPUT' && record.source === 'USER_EXPLICIT';

function projectAntigravityRecord(record) {
  if (!record) return;
  const { type, source, step_index, created_at, timestamp, status, truncated_fields } = record;
  const projected = { type, source, step_index, created_at, timestamp, status, truncated_fields };
  // Legacy full transcripts store replacement content keyed only by step_index.
  const legacyReplacement = type == null && step_index != null;
  if ((type === 'USER_INPUT' || type === 'PLANNER_RESPONSE' || legacyReplacement) && record.content != null) {
    const raw = contentText(record.content);
    projected.content = type === 'USER_INPUT' ? cleanUserRequest(raw) : raw;
  }
  if (Array.isArray(record.tool_calls)) {
    projected.toolNames = record.tool_calls.map(tool =>
      tool?.name || tool?.function?.name || tool?.tool_name || '工具调用');
  }
  return projected;
}

async function readTitle(file, stat) {
  let handle;
  try {
    handle = await open(file, 'r');
    const buffer = Buffer.allocUnsafe(Math.min(stat.size, 65536));
    let used = 0;
    let start = 0;
    const limit = Math.min(stat.size, buffer.length);
    while (used < limit) {
      const { bytesRead: count } = await handle.read(buffer, used, Math.min(4096, limit - used), null);
      if (!count) break;
      const end = used + count;
      for (let cursor = used; cursor < end; cursor++) {
        if (buffer[cursor] !== 10) continue;
        const line = buffer.toString('utf8', start, cursor);
        start = cursor + 1;
        let record;
        try { record = JSON.parse(line); }
        catch (error) {
          if (error instanceof SyntaxError) continue;
          throw error;
        }
        if (isExplicitUser(record)) return Array.from(cleanUserRequest(contentText(record.content))).slice(0, 40).join('');
      }
      used = end;
    }
    return '';
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
    return '';
  } finally {
    await handle?.close();
  }
}

export function antigravityAdapter(root = process.env.ANTIGRAVITY_BRAIN_DIR ||
  path.join(process.env.ANTIGRAVITY_GEMINI_DIR || path.join(os.homedir(), '.gemini'), 'antigravity', 'brain')) {
  const tail = new TailReader();
  const fullTail = new TailReader();
  const indexes = new WeakMap();
  const titles = new Map();
  let sessionCache;
  let scannedAt = -Infinity;
  let scanInProgress;
  let metadataCache = new Map();
  let metadataRequestedAt = -Infinity;
  const transcript = id => path.join(root, id, '.system_generated', 'logs', 'transcript.jsonl');

  function timeline(file) {
    const turns = [];
    let turn;
    let full;
    for (const record of tail.read(file, { project: projectAntigravityRecord })) {
      if (!record) continue;
      const user = isExplicitUser(record);
      const model = record.type === 'PLANNER_RESPONSE' && record.source === 'MODEL';
      if (!user && !model) continue;
      let text = record.content ?? '';
      let truncated = Boolean(record.truncated_fields && Object.keys(record.truncated_fields).length);
      if (truncated && record.step_index != null) {
        if (!full) {
          const records = fullTail.read(path.join(path.dirname(file), 'transcript_full.jsonl'), { project: projectAntigravityRecord, acceptFinalLine: true });
          full = indexes.get(records);
          if (!full) {
            full = new Map();
            indexes.set(records, full);
          }
          for (let i = full.sizeRead ?? 0; i < records.length; i++) {
            const item = records[i];
            if (item?.step_index != null) full.set(item.step_index, item);
          }
          full.sizeRead = records.length;
        }
        const restored = full.get(record.step_index);
        if (restored?.content != null) {
          text = restored.content;
          truncated = Boolean(restored.truncated_fields && Object.keys(restored.truncated_fields).length);
        }
      }
      const message = { text, timestamp: record.created_at ?? record.timestamp, truncated };
      if (user) {
        turn = { turnId: String(record.step_index ?? turns.length + 1), question: message, answer: {}, commentary: [] };
        turns.push(turn);
      } else if (turn) {
        if (text.trim()) {
          if (turn.answer.text) turn.commentary.push(turn.answer);
          turn.answer = { ...message, phaseOrStatus: record.status || 'final_answer', toolCount: turn.answer.toolCount };
        } else if (record.toolNames?.length) {
          turn.answer.toolCount = (turn.answer.toolCount ?? 0) + record.toolNames.length;
          turn.commentary.push({ ...message, text: record.toolNames.join(' · ') });
        }
      }
    }
    return turns;
  }

  async function metadata() {
    const { ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: token } = process.env;
    if (!address || !token) return new Map();
    try {
      const url = new URL(address.includes('://') ? address : 'http://' + address);
      url.pathname = '/product.v1.ConversationService/ListConversations';
      const response = await fetch(url, {
        method: 'POST', body: '{}', redirect: 'error', signal: AbortSignal.timeout(1500),
        headers: { 'content-type': 'application/json', 'x-antigravity-csrf-token': token }
      });
      if (response.ok) {
        const { conversations = [] } = await response.json();
        return new Map(conversations.map(item => [item.conversationId ?? item.id, item]));
      }
    } catch {}
    return new Map();
  }

  async function scanSessions() {
    const seen = new Set();
    const sessions = await Promise.all(entries(root).filter(entry => entry.isDirectory()).map(async ({ name: id }) => {
      const file = transcript(id);
      const stat = fs.statSync(file, { throwIfNoEntry: false });
      if (!stat?.isFile()) return null;
      seen.add(id);
      let cached = titles.get(id);
      if (!cached || cached.ino !== stat.ino || cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size) {
        cached = { ino: stat.ino, mtimeMs: stat.mtimeMs, size: stat.size, title: await readTitle(file, stat) };
        titles.set(id, cached);
      }
      return { id, title: cached.title || id, updatedAt: stat.mtime.toISOString() };
    }));
    for (const id of titles.keys()) if (!seen.has(id)) titles.delete(id);
    // Keep host I/O out of the local transcript scan.
    if (performance.now() - metadataRequestedAt >= 4000) {
      metadataRequestedAt = performance.now();
      setImmediate(() => { void metadata().then(result => { metadataCache = result; }); });
    }
    return sessions.filter(Boolean);
  }

  return {
    async list() {
      if (performance.now() - scannedAt >= 4000) {
        scanInProgress ??= scanSessions().then(sessions => {
          sessionCache = sessions;
          scannedAt = performance.now();
        }).finally(() => { scanInProgress = undefined; });
        await scanInProgress;
      }
      return sessionCache.map(session => ({ ...session,
        title: metadataCache.get(session.id)?.title || session.title,
        runState: metadataCache.get(session.id)?.runState }));
    },
    timeline(id) {
      if (!id || id === '.' || id === '..' || /[\\/:]/.test(id) || !entries(root).some(entry => entry.isDirectory() && entry.name === id)) return null;
      const file = transcript(id);
      return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ? timeline(file) : null;
    }
  };
}
