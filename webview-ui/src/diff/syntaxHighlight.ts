import hljs from 'highlight.js/lib/core';
import armasm from 'highlight.js/lib/languages/armasm';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cmake from 'highlight.js/lib/languages/cmake';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import glsl from 'highlight.js/lib/languages/glsl';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import lua from 'highlight.js/lib/languages/lua';
import makefile from 'highlight.js/lib/languages/makefile';
import markdown from 'highlight.js/lib/languages/markdown';
import powershell from 'highlight.js/lib/languages/powershell';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import scss from 'highlight.js/lib/languages/scss';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import verilog from 'highlight.js/lib/languages/verilog';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import type { DiffHunk, DiffLine } from '../../../src/shared/protocol';
import type { WordSegment } from '../../../src/shared/wordDiff';

const LANGUAGES: Record<string, typeof c> = {
  armasm, bash, c, cmake, cpp, csharp, css, diff, dockerfile, glsl, go, ini, java,
  javascript, json, lua, makefile, markdown, powershell, python, rust, scss, sql,
  typescript, verilog, xml, yaml,
};

function ensureLanguage(language: string): void {
  if (hljs.getLanguage(language)) return;
  hljs.registerLanguage(language, LANGUAGES[language]);
  // Register embedded grammars too (JSX, HTML script/style blocks, shell commands).
  if (language === 'dockerfile') ensureLanguage('bash');
  if (language === 'markdown' || language === 'typescript' || language === 'javascript') {
    ensureLanguage('xml');
  }
  if (language === 'xml') {
    ensureLanguage('javascript');
    ensureLanguage('css');
  }
}

const BASENAME_MAP: Record<string, string> = {
  'cmakelists.txt': 'cmake',
  makefile: 'makefile',
  gnumakefile: 'makefile',
  dockerfile: 'dockerfile',
  '.clangd': 'yaml',
  '.clang-format': 'yaml',
  '.clang-tidy': 'yaml',
  '.editorconfig': 'ini',
  '.gitignore': 'bash',
  '.gitattributes': 'bash',
  '.gitmodules': 'ini',
  kconfig: 'ini',
};

const EXT_MAP: Record<string, string> = {
  c: 'c',
  h: 'cpp',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  ino: 'cpp',
  ld: 'c',
  cmake: 'cmake',
  mk: 'makefile',
  s: 'armasm',
  asm: 'armasm',
  py: 'python',
  pyi: 'python',
  pyw: 'python',
  lua: 'lua',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  cfg: 'ini',
  conf: 'ini',
  properties: 'ini',
  env: 'ini',
  ioc: 'ini',
  xml: 'xml',
  html: 'xml',
  htm: 'xml',
  svg: 'xml',
  uvprojx: 'xml',
  csproj: 'xml',
  css: 'css',
  scss: 'scss',
  sass: 'scss',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  fish: 'bash',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',
  rs: 'rust',
  go: 'go',
  sql: 'sql',
  diff: 'diff',
  patch: 'diff',
  ps1: 'powershell',
  psm1: 'powershell',
  glsl: 'glsl',
  vert: 'glsl',
  frag: 'glsl',
  comp: 'glsl',
  v: 'verilog',
  sv: 'verilog',
  vh: 'verilog',
  java: 'java',
  cs: 'csharp',
};

export interface SyntaxSpan {
  text: string;
  className?: string;
}

export function detectLanguage(filePath: string): string | null {
  const base = (filePath.split('/').pop() ?? filePath).toLowerCase();
  if (BASENAME_MAP[base]) {
    return BASENAME_MAP[base];
  }
  if (base.startsWith('cmakelists.') || base.endsWith('.cmake.in')) {
    return 'cmake';
  }
  if (base.startsWith('dockerfile.')) {
    return 'dockerfile';
  }
  const dot = base.lastIndexOf('.');
  if (dot !== -1) {
    const ext = base.slice(dot + 1);
    if (EXT_MAP[ext]) {
      return EXT_MAP[ext];
    }
  }
  return null;
}

function decodeHtmlEntities(input: string): string {
  if (!input.includes('&')) return input;
  return input
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_m, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&amp;/g, '&');
}

function pushSpan(line: SyntaxSpan[], text: string, className: string | undefined): void {
  if (!text) return;
  const prev = line[line.length - 1];
  if (prev && prev.className === className) {
    prev.text += text;
  } else {
    line.push(className ? { text, className } : { text });
  }
}

/**
 * Splits highlight.js HTML output into per-line token span arrays while
 * preserving active <span> classes across newlines (for multi-line comments/strings).
 */
