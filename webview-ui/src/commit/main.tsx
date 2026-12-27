import { render } from 'preact';
import '@vscode/codicons/dist/codicon.css';
import '../common/theme.css';
import './commit.css';
import '../timeline/timeline.css';
import { CommitApp } from './CommitApp';

render(<CommitApp />, document.getElementById('root')!);
