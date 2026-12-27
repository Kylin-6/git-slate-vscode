import { describe, expect, it } from 'vitest';
import {
  buildHunkPatch,
  buildSelectedLinesPatch,
  parseUnifiedDiff,
} from '../../src/git/diff.js';
import { computeWordDiff } from '../../webview-ui/src/diff/wordDiff.js';
import {
  detectLanguage,
  enrichLineIdentifiers,
  highlightHunkLines,
  mergeSyntaxAndWordDiff,
  splitHighlightedHtmlToLines,
} from '../../webview-ui/src/diff/syntaxHighlight.js';

describe('parseUnifiedDiff & buildHunkPatch', () => {
  it('parses unified diff hunks and reconstructs valid patch', () => {
    const sample = [
      'diff --git a/src/foo.ts b/src/foo.ts',
      'index 1111111..2222222 100644',
      '--- a/src/foo.ts',
      '+++ b/src/foo.ts',
      '@@ -1,3 +1,4 @@ export function foo() {',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 20;',
      '+const c = 3;',
      ' return a + b;',
      'diff --git a/img.png b/img.png',
      'Binary files a/img.png and b/img.png differ',
    ].join('\n');

    const files = parseUnifiedDiff(sample, false);
    expect(files).toHaveLength(2);
    expect(files[0].additions).toBe(2);
    expect(files[0].deletions).toBe(1);
    expect(files[0].hunks).toHaveLength(1);
    expect(files[0].hunks[0].lines).toHaveLength(5);
    expect(files[1].isBinary).toBe(true);

    const patch = buildHunkPatch(files[0], files[0].hunks[0]);
    expect(patch).toContain('--- a/src/foo.ts');
    expect(patch).toContain('+++ b/src/foo.ts');
    expect(patch).toContain('@@ -1,3 +1,4 @@');
    expect(patch).toContain('+const b = 20;');
  });

  it('bounds large files while retaining stats and subsequent CRLF patches', () => {
    const raw = [
      'diff --git a/big b/big',
      '@@ -1,1500 +1,1 @@',
      ...Array(1500).fill('-deleted'),
      '+added',
      '@@ -1510 +11 @@',
      '-before',
      '+after',
      'diff --git a/small b/small',
      '@@ -1 +1 @@',
      '-old',
      '+new',
    ].join('\r\n');
    const [big, small] = parseUnifiedDiff(raw, true, 64);
    expect(big).toMatchObject({ isTooLarge: true, additions: 2, deletions: 1501, hunks: [] });
    expect(small.hunks[0].lines.map((line) => line.content)).toEqual(['old', 'new']);
    expect(parseUnifiedDiff(raw, true)[0].hunks).toHaveLength(2);
  });

  it('builds forward and reverse partial line patches accurately', () => {
    const sample = [
      'diff --git a/src/foo.ts b/src/foo.ts',
      '--- a/src/foo.ts',
      '+++ b/src/foo.ts',
      '@@ -1,3 +1,4 @@',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 20;',
      '+const c = 3;',
      ' return a + b;',
    ].join('\n');

    const [file] = parseUnifiedDiff(sample, false);
    const hunk = file.hunks[0];

    // Forward: select only `+const c = 3;` (index 3); unselected `-const b = 2;` stays context
    const forwardPatch = buildSelectedLinesPatch(file, hunk, [3], 'forward');
    expect(forwardPatch).not.toBeNull();
    expect(forwardPatch).toContain(' const b = 2;');
    expect(forwardPatch).not.toContain('+const b = 20;');
    expect(forwardPatch).toContain('+const c = 3;');
    expect(forwardPatch).toContain('@@ -1,3 +1,4 @@');

    // Reverse: select only `+const b = 20;` (index 2); unselected `+const c = 3;` stays context, `-const b = 2;` omitted
    const reversePatch = buildSelectedLinesPatch(file, hunk, [2], 'reverse');
    expect(reversePatch).not.toBeNull();
    expect(reversePatch).toContain('+const b = 20;');
    expect(reversePatch).toContain(' const c = 3;');
    expect(reversePatch).not.toContain('-const b = 2;');
    expect(reversePatch).toContain('@@ -1,3 +1,4 @@');
  });
});

describe('computeWordDiff', () => {
  it('highlights only changed tokens between two lines', () => {
    const res = computeWordDiff('const speed = 100;', 'const speed = 250;');
    expect(res.oldSegments.filter((s) => s.changed).map((s) => s.text)).toEqual(['100']);
    expect(res.newSegments.filter((s) => s.changed).map((s) => s.text)).toEqual(['250']);
  });
});

