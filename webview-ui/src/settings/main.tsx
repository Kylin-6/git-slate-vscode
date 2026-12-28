import { render } from 'preact';
import '@vscode/codicons/dist/codicon.css';
import '../common/theme.css';
import './settings.css';
import { installOpaqueTooltips } from '../common/tooltip';
import { SettingsApp } from './SettingsApp';

installOpaqueTooltips();
render(<SettingsApp />, document.getElementById('root')!);
