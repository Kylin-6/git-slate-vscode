import { tr } from '../../../src/shared/i18n';
import { createContext, type ComponentChildren } from 'preact';
import { useContext, useMemo } from 'preact/hooks';
import { compileAutoLinks, findReferences, type AutoLink } from '../../../src/shared/references';
import { getVsCodeApi } from './vscodeApi';

const Rules = createContext<AutoLink[]>([]);

export function ReferenceProvider({ values, children }: { values: string[]; children: ComponentChildren }) {
  const rules = useMemo(() => compileAutoLinks(values ?? []), [values]);
  return <Rules.Provider value={rules}>{children}</Rules.Provider>;
}

export function References({ text }: { text: string }) {
  const rules = useContext(Rules);
  const parts = [];
  let offset = 0;
  for (const match of findReferences(text, rules)) {
    const reference = match.text;
    parts.push(text.slice(offset, match.index));
    parts.push(
      <button
        key={match.index}
        class="wg-reference"
        title={match.url ?? tr('在远程仓库打开 {0}', reference)}
        onClick={(event) => {
          event.stopPropagation();
          getVsCodeApi().postMessage({ type: 'openReference', reference });
        }}
        onDblClick={(event) => event.stopPropagation()}
      >{reference}</button>,
    );
    offset = match.index + reference.length;
  }
  return <>{parts}{text.slice(offset)}</>;
}
