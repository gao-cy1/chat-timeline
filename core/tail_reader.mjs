import fs from 'node:fs';
import path from 'node:path';

function parseLine(buffer, project) {
  let record;
  try { record = JSON.parse(buffer.toString('utf8')); }
  catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  return project ? project(record) ?? undefined : record;
}

export class TailReader {
  #cache = new Map();

  constructor(limit = 64) {
    this.limit = limit;
  }

  read(file, { acceptFinalLine = false, project } = {}) {
    file = path.resolve(file);
    let fd;
    try {
      const stat = fs.statSync(file);
      let state = this.#cache.get(file);
      if (!state || project !== state.project || stat.dev !== state.dev || stat.ino !== state.ino ||
          stat.size < state.size || (stat.size === state.size && stat.mtimeMs !== state.mtimeMs)) {
        state = { dev: stat.dev, ino: stat.ino, project, size: 0, mtimeMs: -1,
          offset: 0, carryBuffer: Buffer.alloc(0), records: [] };
      }
      if (state.offset < stat.size) {
        fd = fs.openSync(file, 'r');
        const opened = fs.fstatSync(fd);
        if (opened.dev !== stat.dev || opened.ino !== stat.ino) return [];
        const chunk = Buffer.allocUnsafe(65536);
        let pending = state.carryBuffer.length ? [state.carryBuffer] : [];
        while (state.offset < stat.size) {
          const count = fs.readSync(fd, chunk, 0, Math.min(chunk.length, stat.size - state.offset), state.offset);
          if (!count) break;
          const bytes = chunk.subarray(0, count);
          let start = 0;
          for (let end = bytes.indexOf(10); end !== -1; end = bytes.indexOf(10, start)) {
            const fragment = bytes.subarray(start, end);
            const line = pending.length ? Buffer.concat([...pending, fragment]) : fragment;
            pending = [];
            const item = parseLine(line, project);
            if (item !== undefined) state.records.push(item);
            start = end + 1;
          }
          if (start < count) pending.push(Buffer.from(bytes.subarray(start)));
          state.offset += count;
        }
        state.carryBuffer = pending.length === 1 ? pending[0] : Buffer.concat(pending);
      }
      state.size = stat.size;
      state.mtimeMs = stat.mtimeMs;
      this.#cache.delete(file);
      this.#cache.set(file, state);
      if (this.#cache.size > this.limit) this.#cache.delete(this.#cache.keys().next().value);
      if (acceptFinalLine && state.carryBuffer.length) {
        const item = parseLine(state.carryBuffer, project);
        if (item !== undefined) return [...state.records, item];
      }
      return state.records;
    } catch (error) {
      this.#cache.delete(file);
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
      return [];
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
}
