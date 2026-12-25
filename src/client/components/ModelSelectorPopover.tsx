import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronUp, Cpu, Plus, Search, Star, X } from "lucide-react";
import type { ProviderStatus } from "@shared/types";
import type { CustomSelectOption } from "./CustomSelect";

const FAVORITES_STORAGE_KEY = "spruce.favoriteModels.v1";

export const AntigravityIcon: React.FC<{ className?: string }> = ({ className = "w-3.5 h-3.5" }) => {
  const gradId = useId();
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="3" y1="20" x2="21" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3b82f6" />
          <stop offset="52%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#f97316" />
        </linearGradient>
      </defs>
      <path
        d="M5.2 19.2C7.4 13.4 9.5 6.4 12 4.4c2.5 2 4.6 9 6.8 14.8.4 1-.6 1.7-1.4 1.1-2-1.5-3.6-3.7-5.4-3.7s-3.4 2.2-5.4 3.7c-.8.6-1.8-.1-1.4-1.1Z"
        stroke={`url(#${gradId})`}
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

export const CodexIcon: React.FC<{ className?: string }> = ({ className = "w-3.5 h-3.5" }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M12 3.2c2.1 0 3.9 1.2 4.7 3 .2 0 .4-.1.7-.1 2.7 0 4.8 2.2 4.8 4.8 0 1.4-.6 2.7-1.6 3.6.3.7.5 1.4.5 2.2 0 2.7-2.2 4.8-4.8 4.8-.9 0-1.7-.2-2.4-.7-.8.6-1.8 1-2.9 1-2.1 0-3.9-1.2-4.7-3-.2 0-.4.1-.7.1-2.7 0-4.8-2.2-4.8-4.8 0-1.4.6-2.7 1.6-3.6-.3-.7-.5-1.4-.5-2.2 0-2.7 2.2-4.8 4.8-4.8.9 0 1.7.2 2.4.7.8-.6 1.8-1 2.9-1Z"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M8.8 10.2 12 8.4l3.2 1.8v3.6L12 15.6l-3.2-1.8v-3.6Z"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
  </svg>
);

export function renderProviderIcon(providerId: string, className = "w-3.5 h-3.5"): React.ReactNode {
  if (providerId === "antigravity") return <AntigravityIcon className={className} />;
  if (providerId === "codex") return <CodexIcon className={className} />;
  return <Cpu className={className} />;
}

export function formatShortModelLabel(name: string): string {
  const trimmed = name.trim();
  const geminiMatch = /^gemini[\s-]+(.+)$/i.exec(trimmed);
  if (geminiMatch) return geminiMatch[1].trim();
  return trimmed;
}

function formatShortThoughtLabel(label: string): string {
  const trimmed = label.trim();
  if (/^extra[\s-]+high$/i.test(trimmed)) return "Extra";
  return trimmed;
}

interface ModelRowItem {
  key: string;
  providerId: string;
  providerName: string;
  modelValue: string;
  label: string;
  description?: string;
  offline: boolean;
}

interface ModelSelectorPopoverProps {
  providers: ProviderStatus[];
  currentProviderId: string;
  currentProviderName: string;
  activeModel: string | null;
  activeModelName: string;
  activeThought: string | null;
  activeThoughtLabel?: string;
  thoughtLevels: Array<{ value: string; name: string; description?: string }>;
  permissionMode: string;
  permissionOptions: CustomSelectOption[];
  openTriggerToken?: number;
  onSelectModel: (providerId: string, modelValue: string) => void;
  onSelectThoughtLevel: (level: string) => void;
  onSelectPermission: (mode: string) => void;
  onOpenProviderSettings: () => void;
  onCloseReturnFocus?: () => void;
}

function loadFavoriteKeys(): string[] {
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string");
  } catch {
    return [];
  }
}

function saveFavoriteKeys(keys: string[]): void {
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // ignore storage quota errors
  }
}

function isProviderAvailable(p: ProviderStatus): boolean {
  return p.installed && p.authenticated && p.acpConnected;
}

