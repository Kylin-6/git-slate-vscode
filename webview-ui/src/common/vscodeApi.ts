interface VsCodeApi<TOut> {
  postMessage(message: TOut): void;
  getState<S = unknown>(): S | undefined;
  setState<S = unknown>(state: S): void;
}

declare global {
  interface Window {
    acquireVsCodeApi?: <TOut = unknown>() => VsCodeApi<TOut>;
  }
}

let cachedApi: VsCodeApi<unknown> | undefined;

export function getVsCodeApi<TOut>(): VsCodeApi<TOut> {
  if (!cachedApi) {
    window.addEventListener('message', ({ data }) => {
      if (data?.type !== 'appearance') return;
      document.documentElement.dataset.compact = String(data.compact);
      document.documentElement.dataset.animations = String(data.animations);
    });
    if (typeof window.acquireVsCodeApi === 'function') {
      cachedApi = window.acquireVsCodeApi();
    } else {
      cachedApi = {
        postMessage: () => {},
        getState: () => undefined,
        setState: () => {},
      };
    }
  }
  return cachedApi as VsCodeApi<TOut>;
}
