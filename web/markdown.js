(() => {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const escapeHtml = text => text.replace(/[&<>"']/g, character => entities[character]);

  function renderMarkdown(text, { query = '', raw = false } = {}) {
    const literal = query.trim().replace(/[$.*+?^{}()|[\]\\]/g, '\\$&');
    const matches = literal ? new RegExp('(' + literal + ')', 'giu') : null;
    const plain = value => matches
      ? value.split(matches).map((part, index) => index % 2
        ? '<mark>' + escapeHtml(part) + '</mark>' : escapeHtml(part)).join('')
      : escapeHtml(value);

    if (raw) return '<pre>' + plain(text) + '</pre>';

    function inline(value, links = true) {
      const tokens = /\x60([^\x60\n]+)\x60|\[([^\]\n]+)\]\(([^)\n]*)\)|\*\*(.+?)\*\*|\*([^*\n]+)\*/g;
      let html = '';
      let start = 0;
      for (const match of value.matchAll(tokens)) {
        const [token, code, label, href, bold, italic] = match;
        html += plain(value.slice(start, match.index));
        if (code !== undefined) html += '<code>' + plain(code) + '</code>';
        else if (label !== undefined) {
          html += links && /^https?:\/\/[^\s\u0000-\u001f\u007f]+$/i.test(href)
            ? '<a href="' + escapeHtml(href) + '" target="_blank" rel="noopener noreferrer">' + inline(label, false) + '</a>'
            : plain(token);
        } else if (bold !== undefined) html += '<strong>' + inline(bold, links) + '</strong>';
        else html += '<em>' + inline(italic, links) + '</em>';
        start = match.index + token.length;
      }
      return html + plain(value.slice(start));
    }

    const listItem = line => /^ {0,3}(-|\d+\.)\s+(.+)$/.exec(line);
    const quote = /^ {0,3}>\s?/;
    const fenceStart = /^ {0,3}(\x60{3,})\s*([^\x60\s]*)\s*$/;
    const headingStart = /^(#{1,6})\s+(.+)$/;
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    for (let i = 0; i < lines.length;) {
      const line = lines[i++];
      if (!line.trim()) continue;
      const fence = fenceStart.exec(line);
      const heading = headingStart.exec(line);
      const item = listItem(line);
      if (fence) {
        const close = new RegExp('^ {0,3}\x60{' + fence[1].length + ',}\\s*$');
        const code = [];
        while (i < lines.length && !close.test(lines[i])) code.push(lines[i++]);
        const ending = i < lines.length && code.length ? '\n' : '';
        if (i < lines.length) i++;
        blocks.push('<div class="code-block"><div class="code-bar"><span>' + escapeHtml(fence[2]) +
          '</span><button type="button" data-copy-code>复制代码</button></div><pre><code>' +
          plain(code.join('\n') + ending) + '</code></pre></div>');
      } else if (heading) {
        const tag = 'h' + heading[1].length;
        blocks.push('<' + tag + '>' + inline(heading[2]) + '</' + tag + '>');
      } else if (item) {
        const tag = item[1] === '-' ? 'ul' : 'ol';
        const items = [item[2]];
        for (let next; i < lines.length && (next = listItem(lines[i])) && (next[1] === '-') === (tag === 'ul'); i++) {
          items.push(next[2]);
        }
        const start = tag === 'ol' ? ' start="' + item[1].slice(0, -1) + '"' : '';
        blocks.push('<' + tag + start + '>' + items.map(value => '<li>' + inline(value) + '</li>').join('') + '</' + tag + '>');
      } else if (quote.test(line)) {
        const items = [line.replace(quote, '')];
        while (i < lines.length && quote.test(lines[i])) items.push(lines[i++].replace(quote, ''));
        blocks.push('<blockquote>' + items.map(value => inline(value)).join('<br>') + '</blockquote>');
      } else {
        const paragraph = [line];
        while (i < lines.length && lines[i].trim() && !fenceStart.test(lines[i]) &&
               !headingStart.test(lines[i]) && !quote.test(lines[i]) && !listItem(lines[i])) {
          paragraph.push(lines[i++]);
        }
        blocks.push('<p>' + paragraph.map(value => inline(value)).join('<br>') + '</p>');
      }
    }
    return blocks.join('\n');
  }

  globalThis.ChatTimelineMarkdown = { renderMarkdown };
})();
