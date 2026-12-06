import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Liquid } from 'liquidjs';
import MarkdownIt from 'markdown-it';
import anchor from 'markdown-it-anchor';
import { parse } from 'yaml';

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

// Render the existing Jekyll pages and shared includes on Windows as well as CI.
export async function buildSite() {
  await mkdir(dest, { recursive: true });
  for (const name of await readdir(source)) {
    if (['assets', 'images', 'sitemap.xml'].includes(name)) {
      await cp(path.join(source, name), path.join(dest, name), { recursive: true });
      continue;
    }
    if (name === 'README.md' || !/\.(md|html)$/.test(name)) continue;
    const raw = await readFile(path.join(source, name), 'utf8');
    const match = /^---\r?\n([\s\S]*?)^---\r?\n/m.exec(raw);
    const page = match ? parse(match[1]) || {} : {};
    const outfile = name.replace(/\.md$/, '.html');
    // Jekyll's page.url: the site root for index.html, the output path otherwise.
    page.url = outfile === 'index.html' ? '/' : '/' + outfile;
    let content = match ? raw.slice(match.index + match[0].length) : raw;
    content = await liquid.parseAndRender(content, { page });
    if (name.endsWith('.md')) content = md.render(content);
    if (page.layout) {
      const layout = await readFile(path.join(source, '_layouts', page.layout + '.html'), 'utf8');
      content = await liquid.parseAndRender(layout, { page, content });
    }
    await writeFile(path.join(dest, outfile), content);
  }
  return dest;
}
if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) console.log(await buildSite());
