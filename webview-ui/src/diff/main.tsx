import { render } from 'preact';
import '@vscode/codicons/dist/codicon.css';
import '../common/theme.css';
import './diff.css';
import { installOpaqueTooltips } from '../common/tooltip';
import { DiffApp } from './DiffApp';

installOpaqueTooltips();
render(<DiffApp />, document.getElementById('root')!);
