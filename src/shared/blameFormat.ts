import { tr } from './i18n.js';
import type { BlameDateFormat, BlameDisplayFormat } from './settings.js';

export interface InlineBlameFormatInput {
  shortHash: string;
  author: string;
  summary: string;
  formattedDate: string;
  isUncommitted: boolean;
}

export interface InlineBlameFormatOptions {
  format: BlameDisplayFormat;
  maxSummaryLength: number;
  showUncommitted: boolean;
}

function truncateSummary(str: string, max: number): string {
  return str.length > max ? `${str.slice(0, max - 1)}…` : str;
}

export function formatInlineBlameText(
  input: InlineBlameFormatInput,
  options: InlineBlameFormatOptions,
): string | null {
  if (input.isUncommitted) {
    return options.showUncommitted ? tr('你 · 未提交的更改') : null;
  }

  const summary = truncateSummary(input.summary, options.maxSummaryLength);

  switch (options.format) {
    case 'hashFull':
      return `${input.shortHash} · ${input.author}, ${input.formattedDate} · ${summary}`;
    case 'compact':
      return `${input.author}, ${input.formattedDate}`;
    case 'authorOnly':
      return input.author;
    case 'summaryOnly':
      return `${input.formattedDate} · ${summary}`;
    case 'full':
    default:
      return `${input.author}, ${input.formattedDate} · ${summary}`;
  }
}

export function sampleFormattedDate(dateFormat: BlameDateFormat): string {
  if (dateFormat === 'iso') return '2026-12-23';
  if (dateFormat === 'relative') return tr('3 小时前');
  return tr('12月23日');
}