export function splitHighlightedHtmlToLines(html: string): SyntaxSpan[][] {
  const lines: SyntaxSpan[][] = [[]];
  const classStack: string[] = [];
  const tokenRe = /<span class="([^"]+)">|<\/span>|([^<]+)/g;

  const currentClass = () => (classStack.length > 0 ? classStack.join(' ') : undefined);

  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(html)) !== null) {
    const openCls = match[1];
    const textChunk = match[2];

    if (openCls !== undefined) {
      classStack.push(openCls);
      continue;
    }

    if (textChunk === undefined) {
      // </span>
      classStack.pop();
      continue;
    }

    const decoded = decodeHtmlEntities(textChunk);
    const parts = decoded.split('\n');
    const cls = currentClass();

    for (let i = 0; i < parts.length; i++) {
      if (i > 0) {
        lines.push([]);
      }
      if (parts[i]) {
        pushSpan(lines[lines.length - 1], parts[i], cls);
      }
    }
  }

  return lines;
}

const MAX_HUNK_LINE_CHARS = 2000;
const MAX_HUNK_TOTAL_LINES = 2000;

const IDENTIFIER_ENRICH_LANGUAGES = new Set([
  'c',
  'cpp',
  'rust',
  'go',
  'typescript',
  'javascript',
  'python',
  'lua',
  'java',
  'csharp',
  'glsl',
  'verilog',
]);

const STRUCTURAL_WRAPPER_CLASSES = new Set([
  'hljs-function',
  'hljs-params',
  'hljs-class',
  'hljs-subst',
]);

const IDENT_RE = /[A-Za-z_][A-Za-z0-9_]*/g;
const ALL_CAPS_RE = /^[A-Z][A-Z0-9_]+$/;
const PASCAL_CASE_RE = /^[A-Z][A-Za-z0-9_]*[a-z][A-Za-z0-9_]*$/;
const TYPE_SUFFIX_RE = /^[A-Za-z_][A-Za-z0-9_]+_t$/;

function isUncoloredSpan(className: string | undefined): boolean {
  if (!className) return true;
  const classes = className.split(/\s+/).filter(Boolean);
  return classes.every((cls) => STRUCTURAL_WRAPPER_CLASSES.has(cls));
}

/**
 * Post-processes uncolored identifier tokens emitted by highlight.js for
 * programming languages so variables, member accesses, custom types, macros,
 * and function calls receive semantic-like `.hljs-*` classes.
 */
export function enrichLineIdentifiers(spans: SyntaxSpan[], language: string): SyntaxSpan[] {
  if (!IDENTIFIER_ENRICH_LANGUAGES.has(language) || spans.length === 0) {
    return spans;
  }

  const lineText = spans.map((s) => s.text).join('');
  const out: SyntaxSpan[] = [];
  let offset = 0;

  for (const span of spans) {
    if (!isUncoloredSpan(span.className)) {
      pushSpan(out, span.text, span.className);
      offset += span.text.length;
      continue;
    }

    IDENT_RE.lastIndex = 0;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = IDENT_RE.exec(span.text)) !== null) {
      if (match.index > lastIndex) {
        pushSpan(out, span.text.slice(lastIndex, match.index), span.className);
      }

      const ident = match[0];
      const globalStart = offset + match.index;
      const globalEnd = globalStart + ident.length;

      let tokenCls: string | undefined;
      if (!(globalStart > 0 && /[0-9]/.test(lineText[globalStart - 1]))) {
        const before = lineText.slice(0, globalStart);
        const after = lineText.slice(globalEnd);

        if (/^[ \t]*\(/.test(after)) {
          tokenCls = 'hljs-title function_';
        } else if (
          (before.endsWith('.') && !before.endsWith('..')) ||
          ((language === 'c' || language === 'cpp') && before.endsWith('->'))
        ) {
          tokenCls = 'hljs-property';
        } else if (PASCAL_CASE_RE.test(ident) || TYPE_SUFFIX_RE.test(ident)) {
          tokenCls = 'hljs-type';
        } else if (ALL_CAPS_RE.test(ident)) {
          tokenCls = 'hljs-variable constant_';
        } else {
          tokenCls = 'hljs-variable';
        }
      }

      const cls = tokenCls
        ? span.className
          ? `${span.className} ${tokenCls}`
          : tokenCls
        : span.className;
      pushSpan(out, ident, cls);
      lastIndex = match.index + ident.length;
    }

    if (lastIndex < span.text.length) {
      pushSpan(out, span.text.slice(lastIndex), span.className);
    }

    offset += span.text.length;
  }

  return out;
}

