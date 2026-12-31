import { tr } from './i18n.js';
export const rebaseActions = ['pick', 'reword', 'squash', 'fixup', 'drop'] as const;
export type RebaseAction = typeof rebaseActions[number];

export interface RebaseStep {
  hash: string;
  message: string;
  action: RebaseAction;
}

export interface RebasePlan {
  head: string;
  branch: string;
  base: string | null;
  published: boolean;
  steps: RebaseStep[];
}

export function planError(steps: RebaseStep[]): string | undefined {
  let kept = 0;
  for (const step of steps) {
    if (!rebaseActions.includes(step.action)) return tr('未知的变基操作');
    if (step.action === 'drop') continue;
    if (step.action === 'reword' && (!step.message.trim() || step.message.includes('\0'))) {
      return tr('请填写新的提交说明');
    }
    if (step.action === 'squash' || step.action === 'fixup') {
      if (!kept) return tr('合并或修正前需要保留一条提交');
    } else {
      kept++;
    }
  }
  if (!kept) return tr('至少保留一条提交');
}

// Match only unambiguous subjects. Ambiguous targets stay visible for manual placement.
export function foldFixups(steps: RebaseStep[]): RebaseStep[] {
  const result: RebaseStep[] = [];
  for (const step of steps) {
    const match = /^(fixup|squash)! (.+)/.exec(step.message);
    if (match) {
      const matches = result.filter((row) =>
        row.action === 'pick' && row.message.split('\n')[0] === match[2]);
      if (matches.length === 1) {
        let i = result.indexOf(matches[0]) + 1;
        while (result[i]?.action === 'fixup' || result[i]?.action === 'squash') i++;
        result.splice(i, 0, { ...step, action: match[1] === 'fixup' ? 'fixup' : 'squash' });
        continue;
      }
    }
    result.push(step);
  }
  return result;
}
