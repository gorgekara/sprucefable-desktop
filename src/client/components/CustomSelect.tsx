import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, X } from "lucide-react";

export interface CustomSelectOption {
  value: string;
  label: string;
  shortLabel?: string;
  description?: string;
  searchText?: string;
  icon?: React.ReactNode;
  dotColor?: string;
  badge?: string;
  dividerAfter?: boolean;
}

interface CustomSelectProps {
  value: string;
  options: CustomSelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  prefix?: string;
  triggerMeta?: string;
  icon?: React.ReactNode;
  placement?: "up" | "down";
  align?: "left" | "right";
  variant?: "ghost" | "field";
  compact?: boolean;
  minMenuWidth?: number;
  disabled?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptySearchLabel?: string;
  openTriggerToken?: number;
  onCloseReturnFocus?: () => void;
  footer?: React.ReactNode;
  className?: string;
}

export const CustomSelect: React.FC<CustomSelectProps> = ({
  value,
  options,
  onChange,
  ariaLabel,
  prefix,
  triggerMeta,
  icon,
  placement = "down",
  align = "left",
  variant = "ghost",
  compact = false,
  minMenuWidth = 216,
  disabled = false,
  searchable = false,
  searchPlaceholder = "Search...",
  emptySearchLabel = "No matches found",
  openTriggerToken = 0,
  onCloseReturnFocus,
  footer,
  className = "",
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState(0);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const keyboardNavRef = useRef(false);
  const typeAheadRef = useRef<{ buffer: string; lastTime: number }>({ buffer: "", lastTime: 0 });
  const listboxId = useId();

  const prevOpenTriggerRef = useRef(openTriggerToken);
  const openedProgrammaticallyRef = useRef(false);
  const restoreFocusAfterClose = useCallback(() => {
    if (openedProgrammaticallyRef.current && onCloseReturnFocus) {
      openedProgrammaticallyRef.current = false;
      onCloseReturnFocus();
      return;
    }
    openedProgrammaticallyRef.current = false;
    buttonRef.current?.focus();
  }, [onCloseReturnFocus]);

  useEffect(() => {
    if (openTriggerToken > 0 && openTriggerToken !== prevOpenTriggerRef.current) {
      prevOpenTriggerRef.current = openTriggerToken;
      if (!disabled) {
        openedProgrammaticallyRef.current = true;
        setOpen(true);
      }
    }
  }, [openTriggerToken, disabled]);

  const selected = options.find((o) => o.value === value) ?? options[0];

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!searchable || !q) return options;
    const tokens = q.split(/\s+/).filter(Boolean);
    return options.filter((o) => {
      const haystack = `${o.label} ${o.shortLabel ?? ""} ${o.description ?? ""} ${o.searchText ?? ""} ${o.badge ?? ""} ${o.value}`.toLowerCase();
      return tokens.every((t) => haystack.includes(t));
    });
  }, [options, query, searchable]);

  const updateMenuPosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const edgeMargin = 12;
    const gap = 6;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const spaceBelow = viewportH - rect.bottom - edgeMargin - gap;
    const spaceAbove = rect.top - edgeMargin - gap;

    const resolvedPlacement =
      placement === "up"
        ? spaceAbove >= 160 || spaceAbove >= spaceBelow
          ? "up"
          : "down"
        : spaceBelow >= 180 || spaceBelow >= spaceAbove
          ? "down"
          : "up";

    const availableHeight = resolvedPlacement === "up" ? spaceAbove : spaceBelow;
    const baseCap = compact
      ? searchable
        ? footer
          ? 340
          : 300
        : footer
          ? 310
          : 270
      : searchable
        ? footer
          ? 430
          : 380
        : footer
          ? 390
          : 340;
    const maxHeight = Math.max(160, Math.min(baseCap, Math.floor(availableHeight)));
    const targetWidth =
      variant === "field" ? Math.max(rect.width, 180) : Math.max(rect.width, minMenuWidth);
    const clampedWidth = Math.min(targetWidth, viewportW - edgeMargin * 2);

    let left = align === "right" ? rect.right - clampedWidth : rect.left;
    left = Math.max(edgeMargin, Math.min(left, viewportW - clampedWidth - edgeMargin));

    setMenuStyle({
      position: "fixed",
      zIndex: 80,
      left,
      minWidth: clampedWidth,
      maxWidth: Math.min(440, viewportW - edgeMargin * 2),
      maxHeight,
      ...(resolvedPlacement === "up"
        ? { bottom: Math.max(edgeMargin, viewportH - rect.top + gap) }
        : { top: Math.max(edgeMargin, rect.bottom + gap) }),
    });
  }, [align, footer, minMenuWidth, placement, searchable, variant]);

  useLayoutEffect(() => {
    if (!open) {
      setMenuStyle(null);
      return;
    }
    updateMenuPosition();
  }, [open, updateMenuPosition, filteredOptions.length]);

  useEffect(() => {
    if (!open) return;
    const handleReposition = (e: Event) => {
      if (e.type === "scroll" && menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      updateMenuPosition();
    };
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, updateMenuPosition]);

  useEffect(() => {
    if (!open) {
      openedProgrammaticallyRef.current = false;
      setQuery("");
      keyboardNavRef.current = false;
      return;
    }
    if (searchable) {
      setHighlighted(0);
      requestAnimationFrame(() => {
        if (listRef.current) listRef.current.scrollTop = 0;
        searchInputRef.current?.focus();
      });
    } else {
      const idx = Math.max(
        0,
        options.findIndex((o) => o.value === value)
      );
      setHighlighted(idx);
      keyboardNavRef.current = true;
    }
    // Intentionally only reset state when opening/closing the dropdown
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || !searchable) return;
    setHighlighted(0);
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [query, open, searchable]);

  useEffect(() => {
    if (!open || !keyboardNavRef.current || !menuStyle) return;
    const el = optionRefs.current[highlighted];
    if (!el) return;
    el.scrollIntoView({ block: "nearest" });
    keyboardNavRef.current = false;
  }, [open, highlighted, menuStyle]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const targetEl = e.target as HTMLElement | null;
      const isClearBtn = Boolean(targetEl?.closest?.('[data-clear-search="1"]'));
      const inFooter = Boolean(targetEl?.closest?.('[data-select-footer="1"]'));
      const inSearch =
        searchable &&
        document.activeElement !== null &&
        document.activeElement === searchInputRef.current;

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (inSearch && query.trim()) {
          setQuery("");
        } else {
          setOpen(false);
          restoreFocusAfterClose();
        }
      } else if (e.key === "Tab") {
        if (searchable && query) {
          if (inSearch && !e.shiftKey) {
            const clearEl = menuRef.current?.querySelector('[data-clear-search="1"]') as HTMLElement | null;
            if (clearEl) {
              e.preventDefault();
              clearEl.focus();
              return;
            }
          } else if (isClearBtn && e.shiftKey) {
            e.preventDefault();
            searchInputRef.current?.focus();
            return;
          }
        }
        setOpen(false);
        buttonRef.current?.focus();
      } else if (e.key === "Home" && !inSearch && !inFooter) {
        e.preventDefault();
        keyboardNavRef.current = true;
        setHighlighted(0);
      } else if (e.key === "End" && !inSearch && !inFooter) {
        e.preventDefault();
        keyboardNavRef.current = true;
        setHighlighted(Math.max(0, filteredOptions.length - 1));
      } else if (e.key === "ArrowDown" && !inFooter) {
        e.preventDefault();
        keyboardNavRef.current = true;
        setHighlighted((i) => (i + 1) % Math.max(1, filteredOptions.length));
      } else if (e.key === "ArrowUp" && !inFooter) {
        e.preventDefault();
        keyboardNavRef.current = true;
        setHighlighted(
          (i) => (i - 1 + Math.max(1, filteredOptions.length)) % Math.max(1, filteredOptions.length)
        );
      } else if ((e.key === "Enter" || (!inSearch && e.key === " ")) && !isClearBtn && !inFooter) {
        e.preventDefault();
        const opt = filteredOptions[highlighted];
        if (opt) {
          onChange(opt.value);
          setOpen(false);
          restoreFocusAfterClose();
        }
      } else if (
        !searchable &&
        !isClearBtn &&
        !inFooter &&
        e.key.length === 1 &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        filteredOptions.length > 0
      ) {
        const now = Date.now();
        const prev = typeAheadRef.current;
        const nextBuffer = now - prev.lastTime < 650 ? prev.buffer + e.key.toLowerCase() : e.key.toLowerCase();
        typeAheadRef.current = { buffer: nextBuffer, lastTime: now };
        const startIdx = nextBuffer.length === 1 ? (highlighted + 1) % filteredOptions.length : highlighted;
        let matchIdx = -1;
        for (let offset = 0; offset < filteredOptions.length; offset++) {
          const candidateIdx = (startIdx + offset) % filteredOptions.length;
          const label = (filteredOptions[candidateIdx].shortLabel ?? filteredOptions[candidateIdx].label).toLowerCase();
          if (label.startsWith(nextBuffer)) {
            matchIdx = candidateIdx;
            break;
          }
        }
        if (matchIdx >= 0) {
          e.preventDefault();
          keyboardNavRef.current = true;
          setHighlighted(matchIdx);
        }
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open, highlighted, filteredOptions, onChange, searchable, query, restoreFocusAfterClose]);

  const triggerClasses =
    variant === "field"
      ? "w-full justify-between px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-strong)] hover:border-[var(--ink-muted)] text-[13px] text-[var(--ink)]"
      : `${compact ? "h-6 px-1.5 rounded text-[11.5px]" : "h-8 px-2.5 rounded-md text-[13px]"} font-medium transition-colors whitespace-nowrap ${
          open
            ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
            : "bg-transparent hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink)]"
        }`;

  const activeOptionId =
    open && filteredOptions[highlighted] ? `${listboxId}-opt-${highlighted}` : undefined;
  const triggerAccessibleName = `${ariaLabel}: ${selected?.label ?? value}${triggerMeta ? ` (${triggerMeta})` : ""}`;

  return (
    <div ref={rootRef} className={`relative inline-flex ${variant === "field" ? "w-full" : ""} ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        role={!searchable ? "combobox" : undefined}
        disabled={disabled}
        aria-label={triggerAccessibleName}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={!searchable ? activeOptionId : undefined}
        onClick={() => !disabled && setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (!open && !disabled && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={`inline-flex items-center ${compact ? "gap-1" : "gap-1.5"} cursor-pointer disabled:opacity-45 select-none ${triggerClasses}`}
      >
        {selected?.dotColor ? (
          <span
            className={`${compact ? "w-1.5 h-1.5" : "w-2 h-2"} rounded-full shrink-0`}
            style={{ backgroundColor: selected.dotColor }}
          />
        ) : (
          (selected?.icon ?? icon) && (
            <span
              className={`text-[var(--ink-muted)] shrink-0 flex items-center ${
                compact ? "[&_svg]:w-3 [&_svg]:h-3" : ""
              }`}
            >
              {selected?.icon ?? icon}
            </span>
          )
        )}
        {prefix && <span className="text-[var(--ink-muted)] font-normal">{prefix}</span>}
        <span
          className={`truncate ${
            variant === "field" ? "flex-1 text-start" : compact ? "max-w-[144px]" : "max-w-[164px]"
          }`}
        >
          {selected?.shortLabel ?? selected?.label ?? value}
        </span>
        {triggerMeta && (
          <span
            className={`${compact ? "text-[10.5px]" : "text-[12px]"} font-normal text-[var(--ink-muted)] shrink-0`}
          >
            · {triggerMeta}
          </span>
        )}
        <ChevronDown
          className={`${compact ? "w-2.5 h-2.5" : "w-3 h-3"} text-[var(--ink-muted)] shrink-0 transition-transform duration-150 ${
            open ? "rotate-180 text-[var(--ink)]" : ""
          }`}
        />
      </button>

      {open &&
        menuStyle &&
        createPortal(
          <div
            ref={menuRef}
            style={menuStyle}
            className="studio-popover rounded-lg flex flex-col overflow-hidden"
          >
            {searchable && (
              <div className={`${compact ? "p-1" : "p-1.5"} border-b border-[var(--border)] shrink-0`}>
                <div
                  className={`flex items-center gap-1.5 ${
                    compact ? "h-7 px-2" : "h-8 px-2"
                  } rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] focus-within:border-[var(--border-strong)]`}
                >
                  <Search
                    className={`${compact ? "w-3 h-3" : "w-3.5 h-3.5"} text-[var(--ink-muted)] shrink-0`}
                  />
                  <input
                    ref={searchInputRef}
                    type="text"
                    role="combobox"
                    aria-autocomplete="list"
                    aria-expanded={open}
                    aria-controls={listboxId}
                    aria-activedescendant={activeOptionId}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={searchPlaceholder}
                    aria-label={searchPlaceholder}
                    className={`flex-1 min-w-0 bg-transparent ${
                      compact ? "text-[11.5px]" : "text-[12.5px]"
                    } text-[var(--ink)] placeholder:text-[var(--ink-muted)]`}
                  />
                  {query && (
                    <button
                      type="button"
                      data-clear-search="1"
                      aria-label="Clear search"
                      onClick={() => {
                        setQuery("");
                        searchInputRef.current?.focus();
                      }}
                      className={`${
                        compact ? "w-5 h-5" : "w-6 h-6"
                      } inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer rounded`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div
              ref={listRef}
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel}
              className="p-1 overflow-y-auto flex-1 min-h-0"
            >
              {filteredOptions.length === 0 ? (
                <div role="status" className="px-3 py-4 text-center text-[12px] text-[var(--ink-muted)]">
                  {emptySearchLabel}
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isActive = idx === highlighted;
                  const showDivider =
                    Boolean(opt.dividerAfter) &&
                    !query.trim() &&
                    idx < filteredOptions.length - 1;
                  return (
                    <React.Fragment key={opt.value}>
                      <button
                        ref={(el) => {
                          optionRefs.current[idx] = el;
                        }}
                        id={`${listboxId}-opt-${idx}`}
                        type="button"
                        role="option"
                        tabIndex={-1}
                        aria-selected={isSelected}
                        data-active={isActive ? "true" : undefined}
                        onMouseEnter={() => setHighlighted(idx)}
                        onClick={() => {
                          onChange(opt.value);
                          setOpen(false);
                          restoreFocusAfterClose();
                        }}
                        className={`w-full ${
                          compact
                            ? `px-2 ${opt.description ? "py-1" : "py-1.5"} gap-1.5 ${
                                opt.description ? "items-start" : "items-center"
                              }`
                            : "px-2 py-1.5 gap-2 items-start"
                        } rounded-md text-start flex cursor-pointer transition-colors ${
                          isActive
                            ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                            : "text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                        }`}
                      >
                        {opt.dotColor ? (
                          <span
                            className={`w-2 h-2 rounded-full ${
                              compact && !opt.description ? "" : "mt-1.5"
                            } shrink-0`}
                            style={{ backgroundColor: opt.dotColor }}
                          />
                        ) : opt.icon ? (
                          <span
                            className={`${
                              compact
                                ? `${opt.description ? "mt-0.5" : ""} [&_svg]:w-3 [&_svg]:h-3`
                                : "mt-0.5"
                            } text-[var(--ink-muted)] shrink-0 flex items-center`}
                          >
                            {opt.icon}
                          </span>
                        ) : null}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`${
                                compact ? "text-[12px] leading-tight" : "text-[13px] leading-snug"
                              } truncate ${
                                isSelected ? "font-semibold text-[var(--ink)]" : "font-medium text-[var(--ink)]"
                              }`}
                            >
                              {opt.label}
                            </span>
                            {opt.badge && (
                              <span
                                className={`${
                                  compact ? "text-[9.5px] px-1 py-0" : "text-[10.5px] px-1.5 py-0.25"
                                } font-mono rounded bg-[var(--bg-subtle)] text-[var(--ink-muted)] shrink-0`}
                              >
                                {opt.badge}
                              </span>
                            )}
                          </div>
                          {opt.description && (
                            <div
                              className={`${
                                compact
                                  ? "text-[10.5px] leading-snug mt-0.5"
                                  : "text-[11.5px] leading-snug mt-0.5"
                              } text-[var(--ink-muted)]`}
                            >
                              {opt.description}
                            </div>
                          )}
                        </div>

                        <span
                          className={`w-3.5 h-3.5 ${
                            compact && !opt.description ? "" : "mt-0.5"
                          } shrink-0 flex items-center justify-center`}
                        >
                          {isSelected && <Check className="w-3 h-3 text-[var(--ink)]" />}
                        </span>
                      </button>
                      {showDivider && (
                        <div className="my-1 mx-1.5 border-t border-[var(--border)]" />
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </div>

            {footer && (
              <div
                data-select-footer="1"
                className={`${compact ? "px-2.5 py-2" : "p-2"} border-t border-[var(--border)] bg-[var(--bg-sidebar)] shrink-0`}
              >
                {footer}
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
};
