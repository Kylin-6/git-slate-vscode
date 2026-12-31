function columns(text: string): number {
  let width = 0;
  for (const c of text) {
    if (/\p{Mark}/u.test(c)) continue;
    width += /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}\u3000-\u303f\uff01-\uff60]/u.test(c) ? 2 : 1;
  }
  return width;
}

function wrapLine(line: string, limit: number): string {
  if (columns(line) <= limit || /^(?:\s|>|#|[-\w]+:\s)/.test(line)) return line;
  const prefix = /^(?:[-*+]|\d+\.)\s+/.exec(line)?.[0] ?? '';
  let current = prefix;
  let used = columns(prefix);
  let spaces = '';
  const parts: string[] = [];
  const tokens = line.slice(prefix.length).match(/https?:\/\/\S+|`[^`]*`|\s+|[\x21-\x7e]+|[^\s]\p{Mark}*/gu) ?? [];
  for (const token of tokens) {
    if (/^\s/.test(token)) { spaces = token; continue; }
    const width = columns(token);
    if (used > prefix.length && used + spaces.length + width > limit) {
      parts.push(current);
      current = ' '.repeat(prefix.length);
      used = prefix.length;
      spaces = '';
    }
    current += spaces + token;
    used += spaces.length + width;
    spaces = '';
  }
  return [...parts, current + spaces].join('\n');
}

export function wrapCommitMessage(message: string, limit: number): string {
  if (!limit) return message;
  let fence = '';
  return message.split(/\r?\n/).map((line, i) => {
    if (!i) return line;
    const marker = /^\s*(```|~~~)/.exec(line)?.[1];
    if (marker) {
      if (!fence || fence === marker) fence = fence ? '' : marker;
      return line;
    }
    return fence ? line : wrapLine(line, limit);
  }).join('\n');
}
