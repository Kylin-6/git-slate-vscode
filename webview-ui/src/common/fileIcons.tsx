interface GlyphSpec {
  color: string;
  glyph: string;
  fontSize?: number;
}

const EXT_MAP: Record<string, GlyphSpec> = {
  ts: { color: '#519aba', glyph: 'TS' },
  tsx: { color: '#519aba', glyph: 'TX' },
  js: { color: '#cbcb41', glyph: 'JS' },
  jsx: { color: '#cbcb41', glyph: 'JX' },
  mjs: { color: '#cbcb41', glyph: 'JS' },
  cjs: { color: '#cbcb41', glyph: 'JS' },
  c: { color: '#6b9be2', glyph: 'C', fontSize: 11 },
  h: { color: '#a074c4', glyph: 'H', fontSize: 11 },
  cpp: { color: '#519aba', glyph: 'C+' },
  cc: { color: '#519aba', glyph: 'C+' },
  cxx: { color: '#519aba', glyph: 'C+' },
  hpp: { color: '#a074c4', glyph: 'H+' },
  rs: { color: '#dea584', glyph: 'RS' },
  py: { color: '#519aba', glyph: 'PY' },
  go: { color: '#519aba', glyph: 'GO' },
  lua: { color: '#51a0cf', glyph: 'LU' },
  json: { color: '#cbcb41', glyph: '{}', fontSize: 10 },
  yaml: { color: '#e06c75', glyph: '⚙', fontSize: 11 },
  yml: { color: '#e06c75', glyph: '⚙', fontSize: 11 },
  toml: { color: '#d19a66', glyph: '⚙', fontSize: 11 },
  md: { color: '#519aba', glyph: '#', fontSize: 12 },
  css: { color: '#519aba', glyph: '#', fontSize: 11 },
  scss: { color: '#c678dd', glyph: 'S', fontSize: 11 },
  html: { color: '#e37933', glyph: '<>', fontSize: 9 },
  svg: { color: '#e5c07b', glyph: '◇', fontSize: 11 },
  sh: { color: '#89d185', glyph: '>_', fontSize: 9 },
  bash: { color: '#89d185', glyph: '>_', fontSize: 9 },
  fish: { color: '#89d185', glyph: '>_', fontSize: 9 },
  cmake: { color: '#61afef', glyph: '>_', fontSize: 9 },
  s: { color: '#d19a66', glyph: 'AS' },
  ld: { color: '#9ca3af', glyph: 'LD' },
};

function resolveGlyph(filePath: string): GlyphSpec {
  const base = filePath.split('/').pop() ?? filePath;
  const lower = base.toLowerCase();
  if (lower === 'cmakelists.txt') {
    return EXT_MAP.cmake;
  }
  if (lower === '.gitignore' || lower === '.gitmodules') {
    return { color: '#e06c75', glyph: 'G', fontSize: 11 };
  }
  if (lower === 'makefile') {
    return { color: '#89d185', glyph: 'M', fontSize: 11 };
  }
  const dot = lower.lastIndexOf('.');
  if (dot !== -1) {
    const ext = lower.slice(dot + 1);
    if (EXT_MAP[ext]) {
      return EXT_MAP[ext];
    }
  }
  return { color: 'var(--vscode-descriptionForeground)', glyph: '·', fontSize: 13 };
}

export function FileIcon({ path }: { path: string }) {
  const spec = resolveGlyph(path);
  return (
    <span
      class="wg-file-icon"
      style={{
        color: spec.color,
        fontSize: spec.fontSize ? `${spec.fontSize}px` : undefined,
      }}
      aria-hidden="true"
    >
      {spec.glyph}
    </span>
  );
}
