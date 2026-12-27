import { describe, expect, it } from 'vitest';
import {
  extractSyntaxThemeVars,
  mergeThemeTokenRules,
  semanticTokenColorsToRules,
  stripJsonCommentsAndTrailingCommas,
  type TextMateRule,
} from '../../src/features/themeTokensCore.js';

describe('stripJsonCommentsAndTrailingCommas', () => {
  it('strips line comments, block comments, and trailing commas while preserving strings', () => {
    const raw = `{
      // line comment
      "url": "https://example.com/a/*b*/,}",
      /* block
         comment */
      "list": [1, 2, ],
    }`;
    const parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(raw)) as {
      url: string;
      list: number[];
    };
    expect(parsed.url).toBe('https://example.com/a/*b*/,}' );
    expect(parsed.list).toEqual([1, 2]);
  });
});

describe('extractSyntaxThemeVars', () => {
  it('maps exact and prefix TextMate scopes with later-rule override and fontStyle reset', () => {
    const rules: TextMateRule[] = [
      { scope: 'comment', settings: { foreground: '#6a9955', fontStyle: 'italic' } },
      { scope: 'keyword', settings: { foreground: '#569cd6', fontStyle: 'bold' } },
      { scope: 'keyword.control', settings: { foreground: '#c678dd', fontStyle: '' } },
      { scope: 'comment, punctuation.definition.comment', settings: { foreground: '#7f848e', fontStyle: '' } },
      { scope: ['entity.name.function'], settings: { foreground: '#61afef' } },
      { scope: 'support.function', settings: { foreground: '#56b6c2' } },
      { scope: 'string', settings: { foreground: '#98c379' } },
      { scope: 'constant.numeric', settings: { foreground: '#d19a66' } },
      { scope: 'variable', settings: { foreground: '#e06c75' } },
      { scope: 'entity.name.type', settings: { foreground: '#e5c07b' } },
      { scope: 'storage.type.haskell', settings: { foreground: '#ff0000' } },
    ];

    const vars = extractSyntaxThemeVars(rules);
    expect(vars['--wg-hl-comment']).toBe('#7f848e');
    expect(vars['--wg-hl-comment-style']).toBe('normal');
    expect(vars['--wg-hl-keyword']).toBe('#c678dd');
    expect(vars['--wg-hl-keyword-weight']).toBe('normal');
    expect(vars['--wg-hl-title']).toBe('#61afef');
    expect(vars['--wg-hl-built-in']).toBe('#56b6c2');
    expect(vars['--wg-hl-string']).toBe('#98c379');
    expect(vars['--wg-hl-number']).toBe('#d19a66');
    expect(vars['--wg-hl-variable']).toBe('#e06c75');
    expect(vars['--wg-hl-type']).toBe('#e5c07b');
  });

  it('defaults comment font style to normal when theme omits fontStyle', () => {
    const vars = extractSyntaxThemeVars([
      { scope: 'comment', settings: { foreground: '#7f848e' } },
    ]);
    expect(vars['--wg-hl-comment']).toBe('#7f848e');
    expect(vars['--wg-hl-comment-style']).toBe('normal');
  });
});

describe('semanticTokenColors', () => {
  it('converts string and object semantic token rules and ignores scoped/wildcard keys', () => {
    const rules = semanticTokenColorsToRules({
      comment: { foreground: '#7f8796', italic: false },
      keyword: { foreground: '#d7915c', bold: true },
      variable: '#f9aeb9',
      'variable:python': '#ff0000',
      '*.deprecated': '#111111',
    });

    const vars = extractSyntaxThemeVars([
      { scope: 'comment', settings: { foreground: '#00ff00', fontStyle: 'italic' } },
      ...rules,
    ]);

    expect(vars['--wg-hl-comment']).toBe('#7f8796');
    expect(vars['--wg-hl-comment-style']).toBe('normal');
    expect(vars['--wg-hl-keyword']).toBe('#d7915c');
    expect(vars['--wg-hl-keyword-weight']).toBe('700');
    expect(vars['--wg-hl-variable']).toBe('#f9aeb9');
  });

  it('merges Winc Night tokenColors and semanticTokenColors with proper precedence', () => {
    const tokenRules: TextMateRule[] = [
      { scope: 'comment', settings: { foreground: '#7f8796', fontStyle: 'italic' } },
      { scope: ['variable', 'variable.other.constant'], settings: { foreground: '#f9aeb9' } },
    ];
    const semanticColors = {
      type: '#6ddad6',
      function: '#6fb7f0',
      variable: '#f9aeb9',
      'variable.readonly': '#6ddad6',
      property: '#f9aeb9',
    };

    const merged = mergeThemeTokenRules({
      tokenRules,
      semanticColors,
      semanticHighlighting: true,
      activeThemeName: 'Winc Night (夜航)',
    });
    const vars = extractSyntaxThemeVars(merged);

    expect(vars['--wg-hl-type']).toBe('#6ddad6');
    expect(vars['--wg-hl-title']).toBe('#6fb7f0');
    expect(vars['--wg-hl-variable']).toBe('#f9aeb9');
    expect(vars['--wg-hl-property']).toBe('#f9aeb9');
    expect(vars['--wg-hl-constant']).toBe('#6ddad6');
    expect(vars['--wg-hl-comment-style']).toBe('italic');
  });

  it('respects semanticTokenColorCustomizations overrides and enabled: false', () => {
    const tokenRules: TextMateRule[] = [
      { scope: 'variable.other.constant', settings: { foreground: '#f9aeb9' } },
    ];
    const semanticColors = {
      'variable.readonly': '#6ddad6',
    };

    const overridden = mergeThemeTokenRules({
      tokenRules,
      semanticColors,
      activeThemeName: 'Winc Night (夜航)',
      semanticCustom: {
        rules: { 'variable.readonly': '#123456' },
        '[Winc Night (夜航)]': {
          rules: { 'variable.readonly': '#abcdef' },
        },
      },
    });
    expect(extractSyntaxThemeVars(overridden)['--wg-hl-constant']).toBe('#abcdef');

    const disabled = mergeThemeTokenRules({
      tokenRules,
      semanticColors,
      activeThemeName: 'Winc Night (夜航)',
      semanticCustom: {
        enabled: false,
      },
    });
    expect(extractSyntaxThemeVars(disabled)['--wg-hl-constant']).toBe('#f9aeb9');
  });
});
