import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { highlightCode, renderStudioCodeBlock } from '../api/code_highlight.js';
import { renderMarkdown } from '../api/markdown.js';
import { buildSite } from '../scripts/build_site.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

function stripTags(html) {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function relLuminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  assert.ok(m, 'expected 6-digit hex color, got ' + hex);
  const n = parseInt(m[1], 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastRatio(fg, bg) {
  const l1 = relLuminance(fg);
  const l2 = relLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('highlightCode round-trips exact textContent and escapes HTML safely across all languages', () => {
  const samples = {
    decl: '// entities/heavy_rifle.decl\n{\n    type weapon\n    name "Heavy <Carbine> & \'Mod\'"\n    fire_interval 95\n    toybox true\n    edit {\n        firingInterval = 420;\n    }\n}',
    lua: '-- scripts/test.lua\napi = 1\nowns("entities/test")\nlocal hud = require("hud")\non.player_spawn("k", function(ply)\n  if ply:exists() and 1 < 2 then return true end\nend)',
    json: '{\n  "name": "Test & <Mod>",\n  "count": 42,\n  "enabled": true\n}',
    powershell: '$mod = "$env:LOCALAPPDATA\\snapmap-plus\\mods\\test"\npy md6.py rig.glb $mod --name knight',
    console: '// comment\nsh psel\nsh bss 0 renderModelInfo.customMaterial "textures/test"',
    tree: '%LOCALAPPDATA%\\snapmap-plus\\mods\\uac\\\n  mod.json\n  entities\\\n    crate.decl   (generated)'
  };

  for (const [lang, sample] of Object.entries(samples)) {
    const html = highlightCode(sample, lang);
    assert.ok(!html.includes('<Carbine>') && !html.includes('<Mod>'), `${lang} must escape raw HTML`);
    assert.ok(html.includes('class="tk-'), `${lang} must emit syntax token spans`);
    assert.equal(stripTags(html), sample, `${lang} stripped text must equal input verbatim`);
  }

  const blockHtml = renderStudioCodeBlock(samples.decl, 'decl');
  assert.ok(blockHtml.includes('class="code-block is-decl"'));
  assert.ok(!blockHtml.includes('code-badge') && !blockHtml.includes('code-dot'), 'dot language badge must be omitted');
  assert.ok(blockHtml.includes('<span class="code-file">entities/heavy_rifle.decl</span>'));
  assert.ok(blockHtml.includes('class="code-copy"'));

  const explicitHtml = renderStudioCodeBlock('{\n  type prop\n}', 'decl entities/glowing_crate.decl');
  assert.ok(explicitHtml.includes('<span class="code-file">entities/glowing_crate.decl</span>'));

  const communityLua = renderMarkdown('```lua\napi = 1\nlocal w = require("weapon")\n```');
  assert.ok(communityLua.includes('<pre data-lang="lua"><code class="language-lua">'));
  assert.ok(communityLua.includes('class="tk-builtin"'));
});

test('dark and light mode syntax and compatibility colors meet WCAG AA (>= 4.5:1) contrast', async () => {
  const css = await readFile(path.join(root, 'site/assets/site.css'), 'utf8');
  assert.ok(!css.includes('.guide-doc .guide-compat::before'), 'dot pseudo-element must be removed');

  const darkBlock = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] || '';
  const lightBlock = /:root\[data-theme="light"\]\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] || '';

  function readVars(block) {
    const map = {};
    for (const m of block.matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
      map[m[1]] = m[2];
    }
    return map;
  }

  const dark = readVars(darkBlock);
  const light = readVars(lightBlock);

  // Compatibility and Level 1/2/3 semantic text against both page background (--s-bg) and panel surface (--s-panel)
  for (const key of ['compat-vanilla', 'compat-level2', 'compat-plus']) {
    assert.ok(contrastRatio(dark[key], dark['s-bg']) >= 4.5, `dark ${key} vs s-bg`);
    assert.ok(contrastRatio(dark[key], dark['s-panel']) >= 4.5, `dark ${key} vs s-panel`);
    assert.ok(contrastRatio(light[key], light['s-bg']) >= 4.5, `light ${key} vs s-bg`);
    assert.ok(contrastRatio(light[key], light['s-panel']) >= 4.5, `light ${key} vs s-panel`);
  }
  assert.ok(!css.includes('border-left-width: 3px') && !css.includes('border-left: 3px solid'), 'no 3px colored left strips remain');

  // Syntax tokens against code block background (--panel-2)
  const tokenKeys = [
    'tk-cmt',
    'tk-key',
    'tk-json-key',
    'tk-str',
    'tk-num',
    'tk-bool',
    'tk-kw',
    'tk-type',
    'tk-fn',
    'tk-builtin',
    'tk-prop',
    'tk-path',
    'tk-var',
    'tk-const',
    'tk-ident',
    'tk-punc',
  ];
  for (const key of tokenKeys) {
    const dr = contrastRatio(dark[key], dark['panel-2']);
    const lr = contrastRatio(light[key], light['panel-2']);
    assert.ok(dr >= 4.5, `dark ${key} contrast ${dr.toFixed(2)} < 4.5`);
    assert.ok(lr >= 4.5, `light ${key} contrast ${lr.toFixed(2)} < 4.5`);
  }
});

test('built guide pages theme every code block, leave zero untagged flat text code blocks, and resolve every image', async () => {
  const dest = await buildSite();
  for (const rel of [
    'guides/player.html',
    'guides/modding.html',
    'guides/modding/weapons-and-skins.html',
    'guides/modding/demons.html',
    'guides/modding/modules-and-worlds.html',
    'guides/modding/converters-and-graphics.html',
    'guides/modding/api.html',
  ]) {
    const html = await readFile(path.join(dest, rel), 'utf8');
    assert.ok(html.includes('class="code-block '), `${rel} should render Studio code blocks`);
    assert.ok(!html.includes('class="code-block is-plain"'), `${rel} should have no unthemed plain code blocks`);
    assert.ok(!html.includes('code-badge') && !html.includes('code-dot'), `${rel} should have no dot language badges`);
    for (const bm of html.matchAll(/<div class="code-block [^"]+" data-lang="([^"]+)">([\s\S]*?)<\/div>/g)) {
      const [, lang, inner] = bm;
      const fm = /<span class="code-file">([^<]+)<\/span>/.exec(inner);
      assert.ok(fm && fm[1].trim().length > 0, `${rel} ${lang} code block must render a header title`);
      if (lang === 'decl' || lang === 'lua' || lang === 'json') {
        assert.match(fm[1], /\.(?:decl|lua|json)$/i, `${rel} ${lang} code block header (${fm[1]}) must be a filename with extension`);
      }
    }
    for (const m of html.matchAll(/<img\s+[^>]*src="(\/images\/[^"]+)"/g)) {
      const imgBuf = await readFile(path.join(dest, m[1].slice(1)));
      assert.ok(imgBuf.length > 1024, `${rel} image ${m[1]} should exist and be non-trivial`);
    }
  }
});
