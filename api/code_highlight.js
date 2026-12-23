// Shared zero-dependency syntax highlighter and Studio code-frame renderer for static guides and Worker Markdown.
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeCodeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ENTITIES[ch]);
}

const LANG_ALIASES = {
  decl: 'decl',
  doomdecl: 'decl',
  entitydef: 'decl',
  lua: 'lua',
  json: 'json',
  jsonc: 'json',
  powershell: 'powershell',
  ps1: 'powershell',
  pwsh: 'powershell',
  sh: 'shell',
  bash: 'shell',
  shell: 'shell',
  console: 'console',
  doomconsole: 'console',
  tree: 'tree',
};

const THEME_META = {
  decl: { theme: 'is-decl', fallbackTitle: 'entity.decl' },
  lua: { theme: 'is-lua', fallbackTitle: 'script.lua' },
  json: { theme: 'is-json', fallbackTitle: 'mod.json' },
  powershell: { theme: 'is-shell', fallbackTitle: 'PowerShell' },
  shell: { theme: 'is-shell', fallbackTitle: 'Shell' },
  console: { theme: 'is-shell', fallbackTitle: 'DOOM Console' },
  tree: { theme: 'is-tree', fallbackTitle: 'mods/' },
  text: { theme: 'is-plain', fallbackTitle: 'snippet.txt' },
};

export function normalizeLang(raw) {
  const key = String(raw ?? '')
    .trim()
    .split(/\s+/)[0]
    .toLowerCase();
  return LANG_ALIASES[key] || (key === 'text' || key === 'plaintext' || key === 'txt' ? 'text' : '');
}

function span(cls, text) {
  return cls ? '<span class="' + cls + '">' + escapeCodeHtml(text) + '</span>' : escapeCodeHtml(text);
}

function renderSpans(source, tokens) {
  let out = '';
  let pos = 0;
  for (const tk of tokens) {
    if (tk.start > pos) out += escapeCodeHtml(source.slice(pos, tk.start));
    out += span(tk.cls, source.slice(tk.start, tk.end));
    pos = tk.end;
  }
  if (pos < source.length) out += escapeCodeHtml(source.slice(pos));
  return out;
}

// ---------- 1. Decl Editor (both raw DOOM `key = value;` decls and Snapmap+ `type <kind>` archetypes) ----------

const DECL_DIRECTIVES = new Set([
  'type',
  'inherit',
  'class',
  'entityDef',
  'entity',
  'edit',
  'editorVars',
  'systemVars',
  'expandInheritance',
  'init',
  'mod',
  'inputs',
  'outputs',
  'properties',
  'props',
  'events',
  'pulse',
  'flicker',
  'fade',
  'curve',
]);

const DECL_BOOLS = new Set(['true', 'false', 'yes', 'no', 'none', 'NULL']);

const DECL_INLINE_SUBKEYS = new Set(['default', 'min', 'max', 'step', 'label', 'description', 'options', 'loop', 'rate', 'low', 'high', 'from', 'to', 'over']);

