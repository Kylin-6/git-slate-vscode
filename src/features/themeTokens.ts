import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  extractSyntaxThemeVars,
  mergeThemeTokenRules,
  stripJsonCommentsAndTrailingCommas,
  type SemanticTokenColorCustomizations,
  type SemanticTokenColors,
  type TextMateRule,
  type TokenColorCustomizations,
} from './themeTokensCore.js';

export type {
  MergeThemeTokenRulesInput,
  SemanticTokenColorCustomizations,
  SemanticTokenColors,
  SemanticTokenRuleValue,
  TextMateRule,
  TextMateSettings,
  TokenColorCustomizations,
} from './themeTokensCore.js';
export {
  extractSyntaxThemeVars,
  mergeThemeTokenRules,
  semanticTokenColorsToRules,
  stripJsonCommentsAndTrailingCommas,
} from './themeTokensCore.js';

interface RawThemeFile {
  include?: string;
  tokenColors?: TextMateRule[];
  settings?: TextMateRule[];
  semanticHighlighting?: boolean;
  semanticTokenColors?: SemanticTokenColors;
  colors?: Record<string, string>;
}

interface ThemeFileData {
  tokenRules: TextMateRule[];
  semanticColors: SemanticTokenColors;
  semanticHighlighting?: boolean;
}

interface ThemeContribution {
  id?: string;
  label?: string;
  path?: string;
}

async function loadThemeFileData(
  filePath: string,
  visited = new Set<string>(),
): Promise<ThemeFileData> {
  const resolved = path.resolve(filePath);
  if (visited.has(resolved)) {
    return { tokenRules: [], semanticColors: {} };
  }
  visited.add(resolved);

  let rawText: string;
  try {
    rawText = await fs.readFile(resolved, 'utf8');
  } catch {
    return { tokenRules: [], semanticColors: {} };
  }

  let parsed: RawThemeFile;
  try {
    parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(rawText)) as RawThemeFile;
  } catch {
    return { tokenRules: [], semanticColors: {} };
  }

  let tokenRules: TextMateRule[] = [];
  let semanticColors: SemanticTokenColors = {};
  let semanticHighlighting: boolean | undefined;

  if (typeof parsed.include === 'string' && parsed.include.trim()) {
    const includePath = path.resolve(path.dirname(resolved), parsed.include);
    const base = await loadThemeFileData(includePath, visited);
    tokenRules = tokenRules.concat(base.tokenRules);
    semanticColors = { ...base.semanticColors };
    semanticHighlighting = base.semanticHighlighting;
  }

  if (Array.isArray(parsed.tokenColors)) {
    tokenRules = tokenRules.concat(parsed.tokenColors);
  } else if (Array.isArray(parsed.settings)) {
    // Legacy tmTheme-style JSON array
    tokenRules = tokenRules.concat(parsed.settings);
  }

  if (parsed.semanticTokenColors && typeof parsed.semanticTokenColors === 'object') {
    semanticColors = { ...semanticColors, ...parsed.semanticTokenColors };
  }

  if (typeof parsed.semanticHighlighting === 'boolean') {
    semanticHighlighting = parsed.semanticHighlighting;
  }

  return { tokenRules, semanticColors, semanticHighlighting };
}

function findThemeJsonPath(themeName: string): string | undefined {
  const trimmed = themeName.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();

  let caseInsensitiveMatch: string | undefined;

  for (const ext of vscode.extensions.all) {
    const themes = (ext.packageJSON as { contributes?: { themes?: ThemeContribution[] } })
      ?.contributes?.themes;
    if (!Array.isArray(themes)) continue;

    for (const theme of themes) {
      if (!theme.path) continue;
      const absPath = path.resolve(ext.extensionPath, theme.path);
      if (theme.id === trimmed || theme.label === trimmed) {
        return absPath;
      }
      if (
        !caseInsensitiveMatch &&
        (theme.id?.toLowerCase() === lower || theme.label?.toLowerCase() === lower)
      ) {
        caseInsensitiveMatch = absPath;
      }
    }
  }

  return caseInsensitiveMatch;
}

export async function resolveActiveSyntaxThemeVars(): Promise<Record<string, string>> {
  const activeThemeName = vscode.workspace
    .getConfiguration('workbench')
    .get<string>('colorTheme', '');

  let themeData: ThemeFileData = { tokenRules: [], semanticColors: {} };
  const themePath = findThemeJsonPath(activeThemeName);
  if (themePath) {
    themeData = await loadThemeFileData(themePath);
  }

  const editorConfig = vscode.workspace.getConfiguration('editor');
  const tokenCustom = editorConfig.get<TokenColorCustomizations>('tokenColorCustomizations');
  const semanticCustom = editorConfig.get<SemanticTokenColorCustomizations>(
    'semanticTokenColorCustomizations',
  );

  const rules = mergeThemeTokenRules({
    tokenRules: themeData.tokenRules,
    semanticColors: themeData.semanticColors,
    semanticHighlighting: themeData.semanticHighlighting,
    activeThemeName,
    tokenCustom,
    semanticCustom,
  });

  return extractSyntaxThemeVars(rules);
}
