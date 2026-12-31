import { tr } from './i18n.js';
import { ALL_SETTING_KEYS, isSettingKey, sanitizeSettingValue, type GitSlateSettings } from './settings.js';

// Only explicit overrides belong in a portable profile. Never select an executable from a file.
export function exportSettings(values: Partial<GitSlateSettings>): string {
  const entries = ALL_SETTING_KEYS.filter((key) => key !== 'git.path' && values[key] !== undefined)
    .map((key) => [`gitslate.${key}`, values[key]]);
  return JSON.stringify(Object.fromEntries(entries), null, 2) + '\n';
}

export function parseSettingsFile(text: string): Partial<GitSlateSettings> {
  const data: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length) {
    throw new Error(tr('请选择包含 GitSlate 设置的 JSON 对象'));
  }
  const result: Partial<GitSlateSettings> = {};
  for (const [name, value] of Object.entries(data)) {
    const key = name.slice('gitslate.'.length);
    if (!name.startsWith('gitslate.') || !isSettingKey(key) || key === 'git.path') {
      throw new Error(tr('无法导入此配置项：{0}', name));
    }
    const sanitized = sanitizeSettingValue(key, value);
    if (JSON.stringify(sanitized) !== JSON.stringify(value)) {
      throw new Error(tr('配置值无效：{0}', name));
    }
    Object.assign(result, { [key]: sanitized });
  }
  return result;
}
