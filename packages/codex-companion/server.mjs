import http from 'node:http';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { parseArgs } from 'node:util';

const packaged = new URL('./lib/', import.meta.url);
const coreBase = existsSync(new URL('core/timeline_service.mjs', packaged))
  ? new URL('core/', packaged)
  : new URL('../../core/', import.meta.url);
const webBase = existsSync(new URL('web/index.html', packaged))
  ? new URL('web/', packaged)
  : new URL('../../web/', import.meta.url);

const { apiResult, createTimelineService } = await import(new URL('timeline_service.mjs', coreBase));

const { values } = parseArgs({ options: {
  port: { type: 'string', default: '17381' }, host: { type: 'string', default: '127.0.0.1' },
  'antigravity-dir': { type: 'string' }, 'codex-dir': { type: 'string' }
} });
const port = Number(values.port);
if (values.host !== '127.0.0.1' || !/^\d+$/.test(values.port) || port > 65535) {
  throw new Error('需要有效端口和环回地址 127.0.0.1');
}
const service = createTimelineService({ antigravityDir: values['antigravity-dir'], codexDir: values['codex-dir'] });
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
  ['/favicon.png', ['favicon.png', 'image/png']],
  ['/markdown.js', ['markdown.js', 'application/javascript']],
  ['/app.js', ['app.js', 'application/javascript']],
  ['/markdown.mjs', ['markdown.mjs', 'text/javascript']]
]);

function send(response, status, type, body) {
  response.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(body);
}

const server = http.createServer(async (request, response) => {
  const json = (status, body) => send(response, status, 'application/json', JSON.stringify(body));
  if (request.headers.host !== '127.0.0.1:' + server.address().port) return json(403, { error: '请求地址无效' });
  if (request.method !== 'GET') return json(405, { error: '仅支持 GET' });
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/preload.js') return send(response, 200, 'application/javascript', '// standalone mode\n');
    const asset = assets.get(url.pathname);
    if (asset) return send(response, 200, asset[1], await fs.readFile(new URL(asset[0], webBase)));
    const route = /^\/api\/(sessions|timeline|health)$/.exec(url.pathname);
    if (!route) return json(404, { error: '路径不存在' });
    const { status, body } = await apiResult(service, route[1], url.searchParams);
    json(status, body);
  } catch {
    json(500, { error: '读取对话失败' });
  }
});
server.listen(port, values.host, () => console.log('http://127.0.0.1:' + server.address().port));
process.stdin.on('data', chunk => {
  if (String(chunk).trim() === 'stop') {
    process.stdin.destroy();
    server.close();
  }
});
