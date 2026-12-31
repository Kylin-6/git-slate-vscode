import { workspace } from 'vscode';
import { sanitizeSettingValue, type GitSlateSettings, type SettingKey } from './shared/settings.js';

export function readSetting<K extends SettingKey>(key: K, config = workspace.getConfiguration('gitslate')): GitSlateSettings[K] {
  return sanitizeSettingValue(key, config.get(key));
}
