import { tr } from '../../../src/shared/i18n';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';

export interface DropdownOption {
  value: string;
  label: string;
  group?: string;
  icon?: string;
  description?: string;
}

export interface DropdownSelectProps {
  prefix?: string;
  value: string;
  options: DropdownOption[];
  placeholder?: string;
  active?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  title?: string;
  triggerIcon?: string;
  className?: string;
  minMenuWidth?: number;
  onChange: (value: string) => void;
}

export function DropdownSelect({
  prefix,
  value,
  options,
  placeholder = tr('全部'),
  active = false,
  searchable,
  searchPlaceholder = tr('搜索...'),
  title,
  triggerIcon,
  className,
  minMenuWidth = 176,
  onChange,
}: DropdownSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxHeight: number }>({
    left: 0,
    top: 0,
    width: minMenuWidth,
    maxHeight: 280,
  });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const showSearch = searchable ?? options.length > 8;
  const selectedOption = useMemo(
    () => options.find((o) => o.value === value),
    [options, value],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.description && o.description.toLowerCase().includes(q)),
    );
  }, [options, query]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const pad = 6;
    const width = Math.min(Math.max(rect.width + 32, minMenuWidth), window.innerWidth - pad * 2);
    let left = rect.left;
    if (left + width > window.innerWidth - pad) {
      left = Math.max(pad, window.innerWidth - width - pad);
    }

    const spaceBelow = window.innerHeight - rect.bottom - pad - 4;
    const spaceAbove = rect.top - pad - 4;
    const openAbove = spaceBelow < 160 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(320, openAbove ? spaceAbove : spaceBelow));
    const top = openAbove ? Math.max(pad, rect.top - Math.min(maxHeight, 320) - 4) : rect.bottom + 4;

    setPos({ left: Math.round(left), top: Math.round(top), width: Math.round(width), maxHeight });
  }, [open, minMenuWidth]);

  useEffect(() => {
    if (!open) return;
    const idx = filtered.findIndex((o) => o.value === value);
    setHighlightIdx(idx >= 0 ? idx : 0);
  }, [open, query]);

  useEffect(() => {
    if (!open) return;
    if (showSearch) {
      window.setTimeout(() => searchRef.current?.focus(), 0);
    }

    const onDown = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (triggerRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onBlur = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, showSearch]);

  const selectOption = (opt: DropdownOption) => {
    setOpen(false);
    setQuery('');
    if (opt.value !== value) {
      onChange(opt.value);
    }
  };

  const handleMenuKeyDown = (e: KeyboardEvent) => {
    if (!filtered.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[highlightIdx];
      if (target) selectOption(target);
    }
  };

  // Render items with optional group headers
  let lastGroup: string | undefined;

  return (
    <div class={`wg-dd-wrap${className ? ` ${className}` : ''}`}>
      <button
        ref={triggerRef}
        type="button"
        class={`wg-dd-trigger${active ? ' active' : ''}${open ? ' open' : ''}`}
        title={title}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => {
            if (!v) setQuery('');
            return !v;
          });
        }}
      >
        {triggerIcon && <i class={`codicon ${triggerIcon} wg-dd-trigger-icon`} />}
        {prefix && <span class="wg-dd-prefix">{prefix}</span>}
        <span class="wg-dd-value">{selectedOption?.label ?? placeholder}</span>
        <i class={`codicon ${open ? 'codicon-chevron-up' : 'codicon-chevron-down'} wg-dd-caret`} />
      </button>

      {open && (
        <div
          ref={menuRef}
          class="wg-dd-menu"
          role="listbox"
          style={{
            left: `${pos.left}px`,
            top: `${pos.top}px`,
            width: `${pos.width}px`,
            maxHeight: `${pos.maxHeight}px`,
          }}
          onKeyDown={handleMenuKeyDown}
        >
          {showSearch && (
            <div class="wg-dd-search-wrap">
              <i class="codicon codicon-search" />
              <input
                ref={searchRef}
                type="text"
                class="wg-dd-search"
                placeholder={searchPlaceholder}
                value={query}
                onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
              />
              {query && (
                <button
                  type="button"
                  class="wg-input-clear"
                  onClick={() => {
                    setQuery('');
                    searchRef.current?.focus();
                  }}
                >
                  <i class="codicon codicon-close" />
                </button>
              )}
            </div>
          )}

          <div class="wg-dd-list">
            {filtered.length === 0 ? (
              <div class="wg-dd-empty">{tr('无匹配项')}</div>
            ) : (
              filtered.map((opt, idx) => {
                const showGroup = opt.group && opt.group !== lastGroup;
                lastGroup = opt.group;
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightIdx;

                return (
                  <div key={`${opt.group ?? ''}:${opt.value}`}>
                    {showGroup && <div class="wg-dd-group">{opt.group}</div>}
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      class={`wg-dd-option${isSelected ? ' selected' : ''}${
                        isHighlighted ? ' highlighted' : ''
                      }`}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onClick={() => selectOption(opt)}
                    >
                      <span class="wg-dd-opt-check">
                        {isSelected && <i class="codicon codicon-check" />}
                      </span>
                      {opt.icon && <i class={`codicon ${opt.icon} wg-dd-opt-icon`} />}
                      <span class="wg-dd-opt-label">{opt.label}</span>
                      {opt.description && <span class="wg-dd-opt-desc">{opt.description}</span>}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
