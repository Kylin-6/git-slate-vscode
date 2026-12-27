import { describe, expect, it } from 'vitest';
import { computeDagLayout, type DagInputCommit } from '../../src/git/dag.js';
import { parseUnifiedDiff } from '../../src/git/diff.js';

describe('large repository performance benchmarks', () => {
  it('computes DAG layout for 10,000 commits with periodic merges under 300ms', () => {
    const commits: DagInputCommit[] = [];
    const total = 10_000;
    for (let i = total; i >= 1; i--) {
      const hash = `c${i.toString().padStart(6, '0')}`;
      if (i === 1) {
        commits.push({ hash, parents: [] });
      } else if (i % 50 === 0 && i > 5) {
        // Periodic merge commit
        commits.push({
          hash,
          parents: [
            `c${(i - 1).toString().padStart(6, '0')}`,
            `c${(i - 3).toString().padStart(6, '0')}`,
          ],
        });
      } else {
        commits.push({ hash, parents: [`c${(i - 1).toString().padStart(6, '0')}`] });
      }
    }

    const start = performance.now();
    const layout = computeDagLayout(commits);
    const elapsed = performance.now() - start;

    expect(layout).toHaveLength(total);
    expect(elapsed).toBeLessThan(300);
  });

  it('parses a 50-file 5,000-line unified diff under 150ms', () => {
    const chunks: string[] = [];
    for (let f = 0; f < 50; f++) {
      chunks.push(
        `diff --git a/src/mod_${f}.ts b/src/mod_${f}.ts`,
        `--- a/src/mod_${f}.ts`,
        `+++ b/src/mod_${f}.ts`,
        `@@ -1,50 +1,50 @@`,
      );
      for (let l = 0; l < 50; l++) {
        chunks.push(`-const oldVal_${l} = ${l};`, `+const newVal_${l} = ${l + 1};`);
      }
    }
    const raw = chunks.join('\n');

    const start = performance.now();
    const files = parseUnifiedDiff(raw, false);
    const elapsed = performance.now() - start;

    expect(files).toHaveLength(50);
    expect(files[0].additions).toBe(50);
    expect(elapsed).toBeLessThan(150);
  });
});
