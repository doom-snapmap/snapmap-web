// Parse a small Markdown vocabulary. Every text and attribute value is escaped at emission.
import { highlightCode, normalizeLang } from './code_highlight.js';

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => entities[character]);
}

function destination(raw) {
  if (/[\s\\<>"'\u0000-\u001f]/.test(raw)) return null;
  if (/^\/media\/community\/[A-Za-z0-9_%./-]+$/.test(raw) && !/(?:^|\/)\.\.?(?:\/|$)|\/\/|%2e/i.test(raw)) return raw;
  if (!/^https?:\/\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.username || url.password ? null : url.href;
  } catch {
    return null;
  }
}

// Bounded spans keep malformed, repeated opening delimiters cheap to scan.
const token =
  /\\([\\`*_~\[\]])|`([^`\n]{1,1000})`|(!?)\[([^\]\n]{0,512})\]\(([^\s()]{1,2048})\)|\*\*([^*\n]{1,2000})\*\*|~~([^~\n]{1,2000})~~|\*([^*\n]{1,2000})\*|(https?:\/\/[^\s<>"'()\[\]]{1,2048})/g;
function inline(line) {
  let html = '',
    end = 0;
  for (const item of line.matchAll(token)) {
    html += escapeHtml(line.slice(end, item.index));
    const [, escaped, code, image, label, link, strong, strike, italic, bare] = item;
    if (escaped) html += escapeHtml(escaped);
    else if (code) html += '<code>' + escapeHtml(code) + '</code>';
    else if (link || bare) {
      const url = destination(link || bare);
      if (!url) html += escapeHtml(item[0]);
      else if (image) html += '<img loading="lazy" src="' + escapeHtml(url) + '" alt="' + escapeHtml(label) + '">';
      else
        html +=
          '<a rel="ugc nofollow noopener" href="' + escapeHtml(url) + '">' + escapeHtml(label ?? bare) + '</a>';
    } else {
      const tag = strong ? 'strong' : strike ? 'del' : 'em';
      html += '<' + tag + '>' + escapeHtml(strong || strike || italic) + '</' + tag + '>';
    }
    end = item.index + item[0].length;
  }
  return html + escapeHtml(line.slice(end));
}

export function renderMarkdown(value) {
  const lines = String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const output = [];
  let block = '',
    fenceLang = '',
    content = [];
  function flush() {
    if (block === 'pre') {
      const raw = content.join('\n');
      const lang = normalizeLang(fenceLang);
      if (lang && lang !== 'text') {
        output.push('<pre data-lang="' + escapeHtml(lang) + '"><code class="language-' + escapeHtml(lang) + '">' + highlightCode(raw, lang) + '</code></pre>');
      } else {
        output.push('<pre><code>' + escapeHtml(raw) + '</code></pre>');
      }
    }
    else if (block)
      output.push(
        '<' +
          block +
          '>' +
          content.join(block === 'p' || block === 'blockquote' ? '<br>' : '') +
          '</' +
          block +
          '>'
      );
    block = '';
    fenceLang = '';
    content = [];
  }
  for (const line of lines) {
    const fence = /^\s{0,3}```\s*([A-Za-z0-9_-]*)\s*$/.exec(line);
    if (fence || (block === 'pre' && /^\s{0,3}```/.test(line))) {
      const closing = block === 'pre';
      flush();
      if (!closing) {
        block = 'pre';
        fenceLang = fence ? fence[1] : '';
      }
    } else if (block === 'pre') content.push(line);
    else if (!line.trim()) flush();
    else if (/^#{1,6} /.test(line)) {
      flush();
      const level = line.indexOf(' ');
      output.push('<h' + level + '>' + inline(line.slice(level + 1)) + '</h' + level + '>');
    } else if (/^---+$/.test(line.trim())) {
      flush();
      output.push('<hr>');
    } else {
      const list = line.match(/^\s{0,8}([-*]|\d+\.)\s+(.+)$/);
      const quote = line.match(/^>\s?(.*)$/);
      const next = list ? (/\d/.test(list[1]) ? 'ol' : 'ul') : quote ? 'blockquote' : 'p';
      if (next !== block) {
        flush();
        block = next;
      }
      content.push(list ? '<li>' + inline(list[2]) + '</li>' : inline(quote ? quote[1] : line));
    }
  }
  flush();
  return output.join('\n');
}