function highlightCodeBlock(lines: string[], language: string): SyntaxSpan[][] {
  if (lines.length === 0) return [];
  try {
    const html = hljs.highlight(lines.join('\n'), { language, ignoreIllegals: true }).value;
    const parsed = splitHighlightedHtmlToLines(html);
    // Guarantee 1-to-1 length match with input lines
    while (parsed.length < lines.length) {
      parsed.push([]);
    }
    if (IDENTIFIER_ENRICH_LANGUAGES.has(language)) {
      return parsed.map((lineSpans) => enrichLineIdentifiers(lineSpans, language));
    }
    return parsed;
  } catch {
    return lines.map((text) => (text ? [{ text }] : []));
  }
}

/**
 * Highlights both old-side and new-side streams of a diff hunk so multi-line
 * syntax constructs (block comments, docstrings, etc.) keep valid state.
 */
export function highlightHunkLines(hunk: DiffHunk, filePath: string): Map<DiffLine, SyntaxSpan[]> {
  const result = new Map<DiffLine, SyntaxSpan[]>();
  const language = detectLanguage(filePath);
  if (!language || hunk.lines.length === 0 || hunk.lines.length > MAX_HUNK_TOTAL_LINES) {
    return result;
  }
  for (const line of hunk.lines) {
    if (line.content.length > MAX_HUNK_LINE_CHARS) {
      return result;
    }
  }

  ensureLanguage(language);

  const oldEntries: DiffLine[] = [];
  const newEntries: DiffLine[] = [];

  for (const line of hunk.lines) {
    if (line.type === 'delete') {
      oldEntries.push(line);
    } else if (line.type === 'add') {
      newEntries.push(line);
    } else if (line.type === 'context') {
      oldEntries.push(line);
      newEntries.push(line);
    }
  }

  // Context uses the new side's spans. Add-only hunks need no old-side pass.
  const oldHighlighted = oldEntries.some((line) => line.type === 'delete')
    ? highlightCodeBlock(oldEntries.map((l) => l.content), language)
    : [];
  const newHighlighted = highlightCodeBlock(
    newEntries.map((l) => l.content),
    language,
  );

  for (let i = 0; i < oldEntries.length; i++) {
    if (oldEntries[i].type === 'delete') {
      result.set(oldEntries[i], oldHighlighted[i]);
    }
  }
  for (let i = 0; i < newEntries.length; i++) {
    result.set(newEntries[i], newHighlighted[i]);
  }

  return result;
}

/**
 * Intersects syntax token spans and word-diff segments in O(n + m) time so
 * every rendered <span> preserves both syntax color and word-diff highlight.
 */
export function mergeSyntaxAndWordDiff(
  syntaxSpans: SyntaxSpan[] | undefined,
  wordSegments: WordSegment[] | undefined,
  wordHighlightClass: string,
): SyntaxSpan[] {
  if (!syntaxSpans || syntaxSpans.length === 0) {
    if (!wordSegments) return [];
    return wordSegments.map((seg) =>
      seg.changed ? { text: seg.text, className: wordHighlightClass } : { text: seg.text },
    );
  }
  if (!wordSegments || wordSegments.length === 0) {
    return syntaxSpans;
  }

  const merged: SyntaxSpan[] = [];
  let si = 0;
  let sOff = 0;
  let wi = 0;
  let wOff = 0;

  while (si < syntaxSpans.length && wi < wordSegments.length) {
    const sSpan = syntaxSpans[si];
    const wSeg = wordSegments[wi];
    const sRem = sSpan.text.length - sOff;
    const wRem = wSeg.text.length - wOff;
    const take = Math.min(sRem, wRem);

    if (take > 0) {
      const text = sSpan.text.slice(sOff, sOff + take);
      const cls =
        sSpan.className && wSeg.changed
          ? `${sSpan.className} ${wordHighlightClass}`
          : wSeg.changed
            ? wordHighlightClass
            : sSpan.className;
      pushSpan(merged, text, cls);
      sOff += take;
      wOff += take;
    }

    if (sOff >= sSpan.text.length) {
      si += 1;
      sOff = 0;
    }
    if (wOff >= wSeg.text.length) {
      wi += 1;
      wOff = 0;
    }
  }

  while (si < syntaxSpans.length) {
    const sSpan = syntaxSpans[si];
    if (sOff < sSpan.text.length) {
      pushSpan(merged, sSpan.text.slice(sOff), sSpan.className);
    }
    si += 1;
    sOff = 0;
  }

  return merged;
}