describe('syntaxHighlight', () => {
  it('detects languages from basenames and extensions', () => {
    expect(detectLanguage('CMakeLists.txt')).toBe('cmake');
    expect(detectLanguage('src/core/motor.hpp')).toBe('cpp');
    expect(detectLanguage('.clangd')).toBe('yaml');
    expect(detectLanguage('scripts/qyg.py')).toBe('python');
    expect(detectLanguage('startup_stm32h7.s')).toBe('armasm');
    expect(detectLanguage('unknown.xyz')).toBeNull();
  });

  it('preserves span classes across newlines and decodes HTML entities', () => {
    const lines = splitHighlightedHtmlToLines(
      '<span class="hljs-comment">/* a &amp; b\n * c &lt; d */</span>\nint x = 1;',
    );
    expect(lines).toHaveLength(3);
    expect(lines[0]).toEqual([{ text: '/* a & b', className: 'hljs-comment' }]);
    expect(lines[1]).toEqual([{ text: ' * c < d */', className: 'hljs-comment' }]);
    expect(lines[2]).toEqual([{ text: 'int x = 1;' }]);
  });

  it('highlights CMake diff hunks and merges word-diff highlights without losing text', () => {
    const diffText = [
      'diff --git a/CMakeLists.txt b/CMakeLists.txt',
      '--- a/CMakeLists.txt',
      '+++ b/CMakeLists.txt',
      '@@ -1,2 +1,2 @@',
      ' # YAML config',
      '-set(FOO "old")',
      '+set(FOO "new")',
    ].join('\n');
    const [file] = parseUnifiedDiff(diffText, false);
    const hunk = file.hunks[0];
    const highlighted = highlightHunkLines(hunk, file.path);

    const commentLine = hunk.lines[0];
    const addLine = hunk.lines[2];
    expect(highlighted.get(commentLine)?.some((s) => s.className?.includes('hljs-comment'))).toBe(
      true,
    );
    const addSpans = highlighted.get(addLine) ?? [];
    expect(addSpans.some((s) => s.className?.includes('hljs-string'))).toBe(true);

    const wd = computeWordDiff(hunk.lines[1].content, addLine.content);
    const merged = mergeSyntaxAndWordDiff(addSpans, wd.newSegments, 'wg-word-add');
    expect(merged.map((s) => s.text).join('')).toBe(addLine.content);
    expect(
      merged.some((s) => s.className?.includes('hljs-string') && s.className?.includes('wg-word-add')),
    ).toBe(true);
  });

  it('enriches C++ identifiers, member accesses, custom types, macros, and calls', () => {
    const diffText = [
      'diff --git a/src/chassis.hpp b/src/chassis.hpp',
      '--- a/src/chassis.hpp',
      '+++ b/src/chassis.hpp',
      '@@ -1,7 +1,7 @@',
      ' float wheel_radius_m = 0.058f;',
      ' ChassisPidConfig pid_cfg;',
      ' my_motor_t motor;',
      ' size_t n = MAX_WHEELS;',
      ' void Update(ChassisState* st) {',
      '   auto v = st->wheel_speed + cfg.gain;',
      ' }',
    ].join('\n');

    const [file] = parseUnifiedDiff(diffText, false);
    const hunk = file.hunks[0];
    const highlighted = highlightHunkLines(hunk, file.path);

    const findSpan = (lineIdx: number, token: string) =>
      highlighted.get(hunk.lines[lineIdx])?.find((s) => s.text === token);

    for (const line of hunk.lines) {
      const spans = highlighted.get(line) ?? [];
      expect(spans.map((s) => s.text).join('')).toBe(line.content);
    }

    expect(findSpan(0, 'wheel_radius_m')?.className).toBe('hljs-variable');
    expect(findSpan(1, 'ChassisPidConfig')?.className).toBe('hljs-type');
    expect(findSpan(1, 'pid_cfg')?.className).toBe('hljs-variable');
    expect(findSpan(2, 'my_motor_t')?.className).toBe('hljs-type');
    expect(findSpan(2, 'motor')?.className).toBe('hljs-variable');
    expect(findSpan(3, 'MAX_WHEELS')?.className).toBe('hljs-variable constant_');
    expect(findSpan(4, 'ChassisState')?.className).toContain('hljs-type');
    expect(findSpan(4, 'st')?.className).toContain('hljs-variable');
    expect(findSpan(5, 'wheel_speed')?.className).toBe('hljs-property');
    expect(findSpan(5, 'gain')?.className).toBe('hljs-property');

    // Punctuation & operators keep no color class
    const eqSpan = highlighted.get(hunk.lines[0])?.find((s) => s.text.includes('='));
    expect(eqSpan?.className).toBeUndefined();
  });

  it('handles Python/Go calls, Go PascalCase fields, and edge cases', () => {
    const pyDiff = [
      'diff --git a/app.py b/app.py',
      '--- a/app.py',
      '+++ b/app.py',
      '@@ -1,2 +1,2 @@',
      ' return clamp_value(val, cfg.gain)',
      ' cfg.Reset()',
    ].join('\n');
    const [pyFile] = parseUnifiedDiff(pyDiff, false);
    const pyHunk = pyFile.hunks[0];
    const pyHl = highlightHunkLines(pyHunk, pyFile.path);
    expect(pyHl.get(pyHunk.lines[0])?.find((s) => s.text === 'clamp_value')?.className).toBe(
      'hljs-title function_',
    );
    expect(pyHl.get(pyHunk.lines[1])?.find((s) => s.text === 'Reset')?.className).toContain(
      'hljs-title function_',
    );

    const goDiff = [
      'diff --git a/main.go b/main.go',
      '--- a/main.go',
      '+++ b/main.go',
      '@@ -1,1 +1,1 @@',
      ' x := cfg.Radius * MaxVal',
    ].join('\n');
    const [goFile] = parseUnifiedDiff(goDiff, false);
    const goHunk = goFile.hunks[0];
    const goHl = highlightHunkLines(goHunk, goFile.path);
    expect(goHl.get(goHunk.lines[0])?.find((s) => s.text === 'Radius')?.className).toBe(
      'hljs-property',
    );
    expect(goHl.get(goHunk.lines[0])?.find((s) => s.text === 'MaxVal')?.className).toBe(
      'hljs-type',
    );

    // Spread, Rust range, and trailing return types must not become hljs-property
    expect(
      enrichLineIdentifiers([{ text: '...args' }], 'typescript').find((s) => s.text === 'args')
        ?.className,
    ).toBe('hljs-variable');
    expect(
      enrichLineIdentifiers([{ text: '0..limit' }], 'rust').find((s) => s.text === 'limit')
        ?.className,
    ).toBe('hljs-variable');
    expect(
      enrichLineIdentifiers([{ text: 'fn step() -> MotorConfig' }], 'rust').find(
        (s) => s.text === 'MotorConfig',
      )?.className,
    ).toBe('hljs-type');
    expect(
      enrichLineIdentifiers([{ text: 'auto f() -> ChassisState' }], 'cpp').find(
        (s) => s.text === 'ChassisState',
      )?.className,
    ).toBe('hljs-type');

    // Comments and strings stay untouched
    expect(
      enrichLineIdentifiers(
        [
          { text: '// ChassisState wheel_radius_m', className: 'hljs-comment' },
          { text: ' ' },
          { text: '"MotorConfig()"', className: 'hljs-string' },
        ],
        'cpp',
      ),
    ).toEqual([
      { text: '// ChassisState wheel_radius_m', className: 'hljs-comment' },
      { text: ' ' },
      { text: '"MotorConfig()"', className: 'hljs-string' },
    ]);

    // Non-code languages skip enrichment
    expect(enrichLineIdentifiers([{ text: 'ChassisConfig foo()' }], 'markdown')).toEqual([
      { text: 'ChassisConfig foo()' },
    ]);
    expect(enrichLineIdentifiers([{ text: 'wheel_radius_m: 1' }], 'yaml')).toEqual([
      { text: 'wheel_radius_m: 1' },
    ]);

    // Word-diff merge still preserves full line text after enrichment
    const cppDiff = [
      'diff --git a/a.cpp b/a.cpp',
      '--- a/a.cpp',
      '+++ b/a.cpp',
      '@@ -1,2 +1,2 @@',
      '-ChassisPidConfig old_cfg = DEFAULT_CFG;',
      '+ChassisPidConfig new_cfg = CUSTOM_CFG;',
    ].join('\n');
    const [cppFile] = parseUnifiedDiff(cppDiff, false);
    const cppHunk = cppFile.hunks[0];
    const cppHl = highlightHunkLines(cppHunk, cppFile.path);
    const wd = computeWordDiff(cppHunk.lines[0].content, cppHunk.lines[1].content);
    const merged = mergeSyntaxAndWordDiff(
      cppHl.get(cppHunk.lines[1]),
      wd.newSegments,
      'wg-word-add',
    );
    expect(merged.map((s) => s.text).join('')).toBe(cppHunk.lines[1].content);
    expect(
      merged.some((s) => s.className?.includes('hljs-variable') && s.className?.includes('wg-word-add')),
    ).toBe(true);
  });
});