function highlightDecl(text) {
  const raw = [];
  let i = 0;
  const n = text.length;
  let line = 0;

  while (i < n) {
    const ch = text[i];
    if (ch === '\n') {
      line++;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const s = i;
      while (i < n && text[i] !== '\n') i++;
      raw.push({ kind: 'cmt', start: s, end: i, line });
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const s = i;
      const startLine = line;
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') line++;
        i++;
      }
      i = Math.min(n, i + 2);
      raw.push({ kind: 'cmt', start: s, end: i, line: startLine });
      continue;
    }
    if (ch === '"') {
      const s = i;
      i++;
      while (i < n) {
        if (text[i] === '\\') {
          i += text[i + 1] && text[i + 1] !== '\n' ? 2 : 1;
          continue;
        }
        if (text[i] === '"') {
          i++;
          break;
        }
        if (text[i] === '\n') break;
        i++;
      }
      raw.push({ kind: 'str', start: s, end: i, line });
      continue;
    }
    if (
      /[0-9]/.test(ch) ||
      (ch === '-' && /^(?:[0-9]|\.[0-9])/.test(text.slice(i + 1, i + 3))) ||
      (ch === '.' && /[0-9]/.test(text[i + 1] || ''))
    ) {
      const m = /^-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][-+]?[0-9]+)?/.exec(text.slice(i));
      if (m) {
        raw.push({ kind: 'num', start: i, end: i + m[0].length, line });
        i += m[0].length;
        continue;
      }
    }
    if (/[A-Za-z_#$]/.test(ch)) {
      const s = i;
      while (i < n && /[A-Za-z0-9_#$/.:-]/.test(text[i])) i++;
      if (text[i] === '[') {
        let j = i + 1;
        while (j < n && /[0-9]/.test(text[j])) j++;
        if (j > i + 1 && text[j] === ']') i = j + 1;
      }
      raw.push({ kind: 'ident', start: s, end: i, line, text: text.slice(s, i) });
      continue;
    }
    if ('{}[]()=;,!'.includes(ch)) {
      raw.push({ kind: 'punc', start: i, end: i + 1, line, text: ch });
      i++;
      continue;
    }
    i++;
  }

  const sig = raw.filter((t) => t.kind !== 'cmt');
  for (let k = 0; k < sig.length; k++) {
    const tk = sig[k];
    const prev = sig[k - 1];
    const next = sig[k + 1];

    if (tk.kind === 'cmt') {
      tk.cls = 'tk-cmt';
      continue;
    }
    if (tk.kind === 'str') {
      tk.cls = next && (next.text === '=' || next.text === '{') ? 'tk-key' : 'tk-str';
      continue;
    }
    if (tk.kind === 'num') {
      tk.cls = 'tk-num';
      continue;
    }
    if (tk.kind === 'punc') {
      tk.cls = 'tk-punc';
      continue;
    }

    const word = tk.text;
    const baseWord = word.replace(/\[\d+\]$/, '');

    if (prev && prev.kind === 'ident' && prev.text === 'type' && prev.line === tk.line) {
      tk.cls = 'tk-type';
    } else if (prev && prev.kind === 'ident' && prev.text === 'mod' && prev.line === tk.line && next && next.text === '{') {
      tk.cls = 'tk-fn';
    } else if (DECL_BOOLS.has(word)) {
      tk.cls = 'tk-bool';
    } else if (DECL_DIRECTIVES.has(baseWord) && (!prev || prev.text !== '=')) {
      tk.cls = 'tk-kw';
    } else if (/^[A-Z][A-Z0-9_]{2,}$/.test(word)) {
      tk.cls = 'tk-const';
    } else if (next && (next.text === '=' || next.text === '{')) {
      tk.cls = 'tk-key';
    } else if (
      (!prev || prev.line !== tk.line || prev.text === '{') &&
      next &&
      next.line === tk.line &&
      next.text !== '}' &&
      next.text !== ';' &&
      next.text !== ',' &&
      next.text !== ')'
    ) {
      tk.cls = 'tk-key';
    } else if (DECL_INLINE_SUBKEYS.has(word) && next && next.line === tk.line && next.text !== '=' && next.text !== ';') {
      tk.cls = 'tk-key';
    } else if (/[/:.]/.test(word)) {
      tk.cls = 'tk-path';
    } else {
      tk.cls = 'tk-ident';
    }
  }

  for (const tk of raw) {
    if (tk.kind === 'cmt') tk.cls = 'tk-cmt';
  }
  return renderSpans(text, raw);
}

// ---------- 2. Lua 5.4 & Snapmap+ Engine API ----------

const LUA_KEYWORDS = new Set([
  'and',
  'break',
  'do',
  'else',
  'elseif',
  'end',
  'for',
  'function',
  'goto',
  'if',
  'in',
  'local',
  'not',
  'or',
  'repeat',
  'return',
  'then',
  'until',
  'while',
]);

const LUA_BOOLS = new Set(['true', 'false', 'nil', 'self']);

const LUA_BUILTINS = new Set([
  'api',
  'owns',
  'uses',
  'require',
  'native',
  'decl',
  'create_decl',
  'read_data',
  'after',
  'every',
  'run',
  'wait',
  'on',
  'audio',
  'combat',
  'entity',
  'fsm',
  'game',
  'hud',
  'net',
  'physics',
  'player',
  'render',
  'store',
  'time',
  'ui',
  'weapon',
  'world',
  'ipairs',
  'pairs',
  'next',
  'pcall',
  'xpcall',
  'error',
  'assert',
  'select',
  'tonumber',
  'tostring',
  'type',
  'math',
  'string',
  'table',
  'utf8',
  'coroutine',
]);

function luaLongBracketEnd(text, pos) {
  if (text[pos] !== '[') return -1;
  let eq = 0;
  let k = pos + 1;
  while (k < text.length && text[k] === '=') {
    eq++;
    k++;
  }
  if (text[k] !== '[') return -1;
  const close = ']' + '='.repeat(eq) + ']';
  const idx = text.indexOf(close, k + 1);
  return idx < 0 ? text.length : idx + close.length;
}

function highlightLua(text) {
  const raw = [];
  let i = 0;
  const n = text.length;

  while (i < n) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '-' && text[i + 1] === '-') {
      const s = i;
      const longEnd = luaLongBracketEnd(text, i + 2);
      if (longEnd > 0) {
        i = longEnd;
      } else {
        while (i < n && text[i] !== '\n') i++;
      }
      raw.push({ kind: 'cmt', start: s, end: i });
      continue;
    }
    if (ch === '[') {
      const longEnd = luaLongBracketEnd(text, i);
      if (longEnd > 0) {
        raw.push({ kind: 'str', start: i, end: longEnd });
        i = longEnd;
        continue;
      }
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const s = i;
      i++;
      while (i < n) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === quote) {
          i++;
          break;
        }
        if (text[i] === '\n') break;
        i++;
      }
      raw.push({ kind: 'str', start: s, end: i });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] || ''))) {
      const m = /^(?:0[xX][0-9a-fA-F]+|[0-9]+\.?[0-9]*(?:[eE][-+]?[0-9]+)?|\.[0-9]+(?:[eE][-+]?[0-9]+)?)/.exec(
        text.slice(i)
      );
      if (m) {
        raw.push({ kind: 'num', start: i, end: i + m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if (/[A-Za-z_]/.test(ch)) {
      const s = i;
      while (i < n && /[A-Za-z0-9_]/.test(text[i])) i++;
      raw.push({ kind: 'ident', start: s, end: i, text: text.slice(s, i) });
      continue;
    }
    const op = /^(?:\.\.\.|==|~=|<=|>=|\.\.|::|[+\-*/%^#=<>;:,(){}\[\].])/.exec(text.slice(i));
    if (op) {
      raw.push({ kind: 'punc', start: i, end: i + op[0].length, text: op[0] });
      i += op[0].length;
      continue;
    }
    i++;
  }

  const sig = raw.filter((t) => t.kind !== 'cmt');
  for (let k = 0; k < sig.length; k++) {
    const tk = sig[k];
    const prev = sig[k - 1];
    const next = sig[k + 1];

    if (tk.kind === 'str') {
      tk.cls = 'tk-str';
    } else if (tk.kind === 'num') {
      tk.cls = 'tk-num';
    } else if (tk.kind === 'punc') {
      tk.cls = 'tk-punc';
    } else if (tk.kind === 'ident') {
      const w = tk.text;
      if (LUA_KEYWORDS.has(w)) {
        tk.cls = 'tk-kw';
      } else if (LUA_BOOLS.has(w)) {
        tk.cls = 'tk-bool';
      } else if (prev && (prev.text === ':' || prev.text === '.') && next && (next.text === '(' || next.text === '{' || next.kind === 'str')) {
        tk.cls = 'tk-fn';
      } else if (prev && prev.kind === 'ident' && prev.text === 'function') {
        tk.cls = 'tk-fn';
      } else if (next && next.text === '=' && (!prev || (prev.text !== 'local' && prev.text !== '.' && prev.text !== ':')) && w !== 'api') {
        tk.cls = 'tk-prop';
      } else if (LUA_BUILTINS.has(w) && (!prev || (prev.text !== '.' && prev.text !== ':'))) {
        tk.cls = 'tk-builtin';
      } else if (next && (next.text === '(' || next.kind === 'str')) {
        tk.cls = 'tk-fn';
      } else if (prev && (prev.text === '.' || prev.text === ':')) {
        tk.cls = 'tk-prop';
      }
    }
  }

  for (const tk of raw) {
    if (tk.kind === 'cmt') tk.cls = 'tk-cmt';
  }
  return renderSpans(text, raw);
}

// ---------- 3. JSON Manifests & Schemas ----------

function highlightJson(text) {
  const raw = [];
  let i = 0;
  const n = text.length;

  while (i < n) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const s = i;
      while (i < n && text[i] !== '\n') i++;
      raw.push({ kind: 'cmt', start: s, end: i, cls: 'tk-cmt' });
      continue;
    }
    if (ch === '"') {
      const s = i;
      i++;
      while (i < n) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === '"') {
          i++;
          break;
        }
        if (text[i] === '\n') break;
        i++;
      }
      let look = i;
      while (look < n && (text[look] === ' ' || text[look] === '\t' || text[look] === '\r' || text[look] === '\n')) {
        look++;
      }
      raw.push({ kind: 'str', start: s, end: i, cls: text[look] === ':' ? 'tk-json-key' : 'tk-str' });
      continue;
    }
    if (ch === '-' || /[0-9]/.test(ch)) {
      const m = /^-?[0-9]+(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?/.exec(text.slice(i));
      if (m) {
        raw.push({ kind: 'num', start: i, end: i + m[0].length, cls: 'tk-num' });
        i += m[0].length;
        continue;
      }
    }
    if (/[a-z]/.test(ch)) {
      const m = /^(?:true|false|null)\b/.exec(text.slice(i));
      if (m) {
        raw.push({ kind: 'bool', start: i, end: i + m[0].length, cls: 'tk-bool' });
        i += m[0].length;
        continue;
      }
    }
    if ('{}[]:,'.includes(ch)) {
      raw.push({ kind: 'punc', start: i, end: i + 1, cls: 'tk-punc' });
      i++;
      continue;
    }
    i++;
  }
  return renderSpans(text, raw);
}

// ---------- 4. PowerShell / Shell / DOOM Console ----------

function highlightShell(text, isDoomConsole = false) {
  const raw = [];
  let i = 0;
  const n = text.length;
  let lineStart = true;

  while (i < n) {
    const ch = text[i];
    if (ch === '\n') {
      lineStart = true;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '#' || (isDoomConsole && ch === '/' && text[i + 1] === '/')) {
      const s = i;
      while (i < n && text[i] !== '\n') i++;
      raw.push({ start: s, end: i, cls: 'tk-cmt' });
      continue;
    }
    if (!isDoomConsole && ch === '`' && (text[i + 1] === '\n' || text[i + 1] === '\r')) {
      raw.push({ start: i, end: i + 1, cls: 'tk-punc' });
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      const s = i;
      i++;
      while (i < n) {
        if ((ch === '"' && text[i] === '`') || text[i] === '\\') {
          if (text[i] === '\\' && text[i + 1] === q) {
            i += 2;
            continue;
          }
          if (text[i] === '`' && text[i + 1]) {
            i += 2;
            continue;
          }
        }
        if (text[i] === q) {
          i++;
          break;
        }
        if (text[i] === '\n') break;
        i++;
      }
      raw.push({ start: s, end: i, cls: 'tk-str' });
      lineStart = false;
      continue;
    }
    if (ch === '$') {
      const m = /^\$(?:env:[A-Za-z0-9_]+|[A-Za-z_][A-Za-z0-9_]*)/.exec(text.slice(i));
      if (m) {
        raw.push({ start: i, end: i + m[0].length, cls: 'tk-var' });
        i += m[0].length;
        lineStart = false;
        continue;
      }
    }
    if (ch === '-' && /[A-Za-z-]/.test(text[i + 1] || '')) {
      const m = /^--?[A-Za-z0-9_-]+/.exec(text.slice(i));
      if (m) {
        raw.push({ start: i, end: i + m[0].length, cls: 'tk-prop' });
        i += m[0].length;
        lineStart = false;
        continue;
      }
    }
    if (/[0-9]/.test(ch) && (i === 0 || /[\s=,]/.test(text[i - 1]))) {
      const m = /^[0-9]+(?:\.[0-9]+)?\b/.exec(text.slice(i));
      if (m) {
        raw.push({ start: i, end: i + m[0].length, cls: 'tk-num' });
        i += m[0].length;
        lineStart = false;
        continue;
      }
    }
    const word = /^[^\s"'`=]+/.exec(text.slice(i));
    if (word) {
      const w = word[0];
      let cls = '';
      if (lineStart) {
        cls = 'tk-fn';
      } else if (w === 'true' || w === 'false') {
        cls = 'tk-bool';
      } else if (/\.(?:py|glb|fbx|obj|png|tga|wav|decl|json|lua|bmd6skl|bmodel|exe)\b/i.test(w) || /[\\/]/.test(w)) {
        cls = 'tk-path';
      } else if (isDoomConsole && /^(?:psel|phov|pr|pg|pop2g|popsel|cstk|filtinh|filtcls|chkstk|chkgrp|clrgrp|bsi|bsf|bsb|bss|bsin|bscls|bsincls|bse|accl|acctargets|mkcmd|status|list|rescan|install|uninstall|map|new)$/.test(w)) {
        cls = 'tk-kw';
      }
      raw.push({ start: i, end: i + w.length, cls });
      i += w.length;
      lineStart = false;
      continue;
    }
    if (ch === '=') {
      raw.push({ start: i, end: i + 1, cls: 'tk-punc' });
      lineStart = false;
    }
    i++;
  }
  return renderSpans(text, raw);
}

// ---------- 5. Folder Tree Layout ----------

function highlightTree(text) {
  return text
    .split('\n')
    .map((line) => {
      const m = /^(\s*)([^\s(]+)(.*)$/.exec(line);
      if (!m) return escapeCodeHtml(line);
      const [, indent, entry, rest] = m;
      let cls = 'tk-ident';
      if (/[\\/]$/.test(entry)) cls = 'tk-fn';
      else if (/\.json$/i.test(entry)) cls = 'tk-json-key';
      else if (/\.decl$/i.test(entry)) cls = 'tk-type';
      else if (/\.lua$/i.test(entry)) cls = 'tk-builtin';
      else if (/\.(?:bmodel|bimage|bmd6\w*|bcm|mega2|bnk|bswf|wav)$/i.test(entry)) cls = 'tk-path';
      return escapeCodeHtml(indent) + span(cls, entry) + (rest ? span('tk-cmt', rest) : '');
    })
    .join('\n');
}

export function highlightCode(source, rawLang) {
  const code = String(source ?? '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const lang = normalizeLang(rawLang);
  if (lang === 'decl') return highlightDecl(code);
  if (lang === 'lua') return highlightLua(code);
  if (lang === 'json') return highlightJson(code);
  if (lang === 'powershell' || lang === 'shell') return highlightShell(code, false);
  if (lang === 'console') return highlightShell(code, true);
  if (lang === 'tree') return highlightTree(code);
  return escapeCodeHtml(code);
}

export function detectCodeFileHint(source, rawLang) {
  const info = String(rawLang ?? '').trim();
  const spaceIdx = info.search(/\s/);
  if (spaceIdx > 0) {
    const explicit = info.slice(spaceIdx).trim();
    if (explicit) return explicit;
  }
  const lang = normalizeLang(rawLang);
  const firstLine = String(source ?? '').trimStart().split(/\r?\n/, 1)[0] || '';
  if (lang === 'decl') {
    const m = /^\/\/.*?\b([A-Za-z0-9_./\\-]+\.decl)\b/.exec(firstLine);
    if (m) return m[1].replace(/\\/g, '/');
    return '';
  }
  if (lang === 'lua') {
    const m = /^--.*?\b([A-Za-z0-9_./\\-]+\.lua)\b/.exec(firstLine);
    if (m) return m[1].replace(/\\/g, '/');
    const own = /\bowns\(\s*["']([^"']+)["']\s*\)/.exec(source);
    if (own) {
      const stem = own[1].replace(/\\/g, '/').split('/').pop();
      if (stem) return 'scripts/' + stem + '.lua';
    }
    return '';
  }
  if (lang === 'json') {
    if (source.includes('"$schema"') && source.includes('vscode-lua')) return '.luarc.json';
    if (/"(?:tabs|tiles|entity_properties|blocking_materials|sheets|settings)"\s*:/.test(source)) {
      return 'editor/toybox.json';
    }
    if (/"name"\s*:/.test(source) && /"(?:description|author|player_skins|hands_subwebs)"\s*:/.test(source)) {
      return 'mod.json';
    }
    if (/^\s*\{\s*"[a-z0-9_]+_(?:tab|name|desc|description|label|help)"\s*:/i.test(source)) {
      return 'editor/strings.json';
    }
    return '';
  }
  if (lang === 'tree') {
    const rootLine = firstLine.trim().replace(/[\\/]+$/, '');
    const leaf = rootLine.split(/[\\/]/).pop();
    if (leaf) return leaf + '/';
  }
  return '';
}

const COPY_BUTTON_HTML =
  '<button class="code-copy" type="button" aria-label="Copy code" title="Copy code">' +
  '<svg class="copy-icon" xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>' +
  '<svg class="check-icon" xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m20 6-11 11-5-5"/></svg>' +
  '</button>';

export function renderStudioCodeBlock(source, rawLang) {
  const code = String(source ?? '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const lang = normalizeLang(rawLang) || 'text';
  const meta = THEME_META[lang] || THEME_META.text;
  const headerTitle = detectCodeFileHint(code, rawLang) || meta.fallbackTitle;
  const highlighted = highlightCode(code, lang);
  const langAttr = escapeCodeHtml(lang);

  return (
    '<div class="code-block ' +
    meta.theme +
    '" data-lang="' +
    langAttr +
    '">' +
    '<div class="code-head">' +
    '<span class="code-file">' +
    escapeCodeHtml(headerTitle) +
    '</span>' +
    COPY_BUTTON_HTML +
    '</div>' +
    '<pre><code class="language-' +
    langAttr +
    '">' +
    highlighted +
    '</code></pre>' +
    '</div>\n'
  );
}
