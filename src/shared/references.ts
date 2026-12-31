// Keep only explicit issue references. A bare #123 also resolves pull requests on GitHub.
export const referencePattern = /\b(PR|MR|pull request|merge request)\s*#(\d+)\b|(?<![\w/#])([#!])(\d+)\b/gi;

export function referenceKind(text: string): 'issue' | 'pull' {
  return text.startsWith('#') ? 'issue' : 'pull';
}

export interface AutoLink {
  pattern: RegExp;
  template: string;
}

export interface ReferenceMatch {
  index: number;
  text: string;
  url?: string;
}

// Match short issue identifiers only. Workspace-supplied rules run on the UI
// thread, so disallow nested repeats, backreferences, and unbounded input.
export function parseAutoLink(value: string): AutoLink | undefined {
  if (value.length > 1200) return;
  const pair = /^(.+?)\s*=>\s*(https:\/\/[a-z0-9.-]+(?::\d+)?\/[^\s\\]+)$/i.exec(value.trim());
  if (!pair) return;
  const [, source, template] = pair;
  if (source.length > 120 || template.length > 1024 || !/\$\d/.test(template)) return;
  const structure = source.replace(/\\[^\d]/g, '_').replace(/\[[^\]]+\]/g, '_');
  if (/\\\d|\(\?|\)[+*?{]|[|{}\s]/.test(structure) || (structure.match(/[+*?]/g)?.length ?? 0) > 2) return;
  const groups = (structure.match(/\(/g) ?? []).length;
  if ([...template.matchAll(/\$(\d+)/g)].some((m) => Number(m[1]) > groups)) return;
  try {
    new URL(template);
    const pattern = new RegExp(source, 'gu');
    if (pattern.test('')) return;
    return { pattern, template };
  } catch {
    return;
  }
}

export function compileAutoLinks(inputs: string[]): AutoLink[] {
  return inputs.slice(0, 20).flatMap((value) => parseAutoLink(value) ?? []);
}

function linkUrl(rule: AutoLink, match: RegExpMatchArray) {
  return rule.template.replace(/\$(\d+)/g, (_, index) => encodeURIComponent(match[Number(index)] ?? ''));
}

export function customReferenceUrl(rules: AutoLink[], reference: string): string | undefined {
  if (!reference || reference.length > 128 || /[\ud800-\udfff]/u.test(reference)) return;
  for (const rule of rules) {
    const match = reference.matchAll(rule.pattern).next().value;
    if (match?.[0] === reference) return linkUrl(rule, match);
  }
}

export function findReferences(text: string, rules: AutoLink[]): ReferenceMatch[] {
  const matches: ReferenceMatch[] = [];
  const bounded = text.slice(0, 16_384);
  if (rules.length) {
    for (const part of bounded.matchAll(/\S+/gu)) {
      if (part[0].length > 128 || /[\ud800-\udfff]/u.test(part[0])) continue;
      for (const rule of rules) {
        for (const match of part[0].matchAll(rule.pattern)) {
          if (!match[0]) continue;
          matches.push({ index: part.index + match.index, text: match[0], url: linkUrl(rule, match) });
          if (matches.length === 100) break;
        }
        if (matches.length === 100) break;
      }
      if (matches.length === 100) break;
    }
  }
  for (const match of bounded.matchAll(referencePattern)) {
    matches.push({ index: match.index, text: match[0] });
    if (matches.length >= 200) break;
  }
  matches.sort((a, b) => a.index - b.index);
  let cursor = 0;
  return matches.filter((match) => {
    if (match.index < cursor) return false;
    cursor = match.index + match.text.length;
    return true;
  });
}
