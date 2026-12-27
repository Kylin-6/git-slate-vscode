export interface TextMateSettings {
  foreground?: string;
  background?: string;
  fontStyle?: string;
}

export interface TextMateRule {
  name?: string;
  scope?: string | string[];
  settings?: TextMateSettings;
}

export interface TokenColorCustomizations {
  comments?: string | TextMateSettings;
  strings?: string | TextMateSettings;
  keywords?: string | TextMateSettings;
  numbers?: string | TextMateSettings;
  types?: string | TextMateSettings;
  functions?: string | TextMateSettings;
  variables?: string | TextMateSettings;
  textMateRules?: TextMateRule[];
  [themeKey: string]: unknown;
}

export interface SemanticTokenRuleValue {
  foreground?: string;
  fontStyle?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
}

export type SemanticTokenColors = Record<string, string | SemanticTokenRuleValue>;

export interface SemanticTokenColorCustomizations {
  enabled?: boolean;
  rules?: SemanticTokenColors;
  [themeKey: string]: unknown;
}

const SEMANTIC_STYLE_FLAGS = ['bold', 'italic', 'underline', 'strikethrough'] as const;

/**
 * Ordered from fallback to primary so precedence is deterministic regardless
 * of JSON key order. Language-scoped (`variable:cpp`) and wildcard keys
 * (`*.deprecated`) are intentionally ignored.
 */
const SEMANTIC_TOKEN_SCOPE_ENTRIES: Array<[string, string[]]> = [
  ['comment', ['comment']],
  ['modifier', ['storage.modifier']],
  ['keyword', ['keyword.control', 'keyword']],
  ['operator', ['keyword.operator']],
  ['string', ['string']],
  ['regexp', ['string.regexp']],
  ['number', ['constant.numeric']],
  ['typeParameter', ['support.class']],
  ['enum', ['support.class']],
  ['interface', ['support.class']],
  ['struct', ['support.class']],
  ['class', ['support.type']],
  ['type', ['entity.name.type']],
  ['method', ['support.function']],
  ['function.defaultLibrary', ['support.function']],
  ['function', ['entity.name.function']],
  ['enumMember', ['constant.other']],
  ['macro', ['support.constant']],
  ['variable.constant', ['variable.other.constant']],
  ['variable.readonly', ['variable.other.constant']],
  ['parameter', ['variable.parameter']],
  ['variable.defaultLibrary', ['variable.language']],
  ['variable', ['variable', 'variable.other']],
  ['property', ['variable.other.property', 'support.variable.property']],
];

const SHORTHAND_SCOPES: Record<string, string[]> = {
  comments: ['comment', 'punctuation.definition.comment'],
  strings: ['string'],
  keywords: ['keyword', 'storage'],
  numbers: ['constant.numeric'],
  types: ['entity.name.type', 'support.type', 'support.class'],
  functions: ['entity.name.function', 'support.function'],
  variables: ['variable'],
};

const TOKEN_CSS_SLOTS: Array<{
  cssVar: string;
  scopes: string[];
  includeFontStyle?: boolean;
  includeFontWeight?: boolean;
}> = [
  {
    cssVar: '--wg-hl-comment',
    scopes: ['comment', 'comment.line', 'comment.block', 'punctuation.definition.comment'],
    includeFontStyle: true,
  },
  {
    cssVar: '--wg-hl-keyword',
    scopes: ['keyword.control', 'keyword', 'storage.type', 'storage.modifier', 'storage'],
    includeFontStyle: true,
    includeFontWeight: true,
  },
  {
    cssVar: '--wg-hl-built-in',
    scopes: ['support.function', 'support.class', 'support.type', 'entity.name.type'],
  },
  {
    cssVar: '--wg-hl-type',
    scopes: ['entity.name.type', 'support.type', 'support.class', 'storage.type'],
    includeFontStyle: true,
  },
  {
    cssVar: '--wg-hl-title',
    scopes: ['entity.name.function', 'support.function', 'entity.name.section'],
    includeFontWeight: true,
  },
  {
    cssVar: '--wg-hl-section',
    scopes: ['entity.name.section', 'markup.heading', 'entity.name.function'],
  },
  {
    cssVar: '--wg-hl-string',
    scopes: ['string', 'string.quoted', 'string.quoted.double', 'string.quoted.single', 'string.template'],
  },
  {
    cssVar: '--wg-hl-regexp',
    scopes: ['string.regexp', 'constant.regexp', 'string'],
  },
  {
    cssVar: '--wg-hl-number',
    scopes: ['constant.numeric', 'constant.numeric.integer', 'constant.numeric.float'],
  },
  {
    cssVar: '--wg-hl-literal',
    scopes: ['constant.language', 'constant.language.boolean', 'constant.numeric'],
  },
  {
    cssVar: '--wg-hl-constant',
    scopes: ['variable.other.constant', 'support.constant', 'constant.other', 'constant'],
  },
  {
    cssVar: '--wg-hl-variable',
    scopes: ['variable', 'variable.other', 'variable.parameter'],
  },
  {
    cssVar: '--wg-hl-variable-lang',
    scopes: ['variable.language', 'variable.other', 'variable'],
  },
  {
    cssVar: '--wg-hl-attr',
    scopes: ['entity.other.attribute-name', 'support.type.property-name', 'variable.other.property', 'variable'],
  },
  {
    cssVar: '--wg-hl-property',
    scopes: ['variable.other.property', 'support.variable.property', 'support.type.property-name', 'variable'],
  },
  {
    cssVar: '--wg-hl-tag',
    scopes: ['entity.name.tag', 'entity.name.type', 'keyword'],
  },
  {
    cssVar: '--wg-hl-meta',
    scopes: ['meta.preprocessor', 'keyword.control.directive', 'keyword.control', 'keyword'],
  },
  {
    cssVar: '--wg-hl-operator',
    scopes: ['keyword.operator', 'keyword'],
  },
  {
    cssVar: '--wg-hl-symbol',
    scopes: ['constant.other.symbol', 'support.constant', 'constant.other', 'constant.numeric'],
  },
  {
    cssVar: '--wg-hl-addition',
    scopes: ['markup.inserted', 'markup.inserted.diff'],
  },
  {
    cssVar: '--wg-hl-deletion',
    scopes: ['markup.deleted', 'markup.deleted.diff'],
  },
];

