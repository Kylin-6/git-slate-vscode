import { render } from 'preact';
import '@vscode/codicons/dist/codicon.css';
import '../common/theme.css';
import './commit.css';
import '../timeline/timeline.css';
import '../inspect/inspect.css';
import { installOpaqueTooltips } from '../common/tooltip';
import { CommitApp } from './CommitApp';

installOpaqueTooltips();
render(<CommitApp />, document.getElementById('root')!);
