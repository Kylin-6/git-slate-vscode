import { render } from 'preact';
import '@vscode/codicons/dist/codicon.css';
import '../common/theme.css';
import './diff.css';
import { DiffApp } from './DiffApp';

render(<DiffApp />, document.getElementById('root')!);
