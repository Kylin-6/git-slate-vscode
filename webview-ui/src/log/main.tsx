import { render } from 'preact';
import '@vscode/codicons/dist/codicon.css';
import '../common/theme.css';
import './log.css';
import { installOpaqueTooltips } from '../common/tooltip';
import { LogApp } from './LogApp';

installOpaqueTooltips();
render(<LogApp />, document.getElementById('root')!);
