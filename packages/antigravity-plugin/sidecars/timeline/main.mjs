import { Response, SidecarApp } from 'sidecar_sdk';
import { existsSync, readFileSync } from 'node:fs';

const packaged = new URL('./lib/', import.meta.url);
const core = existsSync(new URL('core/timeline_service.mjs', packaged))
  ? new URL('core/', packaged) : new URL('../../../../core/', import.meta.url);
const web = existsSync(new URL('web/index.html', packaged))
  ? new URL('web/', packaged) : new URL('../../../../web/', import.meta.url);
const { apiResult, createTimelineService } = await import(new URL('timeline_service.mjs', core));
const service = createTimelineService();
const app = new SidecarApp();

for (const [route, file, type, encoding] of [
  ['/', 'index.html', 'text/html; charset=utf-8', 'utf8'],
  ['/styles.css', 'styles.css', 'text/css; charset=utf-8', 'utf8'],
  ['/favicon.svg', 'favicon.svg', 'image/svg+xml; charset=utf-8', 'utf8'],
  ['/favicon.png', 'favicon.png', 'image/png', null],
  ['/markdown.js', 'markdown.js', 'application/javascript; charset=utf-8', 'utf8'],
  ['/app.js', 'app.js', 'application/javascript; charset=utf-8', 'utf8']
]) {
  app.page(route, () => new Response(encoding ? readFileSync(new URL(file, web), encoding) : readFileSync(new URL(file, web)), {
    contentType: type
  }));
}

for (const route of ['sessions', 'timeline', 'health']) {
  app.api('/api/' + route, async data => {
    try {
      const query = new URLSearchParams(data);
      if (!query.has('source')) query.set('source', 'antigravity');
      if (route === 'timeline' && !query.get('sessionId')) {
        const fallbackId = data?.conversationId || app.config?.conversationId || '';
        if (fallbackId) query.set('sessionId', fallbackId);
      }
      const { body } = await apiResult(service, route, query);
      return body;
    } catch {
      return { error: '读取对话失败' };
    }
  }, 'GET');
}
await app.run();
