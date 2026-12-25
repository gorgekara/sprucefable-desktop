import React, { useMemo, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Palette,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  Upload,
} from "lucide-react";
import {
  ACCENT_SWATCHES,
  DEFAULT_THEME_CONFIG,
  THEME_PRESETS,
  contrastRatio,
  exportThemeJson,
  normalizeHex,
  parseImportedThemeJson,
  resolveThemePalette,
  type BldyThemeConfig,
  type ThemeCustomOverrides,
  type ThemePreset,
  type ThemeRadiusStyle,
} from "../lib/themes";
import { safeCopyText } from "../lib/markdown";
import { ToggleSwitch } from "./ToggleSwitch";

interface ThemeSettingsTabProps {
  themeConfig: BldyThemeConfig;
  onChangeTheme: (next: BldyThemeConfig) => void;
  onReplayIntro?: () => void;
  onNotice?: (msg: string) => void;
  onError?: (msg: string) => void;
  onRequestConfirm?: (req: {
    title: string;
    body: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: () => Promise<void> | void;
  }) => void;
}

const RADIUS_OPTIONS: Array<{ value: ThemeRadiusStyle; label: string; hint: string }> = [
  { value: "compact", label: "Compact", hint: "Crisp tight corners" },
  { value: "default", label: "Default", hint: "Balanced desktop radii" },
  { value: "soft", label: "Soft", hint: "Roomier rounded cards" },
];

const CUSTOM_COLOR_FIELDS: Array<{
  key: keyof ThemeCustomOverrides;
  label: string;
  paletteKey: "bgSidebar" | "bgCanvas" | "bgSurface" | "ink" | "accent";
}> = [
  { key: "bgSidebar", label: "Sidebar", paletteKey: "bgSidebar" },
  { key: "bgCanvas", label: "Canvas", paletteKey: "bgCanvas" },
  { key: "bgSurface", label: "Cards & Surface", paletteKey: "bgSurface" },
  { key: "ink", label: "Primary Text", paletteKey: "ink" },
  { key: "accent", label: "Accent", paletteKey: "accent" },
];

const HexColorInput: React.FC<{
  value: string;
  label: string;
  onCommit: (hex: string) => void;
}> = ({ value, label, onCommit }) => {
  const [draft, setDraft] = useState(value);
  const skipNextBlurRef = React.useRef(false);
  React.useEffect(() => {
    setDraft(value);
  }, [value]);

  const commit = (raw: string) => {
    const normalized = normalizeHex(raw);
    if (normalized) {
      setDraft(normalized);
      if (normalized.toLowerCase() !== value.toLowerCase()) {
        onCommit(normalized);
      }
    } else {
      setDraft(value);
    }
  };

  return (
    <input
      type="text"
      aria-label={`${label} hex value`}
      value={draft}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        const trimmed = next.trim();
        if (/^#?[0-9a-fA-F]{6}$/.test(trimmed)) {
          const normalized = normalizeHex(trimmed);
          if (normalized && normalized.toLowerCase() !== value.toLowerCase()) {
            onCommit(normalized);
          }
        }
      }}
      onBlur={() => {
        if (skipNextBlurRef.current) {
          skipNextBlurRef.current = false;
          return;
        }
        commit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          skipNextBlurRef.current = true;
          commit(draft);
          (e.currentTarget as HTMLInputElement).blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          skipNextBlurRef.current = true;
          setDraft(value);
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      maxLength={12}
      spellCheck={false}
      className="w-[74px] px-1 py-0.5 -ml-1 rounded text-[10.5px] font-mono text-[var(--ink-secondary)] bg-transparent hover:bg-[var(--bg-canvas)]/70 focus:bg-[var(--bg-canvas)] focus:text-[var(--ink)] border border-transparent focus:border-[var(--border-strong)] outline-none"
    />
  );
};

