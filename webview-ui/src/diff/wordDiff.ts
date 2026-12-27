export interface WordSegment {
  text: string;
  changed: boolean;
}

export interface WordDiffPair {
  oldSegments: WordSegment[];
  newSegments: WordSegment[];
}

function tokenize(str: string): string[] {
  return str.match(/(\s+|[A-Za-z0-9_]+|[^\sA-Za-z0-9_])/g) ?? [];
}

function mergeSegments(segments: WordSegment[]): WordSegment[] {
  const out: WordSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.changed === seg.changed) {
      prev.text += seg.text;
    } else {
      out.push({ ...seg });
    }
  }
  return out;
}

/**
 * Fast token-level diff between two lines with common prefix/suffix trimming
 * and bounded DP matrix so long minified lines never stall rendering.
 */
export function computeWordDiff(oldText: string, newText: string): WordDiffPair {
  if (oldText === newText) {
    return {
      oldSegments: [{ text: oldText, changed: false }],
      newSegments: [{ text: newText, changed: false }],
    };
  }

  const a = tokenize(oldText);
  const b = tokenize(newText);

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  const prefixText = a.slice(0, prefix).join('');
  const suffixText = suffix > 0 ? a.slice(a.length - suffix).join('') : '';

  // Guard against very long lines: highlight the entire differing middle span
  if (!midA.length || !midB.length || midA.length * midB.length > 4096) {
    return {
      oldSegments: mergeSegments([
        { text: prefixText, changed: false },
        { text: midA.join(''), changed: true },
        { text: suffixText, changed: false },
      ]),
      newSegments: mergeSegments([
        { text: prefixText, changed: false },
        { text: midB.join(''), changed: true },
        { text: suffixText, changed: false },
      ]),
    };
  }

  const n = midA.length;
  const m = midB.length;
  const stride = m + 1;
  const dp = new Uint16Array((n + 1) * stride);

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const pos = i * stride + j;
      dp[pos] = midA[i] === midB[j]
        ? dp[pos + stride + 1] + 1
        : Math.max(dp[pos + stride], dp[pos + 1]);
    }
  }

  const oldSegs: WordSegment[] = prefixText ? [{ text: prefixText, changed: false }] : [];
  const newSegs: WordSegment[] = prefixText ? [{ text: prefixText, changed: false }] : [];

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (midA[i] === midB[j]) {
      oldSegs.push({ text: midA[i], changed: false });
      newSegs.push({ text: midB[j], changed: false });
      i++;
      j++;
    } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
      oldSegs.push({ text: midA[i], changed: true });
      i++;
    } else {
      newSegs.push({ text: midB[j], changed: true });
      j++;
    }
  }
  while (i < n) {
    oldSegs.push({ text: midA[i++], changed: true });
  }
  while (j < m) {
    newSegs.push({ text: midB[j++], changed: true });
  }

  if (suffixText) {
    oldSegs.push({ text: suffixText, changed: false });
    newSegs.push({ text: suffixText, changed: false });
  }

  return {
    oldSegments: mergeSegments(oldSegs),
    newSegments: mergeSegments(newSegs),
  };
}