/**
 * Strips // line comments, /* block comments *\/, and trailing commas while
 * leaving string literals untouched so VS Code JSONC themes parse safely.
 */
export function stripJsonCommentsAndTrailingCommas(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < raw.length && raw[i] !== '\n') {
        i += 1;
      }
      if (i < raw.length) {
        out += '\n';
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) {
        if (raw[i] === '\n') out += '\n';
        i += 1;
      }
      i += 1;
      continue;
    }

    out += ch;
  }

  // Remove trailing commas before } or ] outside strings
  let cleaned = '';
  inString = false;
  escaped = false;
  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    if (inString) {
      cleaned += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < out.length && /\s/.test(out[j])) {
        j += 1;
      }
      if (out[j] === '}' || out[j] === ']') {
        continue;
      }
    }
    cleaned += ch;
  }

  return cleaned;
}

function normalizeScopes(scope: string | string[] | undefined): string[] {
  if (!scope) return [];
  const rawList = Array.isArray(scope) ? scope : scope.split(',');
  return rawList.map((s) => s.trim()).filter(Boolean);
}

/**
 * Returns match rank for a rule scope against a target scope:
 * - 0: no match
 * - 1..999: prefix match score (longer prefix wins)
 * - 1000: exact match
 */
function scopeMatchScore(ruleScope: string, targetScope: string): number {
  if (ruleScope === targetScope) {
    return 1000;
  }
  if (targetScope.startsWith(`${ruleScope}.`)) {
    return ruleScope.length;
  }
  return 0;
}

function resolveScopeSetting(
  rules: TextMateRule[],
  targetScopes: string[],
  field: 'foreground' | 'fontStyle',
): string | undefined {
  for (const target of targetScopes) {
    let bestScore = 0;
    let bestValue: string | undefined;

    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      const val = rule.settings?.[field];
      if (val === undefined) {
        continue;
      }
      const scopes = normalizeScopes(rule.scope);
      if (scopes.length === 0) {
        continue;
      }

      let ruleBest = 0;
      for (const s of scopes) {
        const score = scopeMatchScore(s, target);
        if (score > ruleBest) {
          ruleBest = score;
        }
      }

      if (ruleBest > 0 && ruleBest >= bestScore) {
        bestScore = ruleBest;
        bestValue = val;
      }
    }

    if (bestValue !== undefined) {
      return bestValue;
    }
  }
  return undefined;
}

/**
 * Converts a merged array of TextMate rules into CSS custom properties
 * consumed by `diff.css` for `.hljs-*` syntax classes.
 */
export function extractSyntaxThemeVars(rules: TextMateRule[]): Record<string, string> {
  const vars: Record<string, string> = {};

  for (const slot of TOKEN_CSS_SLOTS) {
    const fg = resolveScopeSetting(rules, slot.scopes, 'foreground');
    if (fg) {
      vars[slot.cssVar] = fg;
    }
    if (slot.includeFontStyle || slot.includeFontWeight) {
      const fsVal = resolveScopeSetting(rules, slot.scopes, 'fontStyle');
      if (slot.includeFontStyle) {
        vars[`${slot.cssVar}-style`] =
          fsVal !== undefined && /\bitalic\b/i.test(fsVal) ? 'italic' : 'normal';
      }
      if (slot.includeFontWeight) {
        vars[`${slot.cssVar}-weight`] =
          fsVal !== undefined && /\bbold\b/i.test(fsVal) ? '700' : 'normal';
      }
    }
  }

  return vars;
}