export const ThemeSettingsTab: React.FC<ThemeSettingsTabProps> = ({
  themeConfig,
  onChangeTheme,
  onReplayIntro,
  onNotice,
  onError,
  onRequestConfirm,
}) => {
  const [showCustomPalette, setShowCustomPalette] = useState<boolean>(
    () => Object.keys(themeConfig.customOverrides ?? {}).length > 0
  );
  const [showImportBox, setShowImportBox] = useState(false);
  const [importDraft, setImportDraft] = useState("");
  const [copiedJson, setCopiedJson] = useState(false);

  const resolved = useMemo(() => resolveThemePalette(themeConfig), [themeConfig]);
  const darkPresets = useMemo(
    () => THEME_PRESETS.filter((p) => p.mode === "dark"),
    []
  );
  const lightPresets = useMemo(
    () => THEME_PRESETS.filter((p) => p.mode === "light"),
    []
  );

  const hasCustomOverrides = Object.keys(themeConfig.customOverrides ?? {}).length > 0;

  const selectPreset = (preset: ThemePreset) => {
    const apply = () => {
      onChangeTheme({
        ...themeConfig,
        presetId: preset.id,
        lastDarkPresetId:
          preset.mode === "dark" ? preset.id : themeConfig.lastDarkPresetId,
        lastLightPresetId:
          preset.mode === "light" ? preset.id : themeConfig.lastLightPresetId,
        customOverrides: {},
      });
    };
    if (hasCustomOverrides && onRequestConfirm) {
      onRequestConfirm({
        title: `Switch to "${preset.name}" and clear custom colors?`,
        body: "You have custom surface color overrides active. Switching presets replaces those overrides with the preset palette. Copy JSON first if you want to keep your custom colors.",
        confirmLabel: "Switch preset",
        onConfirm: apply,
      });
      return;
    }
    apply();
  };

  const setAccentOverride = (hex: string | null) => {
    const nextCustom = { ...(themeConfig.customOverrides ?? {}) };
    delete nextCustom.accent;
    onChangeTheme({
      ...themeConfig,
      accentOverride: hex,
      customOverrides: nextCustom,
    });
  };

  const setCustomColor = (key: keyof ThemeCustomOverrides, raw: string) => {
    const hex = normalizeHex(raw);
    if (!hex) return;
    onChangeTheme({
      ...themeConfig,
      accentOverride: key === "accent" ? null : themeConfig.accentOverride,
      customOverrides: {
        ...(themeConfig.customOverrides ?? {}),
        [key]: hex,
      },
    });
  };

  const clearCustomColor = (key: keyof ThemeCustomOverrides) => {
    const next = { ...(themeConfig.customOverrides ?? {}) };
    delete next[key];
    onChangeTheme({
      ...themeConfig,
      customOverrides: next,
    });
  };

  const handleCopyJson = async () => {
    const copied = await safeCopyText(exportThemeJson(themeConfig));
    if (copied) {
      setCopiedJson(true);
      onNotice?.("Theme JSON copied to clipboard.");
      setTimeout(() => setCopiedJson(false), 1800);
    } else {
      onError?.("Could not access clipboard. Select and copy manually.");
    }
  };

  const handleDownloadJson = () => {
    const json = exportThemeJson(themeConfig);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bldy-theme-${themeConfig.presetId}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    onNotice?.(`Exported bldy-theme-${themeConfig.presetId}.json.`);
  };

  const handleImportJson = () => {
    const trimmed = importDraft.trim();
    if (!trimmed) return;
    try {
      const next = parseImportedThemeJson(trimmed, themeConfig);
      onChangeTheme(next);
      setImportDraft("");
      setShowImportBox(false);
      if (Object.keys(next.customOverrides).length > 0) {
        setShowCustomPalette(true);
      }
      onNotice?.("Imported custom theme.");
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "Invalid theme JSON.");
    }
  };

  const renderPresetCard = (preset: ThemePreset) => {
    const active = themeConfig.presetId === preset.id && !hasCustomOverrides;
    const isBaseActive = themeConfig.presetId === preset.id;
    const p = preset.palette;
    const previewAccent = themeConfig.accentOverride ?? p.accent;

    return (
      <button
        key={preset.id}
        type="button"
        onClick={() => selectPreset(preset)}
        aria-pressed={isBaseActive}
        className={`group text-left rounded-xl p-2 border transition-all cursor-pointer ${
          isBaseActive
            ? "border-[var(--accent)] bg-[var(--accent-soft)]/50 ring-1 ring-[var(--accent)]/40"
            : "border-[var(--border)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)]"
        }`}
      >
        {/* Mini desktop app preview */}
        <div
          className="h-14 w-full rounded-lg overflow-hidden border flex"
          style={{
            backgroundColor: p.bgCanvas,
            borderColor: preset.mode === "dark" ? "rgba(255,255,255,0.09)" : "rgba(15,23,42,0.1)",
          }}
        >
          {/* Mini sidebar */}
          <div
            className="w-[30%] h-full p-1.5 flex flex-col justify-between border-r"
            style={{
              backgroundColor: p.bgSidebar,
              borderColor: preset.mode === "dark" ? "rgba(255,255,255,0.07)" : "rgba(15,23,42,0.08)",
            }}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-0.5">
                <span className="w-1 h-1 rounded-full bg-rose-400/80" />
                <span className="w-1 h-1 rounded-full bg-amber-400/80" />
                <span className="w-1 h-1 rounded-full bg-emerald-400/80" />
              </div>
              <div
                className="h-1.5 w-4/5 rounded-xs"
                style={{ backgroundColor: p.ink, opacity: 0.22 }}
              />
              <div
                className="h-1.5 w-3/5 rounded-xs"
                style={{ backgroundColor: p.ink, opacity: 0.13 }}
              />
            </div>
            <div
              className="h-1.5 w-3/4 rounded-xs"
              style={{ backgroundColor: previewAccent, opacity: 0.85 }}
            />
          </div>

          {/* Mini chat canvas */}
          <div className="flex-1 p-1.5 flex flex-col justify-between">
            <div className="space-y-1">
              <div
                className="h-2 w-1/2 rounded-xs"
                style={{ backgroundColor: p.ink, opacity: 0.26 }}
              />
              <div
                className="h-1.5 w-5/6 rounded-xs"
                style={{ backgroundColor: p.inkSecondary, opacity: 0.25 }}
              />
            </div>
            <div
              className="h-4 w-full rounded-sm px-1.5 flex items-center justify-between border"
              style={{
                backgroundColor: p.bgSurface,
                borderColor:
                  preset.mode === "dark" ? "rgba(255,255,255,0.09)" : "rgba(15,23,42,0.1)",
              }}
            >
              <span
                className="h-1 w-8 rounded-full"
                style={{ backgroundColor: p.inkMuted, opacity: 0.45 }}
              />
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: previewAccent }}
              />
            </div>
          </div>
        </div>

        {/* Label row */}
        <div className="mt-1.5 px-0.5 flex items-center justify-between gap-1">
          <div className="min-w-0">
            <div className="text-[11.5px] font-semibold text-[var(--ink)] truncate leading-tight">
              {preset.name}
            </div>
            <div className="text-[10px] text-[var(--ink-muted)] truncate leading-tight mt-0.5">
              {preset.tagline}
            </div>
          </div>
          {isBaseActive && (
            <span
              className="w-4 h-4 rounded-full flex items-center justify-center shrink-0"
              style={{
                backgroundColor: resolved.palette.accent,
                color: "var(--on-accent)",
              }}
              title={active ? "Active theme" : "Base preset (customized)"}
            >
              <Check className="w-2.5 h-2.5" />
            </span>
          )}
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {/* Dark presets */}
      <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[13px] font-semibold text-[var(--ink)]">Dark themes</div>
            <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
              Curated dark studio surfaces synced across tabs and SpruceFable.app.
            </div>
          </div>
          <span className="text-[10.5px] font-mono text-[var(--ink-muted)]">
            {darkPresets.length} presets
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {darkPresets.map(renderPresetCard)}
        </div>
      </div>

      {/* Light presets */}
      <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[13px] font-semibold text-[var(--ink)]">Light themes</div>
            <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
              High-contrast daylight surfaces for bright rooms.
            </div>
          </div>
          <span className="text-[10.5px] font-mono text-[var(--ink-muted)]">
            {lightPresets.length} presets
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {lightPresets.map(renderPresetCard)}
        </div>
      </div>

      {/* Accent color */}
      <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[13px] font-semibold text-[var(--ink)]">Accent color</div>
            <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
              Customize highlights, focus rings, active selections, and buttons.
            </div>
          </div>
          <span className="text-[11px] font-mono text-[var(--ink-muted)]">
            {resolved.palette.accent}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {ACCENT_SWATCHES.map((swatch) => {
            const selected =
              swatch.hex === null
                ? themeConfig.accentOverride === null && !themeConfig.customOverrides.accent
                : (themeConfig.accentOverride ?? themeConfig.customOverrides.accent)?.toLowerCase() ===
                  swatch.hex.toLowerCase();
            const dotColor = swatch.hex ?? resolved.preset.palette.accent;
            return (
              <button
                key={swatch.id}
                type="button"
                title={swatch.label}
                aria-label={`Accent ${swatch.label}`}
                aria-pressed={selected}
                onClick={() => setAccentOverride(swatch.hex)}
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[11.5px] cursor-pointer transition-colors ${
                  selected
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)] font-medium"
                    : "border-[var(--border)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:border-[var(--border-strong)]"
                }`}
              >
                <span
                  className="w-3 h-3 rounded-full shrink-0 border border-white/20"
                  style={{ backgroundColor: dotColor }}
                />
                <span>{swatch.id === "preset" ? "Default" : swatch.label}</span>
              </button>
            );
          })}

          {/* Custom hex color picker */}
          <label
            title="Pick any custom accent color"
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
          >
            <input
              type="color"
              aria-label="Custom accent color picker"
              value={resolved.palette.accent}
              onChange={(e) => setAccentOverride(e.target.value)}
              className="w-3.5 h-3.5 rounded border-0 bg-transparent p-0 cursor-pointer"
            />
            <span>Custom</span>
          </label>
        </div>
      </div>

      {/* Surface style & corner radii */}
      <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[13px] font-semibold text-[var(--ink)]">UI corner radius</div>
            <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
              Adjust rounding across panels, cards, inputs, and dialogs.
            </div>
          </div>
          <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)]">
            {RADIUS_OPTIONS.map((opt) => {
              const active = themeConfig.radiusStyle === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  title={opt.hint}
                  onClick={() =>
                    onChangeTheme({
                      ...themeConfig,
                      radiusStyle: opt.value,
                    })
                  }
                  className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                    active
                      ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="border-t border-[var(--border)] pt-3 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2">
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0 mt-0.5" />
            <div>
              <div className="text-[12.5px] font-medium text-[var(--ink)]">
                Subtle canvas accent glow
              </div>
              <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                Adds a soft ambient tint of your accent color across the top of the workspace.
              </div>
            </div>
          </div>
          <ToggleSwitch
            checked={themeConfig.ambientGlow}
            onChange={(val) =>
              onChangeTheme({
                ...themeConfig,
                ambientGlow: val,
              })
            }
            ariaLabel="Toggle subtle canvas ambient glow"
          />
        </div>
      </div>

      {/* Custom palette editor & import/export */}
      <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowCustomPalette((v) => !v)}
            className="inline-flex items-center gap-2 text-left cursor-pointer"
          >
            <Sliders className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
            <div>
              <div className="text-[13px] font-semibold text-[var(--ink)] flex items-center gap-1.5">
                <span>Custom palette & JSON</span>
                {hasCustomOverrides && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)]">
                    Modified
                  </span>
                )}
              </div>
              <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                Fine-tune individual surface hex colors or share theme presets as JSON.
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setShowCustomPalette((v) => !v)}
            className="h-7 px-2.5 rounded-lg text-[11.5px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
          >
            {showCustomPalette ? "Hide editor" : "Customize colors"}
          </button>
        </div>

        {showCustomPalette && (() => {
          const canvasContrast = contrastRatio(resolved.palette.ink, resolved.palette.bgCanvas);
          const surfaceContrast = contrastRatio(resolved.palette.ink, resolved.palette.bgSurface);
          const textContrast = Math.min(canvasContrast, surfaceContrast);
          const contrastLevel =
            textContrast >= 7 ? "AAA" : textContrast >= 4.5 ? "AA" : "Low contrast";
          const contrastTone =
            textContrast >= 4.5
              ? "bg-[var(--success-soft)] text-[var(--success)]"
              : "bg-[var(--danger-soft)] text-[var(--danger)]";
          const isNonDefault =
            hasCustomOverrides ||
            themeConfig.presetId !== DEFAULT_THEME_CONFIG.presetId ||
            themeConfig.accentOverride !== null ||
            themeConfig.radiusStyle !== DEFAULT_THEME_CONFIG.radiusStyle ||
            themeConfig.ambientGlow !== DEFAULT_THEME_CONFIG.ambientGlow;
          const doResetDefault = () => {
            onChangeTheme({ ...DEFAULT_THEME_CONFIG, customOverrides: {} });
            onNotice?.("Reset theme to Codex default.");
          };
          return (
          <div className="pt-2 border-t border-[var(--border)] space-y-3">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-[var(--ink-muted)]">
                Text readability (canvas & surface)
              </span>
              <span
                title={`Canvas: ${canvasContrast.toFixed(1)}:1 | Surface: ${surfaceContrast.toFixed(1)}:1 (4.5:1+ recommended for WCAG AA)`}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10.5px] font-medium ${contrastTone}`}
              >
                <span>{textContrast.toFixed(1)}:1</span>
                <span>{contrastLevel}</span>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {CUSTOM_COLOR_FIELDS.map((field) => {
                const currentHex = resolved.palette[field.paletteKey];
                const isOverridden = Boolean(themeConfig.customOverrides[field.key]);
                return (
                  <div
                    key={field.key}
                    className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="color"
                        aria-label={`${field.label} color`}
                        value={currentHex}
                        onChange={(e) => setCustomColor(field.key, e.target.value)}
                        className="w-6 h-6 rounded border border-[var(--border-strong)] bg-transparent p-0 cursor-pointer shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-medium text-[var(--ink)] truncate">
                          {field.label}
                        </div>
                        <HexColorInput
                          value={currentHex}
                          label={field.label}
                          onCommit={(hex) => setCustomColor(field.key, hex)}
                        />
                      </div>
                    </div>
                    {isOverridden && (
                      <button
                        type="button"
                        onClick={() => clearCustomColor(field.key)}
                        className="text-[10.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] px-1.5 py-0.5 rounded hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleCopyJson()}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[11.5px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink)] cursor-pointer transition-colors"
              >
                {copiedJson ? <Check className="w-3 h-3 text-[var(--success)]" /> : <Copy className="w-3 h-3" />}
                <span>{copiedJson ? "Copied JSON" : "Copy JSON"}</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadJson}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[11.5px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink)] cursor-pointer transition-colors"
              >
                <Download className="w-3 h-3" />
                <span>Export file</span>
              </button>

              <button
                type="button"
                onClick={() => setShowImportBox((v) => !v)}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[11.5px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink)] cursor-pointer transition-colors"
              >
                <Upload className="w-3 h-3" />
                <span>Import JSON</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (isNonDefault && onRequestConfirm) {
                    onRequestConfirm({
                      title: "Reset theme to Codex default?",
                      body: "This clears your custom colors, accent override, and preset selection back to the default Codex dark theme.",
                      confirmLabel: "Reset theme",
                      onConfirm: doResetDefault,
                    });
                    return;
                  }
                  doResetDefault();
                }}
                className="ml-auto inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[11.5px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset default</span>
              </button>
            </div>

            {showImportBox && (
              <div className="space-y-2 pt-1">
                <textarea
                  value={importDraft}
                  onChange={(e) => setImportDraft(e.target.value)}
                  rows={4}
                  placeholder='Paste SpruceFable theme JSON or a Codex codex-theme-v1:{...} string'
                  className="w-full px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[11.5px] font-mono text-[var(--ink)] placeholder:text-[var(--ink-muted)] resize-y"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowImportBox(false);
                      setImportDraft("");
                    }}
                    className="h-7 px-2.5 rounded-lg text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!importDraft.trim()}
                    onClick={handleImportJson}
                    className="inline-flex items-center gap-1.5 h-7 px-3 rounded-lg text-[11.5px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] cursor-pointer disabled:opacity-45 transition-colors"
                  >
                    <Palette className="w-3 h-3" />
                    <span>Apply theme</span>
                  </button>
                </div>
              </div>
            )}
          </div>
          );
        })()}
      </div>

      {onReplayIntro && (
        <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] flex items-center justify-between gap-3">
          <div>
            <div className="text-[13px] font-semibold text-[var(--ink)]">Launch animation</div>
            <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
              Plays automatically on first open, or replay the B logo reveal anytime.
            </div>
          </div>
          <button
            type="button"
            onClick={onReplayIntro}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink)] cursor-pointer transition-colors shrink-0"
          >
            <Play className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
            <span>Replay intro</span>
          </button>
        </div>
      )}
    </div>
  );
};
