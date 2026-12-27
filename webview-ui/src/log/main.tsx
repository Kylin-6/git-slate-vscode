import { render } from 'preact';
import '@vscode/codicons/dist/codicon.css';
import '../common/theme.css';
import './log.css';
import { LogApp } from './LogApp';

render(<LogApp />, document.getElementById('root')!);
