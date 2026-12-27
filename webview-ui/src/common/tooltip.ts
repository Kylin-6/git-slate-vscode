let installed = false;

function migrateTitle(el: Element): void {
  if (!el.hasAttribute('title')) return;
  const val = el.getAttribute('title');
  el.removeAttribute('title');
  if (val && val.trim()) {
    el.setAttribute('data-wg-tip', val);
  } else {
    el.removeAttribute('data-wg-tip');
  }
}

function sweepNode(node: Node): void {
  if (!(node instanceof Element)) return;
  migrateTitle(node);
  const descendants = node.querySelectorAll('[title]');
  for (let i = 0; i < descendants.length; i++) {
    migrateTitle(descendants[i]);
  }
}

/**
 * Globally replaces native HTML `title` attributes across all GitSlate webviews
 * with a solid, VS Code theme-native tooltip so Linux/Wayland Electron never
 * renders semi-transparent ghost title popups.
 */
export function installOpaqueTooltips(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;

  const tipEl = document.createElement('div');
  tipEl.className = 'wg-global-tooltip';
  tipEl.setAttribute('role', 'tooltip');
  tipEl.hidden = true;
  document.body.appendChild(tipEl);

  let activeTarget: Element | null = null;
  let timer: number | null = null;

  const hide = () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    activeTarget = null;
    tipEl.hidden = true;
  };

  const showFor = (target: Element) => {
    const text = target.getAttribute('data-wg-tip');
    if (!text || !target.isConnected) {
      hide();
      return;
    }

    tipEl.textContent = text;
    tipEl.hidden = false;
    tipEl.style.left = '0px';
    tipEl.style.top = '0px';

    const targetRect = target.getBoundingClientRect();
    const tipRect = tipEl.getBoundingClientRect();
    const pad = 6;

    let left = targetRect.left + targetRect.width / 2 - tipRect.width / 2;
    left = Math.max(pad, Math.min(window.innerWidth - tipRect.width - pad, left));

    let top = targetRect.bottom + 6;
    if (top + tipRect.height > window.innerHeight - pad && targetRect.top - tipRect.height - 6 >= pad) {
      top = targetRect.top - tipRect.height - 6;
    } else if (top + tipRect.height > window.innerHeight - pad) {
      top = Math.max(pad, window.innerHeight - tipRect.height - pad);
    }

    tipEl.style.left = `${Math.round(left)}px`;
    tipEl.style.top = `${Math.round(top)}px`;
  };

  const findTipTarget = (start: EventTarget | null): Element | null => {
    let curr = start instanceof Element ? start : null;
    while (curr && curr !== document.body) {
      migrateTitle(curr);
      if (curr.hasAttribute('data-wg-tip')) {
        return curr;
      }
      curr = curr.parentElement;
    }
    return null;
  };

  document.addEventListener(
    'mouseover',
    (e) => {
      const target = findTipTarget(e.target);
      if (!target) {
        if (activeTarget) hide();
        return;
      }
      if (target === activeTarget) return;

      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      activeTarget = target;
      tipEl.hidden = true;
      timer = window.setTimeout(() => {
        timer = null;
        if (activeTarget === target) {
          showFor(target);
        }
      }, 360);
    },
    true,
  );

  document.addEventListener(
    'mouseout',
    (e) => {
      if (!activeTarget) return;
      const related = e.relatedTarget instanceof Node ? e.relatedTarget : null;
      if (related && activeTarget.contains(related)) return;
      hide();
    },
    true,
  );

  document.addEventListener('mousedown', hide, true);
  document.addEventListener('keydown', hide, true);
  document.addEventListener('scroll', hide, true);
  document.addEventListener('wheel', hide, { capture: true, passive: true });
  window.addEventListener('blur', hide);

  sweepNode(document.body);

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'attributes' && m.target instanceof Element) {
        migrateTitle(m.target);
        if (m.target === activeTarget && !tipEl.hidden) {
          showFor(m.target);
        }
      } else if (m.type === 'childList') {
        for (let i = 0; i < m.addedNodes.length; i++) {
          sweepNode(m.addedNodes[i]);
        }
      }
    }
  });

  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['title'],
  });
}
