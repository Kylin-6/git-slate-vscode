import { tr } from '../shared/i18n.js';
function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function formatRelativeChineseTime(unixSeconds: number, now: Date = new Date()): string {
  const d = new Date(unixSeconds * 1000);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86_400_000);

  const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (dayDiff === 0) {
    return tr('今天 {0}', hhmm);
  }
  if (dayDiff === 1) {
    return tr('昨天 {0}', hhmm);
  }
  if (d.getFullYear() === now.getFullYear()) {
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hhmm}`;
  }
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatBlameChineseDate(unixSeconds: number, now: Date = new Date()): string {
  const d = new Date(unixSeconds * 1000);
  if (d.getFullYear() === now.getFullYear()) {
    return tr('{0}月{1}日', d.getMonth() + 1, d.getDate());
  }
  return tr('{0}年{1}月{2}日', d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export function formatBlameIsoDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatExactDateTime(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatDetailRelativeTime(unixSeconds: number, now: Date = new Date()): string {
  const diffSec = Math.floor(now.getTime() / 1000) - unixSeconds;
  if (diffSec >= 0 && diffSec < 60) {
    return tr('刚刚');
  }
  if (diffSec >= 60 && diffSec < 3600) {
    return tr('{0} 分钟前', Math.floor(diffSec / 60));
  }
  if (diffSec >= 3600 && diffSec < 86400) {
    return tr('{0} 小时前', Math.floor(diffSec / 3600));
  }
  return formatRelativeChineseTime(unixSeconds, now);
}