export const ModelSelectorPopover: React.FC<ModelSelectorPopoverProps> = ({
  providers,
  currentProviderId,
  currentProviderName,
  activeModel,
  activeModelName,
  activeThought,
  activeThoughtLabel,
  thoughtLevels,
  permissionMode,
  permissionOptions,
  openTriggerToken = 0,
  onSelectModel,
  onSelectThoughtLevel,
  onSelectPermission,
  onOpenProviderSettings,
  onCloseReturnFocus,
}) => {
  const [open, setOpen] = useState(false);
  const [permMenuOpen, setPermMenuOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<string>(currentProviderId || "favorites");
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState(0);
  const [favoriteKeys, setFavoriteKeys] = useState<string[]>(() => loadFavoriteKeys());
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties | null>(null);

  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const permMenuRef = useRef<HTMLDivElement | null>(null);
  const prevOpenTriggerRef = useRef(openTriggerToken);
  const openedProgrammaticallyRef = useRef(false);
  const listboxId = useId();

  const sources = useMemo(
    () => providers.filter((p) => p.models.length > 0),
    [providers]
  );

  const allModels = useMemo<ModelRowItem[]>(() => {
    const rows: ModelRowItem[] = [];
    for (const p of sources) {
      const offline = !isProviderAvailable(p);
      for (const m of p.models) {
        rows.push({
          key: `${p.providerId}::${m.value}`,
          providerId: p.providerId,
          providerName: p.providerName,
          modelValue: m.value,
          label: m.name,
          description: m.description,
          offline,
        });
      }
    }
    return rows;
  }, [sources]);

  // Default favorites if user hasn't customized yet: flagship Neon + top Codex Astra
  const effectiveFavoriteKeys = useMemo(() => {
    if (favoriteKeys.length > 0) return favoriteKeys;
    const defaults: string[] = [];
    const neon = allModels.find(
      (m) =>
        /^gemini[\s-]+neon$/i.test(m.label.trim()) ||
        (m.providerId === "antigravity" && /neon/i.test(m.modelValue) && !/orchestrator/i.test(m.label))
    );
    if (neon) defaults.push(neon.key);
    const astra = allModels.find(
      (m) => m.providerId === "codex" && (/astra/i.test(m.label) || /astra/i.test(m.modelValue))
    );
    if (astra) defaults.push(astra.key);
    if (defaults.length === 0 && allModels.length > 0) {
      defaults.push(allModels[0].key);
    }
    return defaults;
  }, [favoriteKeys, allModels]);

  const favoriteSet = useMemo(() => new Set(effectiveFavoriteKeys), [effectiveFavoriteKeys]);

  const toggleFavorite = useCallback(
    (key: string, e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      setFavoriteKeys((prev) => {
        const base = prev.length > 0 ? prev : effectiveFavoriteKeys;
        const next = base.includes(key) ? base.filter((k) => k !== key) : [...base, key];
        saveFavoriteKeys(next);
        return next;
      });
    },
    [effectiveFavoriteKeys]
  );

  const closePopover = useCallback(
    (returnFocus = true) => {
      setOpen(false);
      setPermMenuOpen(false);
      setQuery("");
      if (!returnFocus) return;
      if (openedProgrammaticallyRef.current && onCloseReturnFocus) {
        openedProgrammaticallyRef.current = false;
        onCloseReturnFocus();
        return;
      }
      openedProgrammaticallyRef.current = false;
      requestAnimationFrame(() => {
        if (onCloseReturnFocus) onCloseReturnFocus();
        else buttonRef.current?.focus();
      });
    },
    [onCloseReturnFocus]
  );

  useEffect(() => {
    if (openTriggerToken > 0 && openTriggerToken !== prevOpenTriggerRef.current) {
      prevOpenTriggerRef.current = openTriggerToken;
      openedProgrammaticallyRef.current = true;
      setActiveTab(
        sources.some((p) => p.providerId === currentProviderId)
          ? currentProviderId
          : sources[0]?.providerId ?? "favorites"
      );
      setOpen(true);
    }
  }, [openTriggerToken, currentProviderId, sources]);

  const currentCompositeKey = `${currentProviderId}::${activeModel ?? ""}`;

  const visibleModels = useMemo<ModelRowItem[]>(() => {
    const q = query.trim().toLowerCase();
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      return allModels.filter((m) => {
        const hay = `${m.label} ${m.providerName} ${m.modelValue} ${m.description ?? ""}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      });
    }
    if (activeTab === "favorites") {
      return allModels.filter((m) => favoriteSet.has(m.key));
    }
    return allModels.filter((m) => m.providerId === activeTab);
  }, [allModels, query, activeTab, favoriteSet]);

  // Keep highlighted index valid
  useEffect(() => {
    if (!open) return;
    const selectedIdx = visibleModels.findIndex((m) => m.key === currentCompositeKey);
    setHighlighted(selectedIdx >= 0 ? selectedIdx : 0);
  }, [open, activeTab, query, visibleModels, currentCompositeKey]);

  const updateMenuPosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const edgeMargin = 12;
    const gap = 8;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const targetWidth = Math.min(508, viewportW - edgeMargin * 2);
    const spaceAbove = rect.top - edgeMargin - gap;
    const spaceBelow = viewportH - rect.bottom - edgeMargin - gap;
    const openUp = spaceAbove >= 260 || spaceAbove >= spaceBelow;

    let left = rect.left;
    left = Math.max(edgeMargin, Math.min(left, viewportW - targetWidth - edgeMargin));

    setMenuStyle({
      position: "fixed",
      zIndex: 80,
      left,
      width: targetWidth,
      ...(openUp
        ? { bottom: Math.max(edgeMargin, viewportH - rect.top + gap) }
        : { top: Math.min(viewportH - edgeMargin - 240, rect.bottom + gap) }),
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setMenuStyle(null);
      return;
    }
    updateMenuPosition();
    const handleReposition = () => updateMenuPosition();
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, updateMenuPosition]);

  // Focus search input on open
  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [open]);

  // Outside click & Escape handling
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) {
        if (permMenuOpen && permMenuRef.current && !permMenuRef.current.contains(target)) {
          setPermMenuOpen(false);
        }
        return;
      }
      closePopover(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (permMenuOpen) {
          setPermMenuOpen(false);
          return;
        }
        closePopover(true);
        return;
      }
      // Cmd+1..8 quick pick while popover is open
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        const digit = Number(e.key);
        if (digit >= 1 && digit <= 8) {
          const item = visibleModels[digit - 1];
          if (item) {
            e.preventDefault();
            e.stopPropagation();
            onSelectModel(item.providerId, item.modelValue);
            closePopover(true);
          }
        }
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, permMenuOpen, visibleModels, onSelectModel, closePopover]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (visibleModels.length > 0) {
        setHighlighted((prev) => (prev + 1) % visibleModels.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (visibleModels.length > 0) {
        setHighlighted((prev) => (prev - 1 + visibleModels.length) % visibleModels.length);
      }
    } else if (e.key === "Enter") {
      const target = visibleModels[highlighted];
      if (target) {
        e.preventDefault();
        onSelectModel(target.providerId, target.modelValue);
        closePopover(true);
      }
    }
  };

  const activePermission =
    permissionOptions.find((o) => o.value === permissionMode) ?? permissionOptions[0];

  const shortTriggerModel = formatShortModelLabel(activeModelName);
  const shortTriggerThought = activeThoughtLabel ? formatShortThoughtLabel(activeThoughtLabel) : undefined;

  // Thought levels for the right pane: prefer active provider's levels (or viewed tab's provider levels)
  const displayedThoughtLevels = useMemo(() => {
    if (thoughtLevels.length > 0) return thoughtLevels;
    const tabProvider = sources.find((p) => p.providerId === activeTab);
    return tabProvider?.thoughtLevels ?? [];
  }, [thoughtLevels, sources, activeTab]);

  const handleToggleOpen = () => {
    if (open) {
      closePopover(false);
    } else {
      setActiveTab(
        sources.some((p) => p.providerId === currentProviderId)
          ? currentProviderId
          : sources[0]?.providerId ?? "favorites"
      );
      setPermMenuOpen(false);
      setOpen(true);
    }
  };

  return (
    <div className="relative inline-flex shrink-0">
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Model and reasoning effort for ${currentProviderName}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={handleToggleOpen}
        className={`inline-flex items-center gap-1.5 h-6 px-2 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
          open
            ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
            : "bg-[var(--bg-subtle)] text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
        }`}
      >
        <span className="shrink-0 flex items-center">
          {renderProviderIcon(currentProviderId, "w-3.5 h-3.5")}
        </span>
        <span className="truncate max-w-[160px]">{shortTriggerModel}</span>
        {shortTriggerThought && (
          <span className="text-[var(--ink-muted)] font-normal shrink-0">
            {shortTriggerThought}
          </span>
        )}
      </button>

      {open &&
        menuStyle &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="dialog"
            aria-label="Model, thinking level, and permissions"
            style={menuStyle}
            className="studio-popover rounded-xl overflow-hidden flex flex-col select-none"
          >
            {/* 3-pane body: Provider Rail | Model List | Thinking Level */}
            <div className="flex min-h-[252px] max-h-[336px]">
              {/* Left provider rail */}
              <div
                role="tablist"
                aria-label="Model providers"
                className="w-11 shrink-0 border-r border-[var(--border)] flex flex-col items-center justify-between py-2 bg-[var(--bg-subtle)]/35"
              >
                <div className="flex flex-col items-center gap-1 w-full">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "favorites" && !query.trim()}
                    aria-label="Favorite models"
                    title="Favorites"
                    onClick={() => {
                      setQuery("");
                      setActiveTab("favorites");
                    }}
                    className={`relative w-full h-9 flex items-center justify-center cursor-pointer transition-colors ${
                      activeTab === "favorites" && !query.trim()
                        ? "text-[var(--ink)]"
                        : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <Star
                      className={`w-4 h-4 ${
                        activeTab === "favorites" && !query.trim() ? "fill-current" : ""
                      }`}
                    />
                    {activeTab === "favorites" && !query.trim() && (
                      <span
                        aria-hidden="true"
                        className="absolute right-0 top-2 bottom-2 w-[2px] rounded-full bg-[var(--accent)]"
                      />
                    )}
                  </button>

                  <div className="w-5 border-t border-[var(--border)] my-0.5" />

                  {sources.map((prov) => {
                    const isTabActive = activeTab === prov.providerId && !query.trim();
                    const offline = !isProviderAvailable(prov);
                    return (
                      <button
                        key={prov.providerId}
                        type="button"
                        role="tab"
                        aria-selected={isTabActive}
                        aria-label={prov.providerName}
                        title={offline ? `${prov.providerName} (Offline)` : prov.providerName}
                        onClick={() => {
                          setQuery("");
                          setActiveTab(prov.providerId);
                        }}
                        className={`relative w-full h-9 flex items-center justify-center cursor-pointer transition-colors ${
                          isTabActive
                            ? "text-[var(--ink)]"
                            : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                        } ${offline ? "opacity-55" : ""}`}
                      >
                        {renderProviderIcon(prov.providerId, "w-[17px] h-[17px]")}
                        {isTabActive && (
                          <span
                            aria-hidden="true"
                            className="absolute right-0 top-2 bottom-2 w-[2px] rounded-full bg-[var(--accent)]"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  aria-label="Manage providers and models"
                  title="Manage providers & models"
                  onClick={() => {
                    closePopover(false);
                    onOpenProviderSettings();
                  }}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>

              {/* Middle models pane */}
              <div className="flex-1 min-w-0 flex flex-col border-r border-[var(--border)]">
                <div className="px-3 pt-2.5 pb-1.5">
                  <div className="flex items-center gap-2 pb-1.5 border-b border-[var(--border)] focus-within:border-[var(--accent)] transition-colors">
                    <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={handleSearchKeyDown}
                      placeholder="Search models..."
                      aria-label="Search models"
                      className="w-full bg-transparent text-[12.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                    />
                    {query && (
                      <button
                        type="button"
                        aria-label="Clear search"
                        onClick={() => {
                          setQuery("");
                          searchInputRef.current?.focus();
                        }}
                        className="text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                <div
                  role="listbox"
                  aria-label="Models"
                  className="flex-1 overflow-y-auto px-1.5 pb-1.5 space-y-0.5"
                >
                  {visibleModels.length === 0 ? (
                    <div className="px-3 py-8 text-center text-[11.5px] text-[var(--ink-muted)]">
                      {query.trim()
                        ? "No matching models"
                        : activeTab === "favorites"
                          ? "Star any model to pin it here"
                          : "No models available"}
                    </div>
                  ) : (
                    visibleModels.map((item, idx) => {
                      const isSelected = item.key === currentCompositeKey;
                      const isHighlighted = idx === highlighted;
                      const isFav = favoriteSet.has(item.key);
                      return (
                        <div
                          key={item.key}
                          role="option"
                          aria-selected={isSelected}
                          onMouseEnter={() => setHighlighted(idx)}
                          onClick={() => {
                            onSelectModel(item.providerId, item.modelValue);
                            closePopover(true);
                          }}
                          className={`group flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-colors ${
                            isHighlighted
                              ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                              : isSelected
                                ? "bg-[var(--bg-subtle)] text-[var(--ink)]"
                                : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle-hover)] hover:text-[var(--ink)]"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="shrink-0 flex items-center">
                              {renderProviderIcon(item.providerId, "w-3.5 h-3.5")}
                            </span>
                            <span className="truncate text-[12.5px] font-medium">
                              {item.label}
                            </span>
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" />
                            )}
                            {item.offline && (
                              <span className="text-[10px] text-[var(--ink-muted)] shrink-0">
                                Offline
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label={isFav ? `Remove ${item.label} from favorites` : `Add ${item.label} to favorites`}
                              title={isFav ? "Unstar" : "Star"}
                              onClick={(e) => toggleFavorite(item.key, e)}
                              className={`p-0.5 rounded transition-opacity cursor-pointer ${
                                isFav
                                  ? "text-[var(--warning)] opacity-70 group-hover:opacity-100"
                                  : "text-[var(--ink-muted)] opacity-0 group-hover:opacity-70 hover:!opacity-100"
                              }`}
                            >
                              <Star className={`w-3 h-3 ${isFav ? "fill-current" : ""}`} />
                            </button>
                            {idx < 8 && (
                              <kbd className="text-[10px] font-sans font-medium text-[var(--ink-muted)] bg-[var(--bg-subtle)] border border-[var(--border)] rounded px-1.5 py-0.5 leading-none tabular-nums">
                                ⌘{idx + 1}
                              </kbd>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Thinking Level pane */}
              <div className="w-[156px] shrink-0 flex flex-col">
                <div className="px-3.5 pt-3 pb-2 flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-medium text-[var(--ink-muted)]">
                    Thinking Level
                  </span>
                  <span className="text-[11px] text-[var(--ink-faint)] truncate max-w-[54px]">
                    {shortTriggerModel}
                  </span>
                </div>

                <div
                  role="listbox"
                  aria-label="Thinking level"
                  className="flex-1 overflow-y-auto px-1.5 pb-2 space-y-0.5"
                >
                  {displayedThoughtLevels.length === 0 ? (
                    <div className="px-2 py-4 text-[11px] text-[var(--ink-muted)]">
                      Default
                    </div>
                  ) : (
                    displayedThoughtLevels.map((lvl) => {
                      const isActive = activeThought === lvl.value;
                      return (
                        <button
                          key={lvl.value}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          title={lvl.description}
                          onClick={() => onSelectThoughtLevel(lvl.value)}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 text-[12.5px] cursor-pointer transition-colors ${
                            isActive
                              ? "text-[var(--ink)] font-medium bg-[var(--bg-subtle)]"
                              : "text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                          }`}
                        >
                          <span className="truncate">{formatShortThoughtLabel(lvl.name)}</span>
                          {isActive && <Check className="w-3.5 h-3.5 text-[var(--ink)] shrink-0" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Bottom footer bar with inline permission selector */}
            <div className="border-t border-[var(--border)] px-3 py-1.5 flex items-center justify-end bg-[var(--bg-elevated)]">
              <div ref={permMenuRef} className="relative">
                <button
                  type="button"
                  aria-label="Permissions for this thread"
                  aria-haspopup="listbox"
                  aria-expanded={permMenuOpen}
                  onClick={() => setPermMenuOpen((v) => !v)}
                  className={`inline-flex items-center gap-1.5 h-6 px-2 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                    permMenuOpen
                      ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                  }`}
                >
                  {activePermission?.icon && (
                    <span className="shrink-0 flex items-center">{activePermission.icon}</span>
                  )}
                  <span>{activePermission?.label ?? "Permissions"}</span>
                  <ChevronUp
                    className={`w-3 h-3 text-[var(--ink-muted)] transition-transform ${
                      permMenuOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {permMenuOpen && (
                  <div
                    role="listbox"
                    aria-label="Permissions for this thread"
                    className="studio-popover absolute bottom-full right-0 mb-1.5 w-[240px] rounded-xl p-1 z-30"
                  >
                    {permissionOptions.map((opt) => {
                      const selected = opt.value === permissionMode;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onClick={() => {
                            setPermMenuOpen(false);
                            onSelectPermission(opt.value);
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-start justify-between gap-2 cursor-pointer transition-colors ${
                            selected
                              ? "bg-[var(--bg-subtle)] text-[var(--ink)]"
                              : "text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle-hover)] hover:text-[var(--ink)]"
                          }`}
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            {opt.icon && (
                              <span className="shrink-0 mt-0.5 flex items-center">{opt.icon}</span>
                            )}
                            <div className="min-w-0">
                              <div className="text-[12px] font-medium leading-snug text-[var(--ink)]">
                                {opt.label}
                              </div>
                              {opt.description && (
                                <div className="text-[10.5px] text-[var(--ink-muted)] leading-snug">
                                  {opt.description}
                                </div>
                              )}
                            </div>
                          </div>
                          {selected && (
                            <Check className="w-3.5 h-3.5 text-[var(--ink)] mt-0.5 shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
