import { cp, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Liquid } from 'liquidjs';
import MarkdownIt from 'markdown-it';
import anchor from 'markdown-it-anchor';
import { parse } from 'yaml';
import { renderStudioCodeBlock } from '../api/code_highlight.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = path.join(root, 'site'),
  dest = path.join(root, 'build/site');
const liquid = new Liquid({ root: path.join(source, '_includes'), jekyllInclude: true });
const md = new MarkdownIt({ html: true }).use(anchor, {
  slugify: (s) =>
    s
      .toLowerCase()
      .replace(/[^\w -]/g, '')
      .replace(/\s+/g, '-')
});
md.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx];
  return renderStudioCodeBlock(token.content, token.info);
};

const COPY_ROOTS = new Set(['assets', 'images', 'sitemap.xml']);
const SKIP_DIRS = new Set(['_includes', '_layouts', 'assets', 'images']);

async function collectFiles(dir, extPattern, skipRootDirs = null, prefix = '') {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) {
      if (!prefix && skipRootDirs?.has(entry.name)) continue;
      files.push(...(await collectFiles(path.join(dir, entry.name), extPattern, skipRootDirs, rel)));
      continue;
    }
    if (!prefix && entry.name === 'README.md') continue;
    if (extPattern.test(entry.name)) files.push(rel);
  }
  return files;
}

// Render all static Liquid and Markdown pages to build/site with clean extensionless canonical URLs.
export async function buildSite() {
  await mkdir(dest, { recursive: true });
  for (const name of COPY_ROOTS) {
    await cp(path.join(source, name), path.join(dest, name), { recursive: true });
  }
  const written = new Set();
  for (const rel of await collectFiles(source, /\.(md|html)$/, SKIP_DIRS)) {
    const raw = await readFile(path.join(source, rel), 'utf8');
    const match = /^---\r?\n([\s\S]*?)^---\r?\n/m.exec(raw);
    const page = match ? parse(match[1]) || {} : {};
    const outfile = rel.replace(/\.md$/, '.html');
    written.add(outfile);
    page.url = outfile === 'index.html' ? '/' : '/' + outfile.replace(/\.html$/, '');
    let content = match ? raw.slice(match.index + match[0].length) : raw;
    content = await liquid.parseAndRender(content, { page });
    if (rel.endsWith('.md')) content = md.render(content);
    if (page.layout) {
      const layout = await readFile(path.join(source, '_layouts', page.layout + '.html'), 'utf8');
      content = await liquid.parseAndRender(layout, { page, content });
    }
    const outPath = path.join(dest, outfile);
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, content);
  }
  for (const existing of await collectFiles(dest, /\.html$/, new Set(['assets', 'images']))) {
    if (!written.has(existing)) {
      await unlink(path.join(dest, existing)).catch(() => {});
    }
  }
  return dest;
}
if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) console.log(await buildSite());