export function customizationsToRules(custom: TokenColorCustomizations | undefined): TextMateRule[] {
  if (!custom || typeof custom !== 'object') {
    return [];
  }
  const rules: TextMateRule[] = [];

  for (const [key, scopes] of Object.entries(SHORTHAND_SCOPES)) {
    const entry = custom[key];
    if (typeof entry === 'string' && entry.trim()) {
      rules.push({ scope: scopes, settings: { foreground: entry.trim() } });
    } else if (entry && typeof entry === 'object') {
      const s = entry as TextMateSettings;
      if (s.foreground !== undefined || s.fontStyle !== undefined) {
        rules.push({ scope: scopes, settings: s });
      }
    }
  }

  if (Array.isArray(custom.textMateRules)) {
    rules.push(...custom.textMateRules);
  }

  return rules;
}

function normalizeSemanticValue(
  entry: string | SemanticTokenRuleValue | undefined,
): TextMateSettings | undefined {
  if (typeof entry === 'string') {
    const fg = entry.trim();
    return fg ? { foreground: fg } : undefined;
  }
  if (!entry || typeof entry !== 'object') {
    return undefined;
  }

  const settings: TextMateSettings = {};
  if (typeof entry.foreground === 'string' && entry.foreground.trim()) {
    settings.foreground = entry.foreground.trim();
  }

  const styleSet = new Set<string>();
  let hasFontStyle = false;

  if (typeof entry.fontStyle === 'string') {
    hasFontStyle = true;
    for (const token of entry.fontStyle.split(/\s+/)) {
      if (token) {
        styleSet.add(token);
      }
    }
  }

  for (const flag of SEMANTIC_STYLE_FLAGS) {
    const val = entry[flag];
    if (typeof val === 'boolean') {
      hasFontStyle = true;
      if (val) {
        styleSet.add(flag);
      } else {
        styleSet.delete(flag);
      }
    }
  }

  if (hasFontStyle) {
    settings.fontStyle = Array.from(styleSet).join(' ');
  }

  if (settings.foreground === undefined && settings.fontStyle === undefined) {
    return undefined;
  }
  return settings;
}

export function semanticTokenColorsToRules(
  semanticColors: SemanticTokenColors | undefined,
): TextMateRule[] {
  if (!semanticColors || typeof semanticColors !== 'object') {
    return [];
  }

  const rules: TextMateRule[] = [];
  for (const [key, scopes] of SEMANTIC_TOKEN_SCOPE_ENTRIES) {
    if (!Object.prototype.hasOwnProperty.call(semanticColors, key)) {
      continue;
    }
    const settings = normalizeSemanticValue(semanticColors[key]);
    if (settings) {
      rules.push({ scope: scopes, settings });
    }
  }

  return rules;
}

export interface MergeThemeTokenRulesInput {
  tokenRules: TextMateRule[];
  semanticColors?: SemanticTokenColors;
  semanticHighlighting?: boolean;
  activeThemeName?: string;
  tokenCustom?: TokenColorCustomizations;
  semanticCustom?: SemanticTokenColorCustomizations;
}

export function mergeThemeTokenRules(input: MergeThemeTokenRulesInput): TextMateRule[] {
  const themeKey = input.activeThemeName ? `[${input.activeThemeName}]` : undefined;

  const scopedTokenCustom =
    themeKey && input.tokenCustom && typeof input.tokenCustom[themeKey] === 'object'
      ? (input.tokenCustom[themeKey] as TokenColorCustomizations)
      : undefined;

  const scopedSemanticCustom =
    themeKey && input.semanticCustom && typeof input.semanticCustom[themeKey] === 'object'
      ? (input.semanticCustom[themeKey] as SemanticTokenColorCustomizations)
      : undefined;

  let semanticEnabled: boolean;
  if (typeof scopedSemanticCustom?.enabled === 'boolean') {
    semanticEnabled = scopedSemanticCustom.enabled;
  } else if (typeof input.semanticCustom?.enabled === 'boolean') {
    semanticEnabled = input.semanticCustom.enabled;
  } else {
    semanticEnabled = input.semanticHighlighting !== false;
  }

  let rules: TextMateRule[] = [...input.tokenRules];

  if (semanticEnabled) {
    rules = rules.concat(semanticTokenColorsToRules(input.semanticColors));
  }

  rules = rules.concat(customizationsToRules(input.tokenCustom));
  rules = rules.concat(customizationsToRules(scopedTokenCustom));

  if (semanticEnabled) {
    rules = rules.concat(semanticTokenColorsToRules(input.semanticCustom?.rules));
    rules = rules.concat(semanticTokenColorsToRules(scopedSemanticCustom?.rules));
  }

  return rules;
}
