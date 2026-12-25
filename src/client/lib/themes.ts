export type ThemeBaseMode = "dark" | "light";
export type ThemeRadiusStyle = "compact" | "default" | "soft";

export interface ThemePalette {
  bgApp: string;
  bgSidebar: string;
  bgCanvas: string;
  bgSurface: string;
  bgSurfaceHover: string;
  bgElevated: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
  accent: string;
  codeBg: string;
}

export interface ThemePreset {
  id: string;
  name: string;
  tagline: string;
  mode: ThemeBaseMode;
  palette: ThemePalette;
}

export interface ThemeCustomOverrides {
  bgSidebar?: string;
  bgCanvas?: string;
  bgSurface?: string;
  ink?: string;
  accent?: string;
}

export interface BldyThemeConfig {
  presetId: string;
  lastDarkPresetId: string;
  lastLightPresetId: string;
  accentOverride: string | null;
  radiusStyle: ThemeRadiusStyle;
  ambientGlow: boolean;
  customOverrides: ThemeCustomOverrides;
}

export interface AccentSwatch {
  id: string;
  label: string;
  hex: string | null;
}

export const THEME_STORAGE_KEY = "bldy_theme_config_v1";
export const LEGACY_THEME_KEY = "bldy_theme_v2";

export const ACCENT_SWATCHES: AccentSwatch[] = [
  { id: "preset", label: "Theme default", hex: null },
  { id: "codex-blue", label: "Codex Blue", hex: "#0d74db" },
  { id: "indigo", label: "Indigo", hex: "#5558e6" },
  { id: "blue", label: "Cobalt", hex: "#3b82f6" },
  { id: "cyan", label: "Cyan", hex: "#06b6d4" },
  { id: "emerald", label: "Emerald", hex: "#10b981" },
  { id: "amber", label: "Amber", hex: "#f59e0b" },
  { id: "rose", label: "Rose", hex: "#f43f5e" },
  { id: "violet", label: "Violet", hex: "#7c3aed" },
  { id: "slate", label: "Graphite", hex: "#71717a" },
];

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "codex",
    name: "Codex",
    tagline: "Pure carbon neutral & blue",
    mode: "dark",
    palette: {
      bgApp: "#111111",
      bgSidebar: "#141414",
      bgCanvas: "#181818",
      bgSurface: "#212121",
      bgSurfaceHover: "#2a2a2a",
      bgElevated: "#242424",
      ink: "#f3f3f3",
      inkSecondary: "#b4b4b4",
      inkMuted: "#8e8e8e",
      accent: "#0d74db",
      codeBg: "#141414",
    },
  },
  {
    id: "obsidian",
    name: "Obsidian",
    tagline: "Charcoal slate & indigo",
    mode: "dark",
    palette: {
      bgApp: "#0a0b0d",
      bgSidebar: "#0d0e11",
      bgCanvas: "#111215",
      bgSurface: "#17181c",
      bgSurfaceHover: "#1e2026",
      bgElevated: "#1c1d22",
      ink: "#eceef2",
      inkSecondary: "#a8aeb9",
      inkMuted: "#8b92a1",
      accent: "#5558e6",
      codeBg: "#15161a",
    },
  },
  {
    id: "midnight",
    name: "Midnight",
    tagline: "Deep slate navy",
    mode: "dark",
    palette: {
      bgApp: "#060911",
      bgSidebar: "#0a0f1a",
      bgCanvas: "#0e1524",
      bgSurface: "#141e31",
      bgSurfaceHover: "#1b2840",
      bgElevated: "#182338",
      ink: "#ebf1fa",
      inkSecondary: "#a4b3cb",
      inkMuted: "#8b9eba",
      accent: "#3b82f6",
      codeBg: "#111a2b",
    },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    tagline: "Crisp storm indigo",
    mode: "dark",
    palette: {
      bgApp: "#131521",
      bgSidebar: "#161926",
      bgCanvas: "#1a1e2e",
      bgSurface: "#21263b",
      bgSurfaceHover: "#29304a",
      bgElevated: "#252b42",
      ink: "#e4e9ff",
      inkSecondary: "#a9b4d6",
      inkMuted: "#9aa5cb",
      accent: "#7aa2f7",
      codeBg: "#171b2a",
    },
  },
  {
    id: "mocha",
    name: "Mocha",
    tagline: "Warm mauve dark",
    mode: "dark",
    palette: {
      bgApp: "#11111b",
      bgSidebar: "#161623",
      bgCanvas: "#1c1c2b",
      bgSurface: "#242437",
      bgSurfaceHover: "#2d2d44",
      bgElevated: "#29293e",
      ink: "#e9ecfa",
      inkSecondary: "#b8bdd8",
      inkMuted: "#9da3c2",
      accent: "#89b4fa",
      codeBg: "#181826",
    },
  },
  {
    id: "rose-pine",
    name: "Rose Pine",
    tagline: "Muted plum & rose",
    mode: "dark",
    palette: {
      bgApp: "#13111d",
      bgSidebar: "#181624",
      bgCanvas: "#1e1b2d",
      bgSurface: "#26233a",
      bgSurfaceHover: "#302c48",
      bgElevated: "#2b2740",
      ink: "#f0edf9",
      inkSecondary: "#b9b4cf",
      inkMuted: "#a49ec0",
      accent: "#eb6f92",
      codeBg: "#1a1727",
    },
  },
  {
    id: "emerald-night",
    name: "Emerald Night",
    tagline: "Deep pine obsidian",
    mode: "dark",
    palette: {
      bgApp: "#070c0a",
      bgSidebar: "#0a110e",
      bgCanvas: "#0e1713",
      bgSurface: "#14201b",
      bgSurfaceHover: "#1b2b24",
      bgElevated: "#182620",
      ink: "#e9f3ee",
      inkSecondary: "#a2b8ae",
      inkMuted: "#86a296",
      accent: "#10b981",
      codeBg: "#111b17",
    },
  },
  {
    id: "espresso",
    name: "Espresso",
    tagline: "Warm roasted umber",
    mode: "dark",
    palette: {
      bgApp: "#0e0c0a",
      bgSidebar: "#13100d",
      bgCanvas: "#181411",
      bgSurface: "#211c17",
      bgSurfaceHover: "#2b241e",
      bgElevated: "#26201b",
      ink: "#f2ece4",
      inkSecondary: "#bdb2a5",
      inkMuted: "#a59889",
      accent: "#f59e0b",
      codeBg: "#1b1713",
    },
  },
  {
    id: "codex-light",
    name: "Codex Light",
    tagline: "Crisp neutral paper & blue",
    mode: "light",
    palette: {
      bgApp: "#f0f0f0",
      bgSidebar: "#f5f5f5",
      bgCanvas: "#ffffff",
      bgSurface: "#f7f7f7",
      bgSurfaceHover: "#efefef",
      bgElevated: "#ffffff",
      ink: "#171717",
      inkSecondary: "#525252",
      inkMuted: "#6e6e6e",
      accent: "#0169cc",
      codeBg: "#f5f5f5",
    },
  },
  {
    id: "studio-light",
    name: "Studio Light",
    tagline: "Crisp neutral daylight",
    mode: "light",
    palette: {
      bgApp: "#eceef1",
      bgSidebar: "#f3f4f6",
      bgCanvas: "#fafafa",
      bgSurface: "#ffffff",
      bgSurfaceHover: "#f3f4f7",
      bgElevated: "#ffffff",
      ink: "#111318",
      inkSecondary: "#3f4654",
      inkMuted: "#596170",
      accent: "#4f46e5",
      codeBg: "#f4f5f8",
    },
  },
  {
    id: "warm-paper",
    name: "Warm Paper",
    tagline: "Editorial ivory & clay",
    mode: "light",
    palette: {
      bgApp: "#eae5db",
      bgSidebar: "#f2ede4",
      bgCanvas: "#faf7f2",
      bgSurface: "#ffffff",
      bgSurfaceHover: "#f5f0e7",
      bgElevated: "#fffdf9",
      ink: "#1d1915",
      inkSecondary: "#4c443c",
      inkMuted: "#62584d",
      accent: "#b94e22",
      codeBg: "#f3eee5",
    },
  },
  {
    id: "snow-frost",
    name: "Snow Frost",
    tagline: "Cool Nordic ice slate",
    mode: "light",
    palette: {
      bgApp: "#e4e9f0",
      bgSidebar: "#ecf0f6",
      bgCanvas: "#f6f8fb",
      bgSurface: "#ffffff",
      bgSurfaceHover: "#edf2f8",
      bgElevated: "#ffffff",
      ink: "#131c28",
      inkSecondary: "#3c4b5e",
      inkMuted: "#4e5e73",
      accent: "#2563eb",
      codeBg: "#eef2f7",
    },
  },
  {
    id: "high-contrast-dark",
    name: "High Contrast Dark",
    tagline: "WCAG AAA crisp readability",
    mode: "dark",
    palette: {
      bgApp: "#000000",
      bgSidebar: "#06070a",
      bgCanvas: "#0a0b0e",
      bgSurface: "#12141a",
      bgSurfaceHover: "#1b1e28",
      bgElevated: "#161922",
      ink: "#ffffff",
      inkSecondary: "#e2e6f0",
      inkMuted: "#b9c0d4",
      accent: "#818cf8",
      codeBg: "#0e1016",
    },
  },
  {
    id: "high-contrast-light",
    name: "High Contrast Light",
    tagline: "WCAG AAA daylight ink",
    mode: "light",
    palette: {
      bgApp: "#e5e7eb",
      bgSidebar: "#f3f4f6",
      bgCanvas: "#ffffff",
      bgSurface: "#ffffff",
      bgSurfaceHover: "#eef0f4",
      bgElevated: "#ffffff",
      ink: "#000000",
      inkSecondary: "#1f2937",
      inkMuted: "#374151",
      accent: "#3730a3",
      codeBg: "#f3f4f6",
    },
  },
];

export const DEFAULT_THEME_CONFIG: BldyThemeConfig = {
  presetId: "codex",
  lastDarkPresetId: "codex",
  lastLightPresetId: "codex-light",
  accentOverride: null,
  radiusStyle: "default",
  ambientGlow: false,
  customOverrides: {},
};

export function normalizeHex(input: string | null | undefined): string | null {
  if (!input || typeof input !== "string") return null;
  const trimmed = input.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [r, g, b] = trimmed.split("");
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed}`.toLowerCase();
  }
  return null;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = normalizeHex(hex) ?? "#5558e6";
  const num = parseInt(clean.slice(1), 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${((1 << 24) + (clamp(r) << 16) + (clamp(g) << 8) + clamp(b)).toString(16).slice(1)}`;
}

function mixHex(hexA: string, hexB: string, weightB: number): string {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const w = Math.max(0, Math.min(1, weightB));
  return rgbToHex(r1 + (r2 - r1) * w, g1 + (g2 - g1) * w, b1 + (b2 - b1) * w);
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function isHexLight(hex: string): boolean {
  // WCAG relative luminance threshold (~0.1791 is the geometric midpoint where white and black text have equal 4.58:1 contrast)
  return relativeLuminance(hex) > 0.179;
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function pickOnAccentColor(accentHex: string): string {
  const whiteRatio = contrastRatio(accentHex, "#ffffff");
  const darkRatio = contrastRatio(accentHex, "#0f172a");
  // Prefer white only if it meets WCAG AA (>= 4.5) or beats dark ink
  if (whiteRatio >= 4.5) return "#ffffff";
  return darkRatio >= whiteRatio ? "#0f172a" : "#ffffff";
}

function ensureAccessibleAccentInk(
  accentHex: string,
  bgHex: string,
  isDark: boolean,
  altBgHex?: string
): string {
  // Use stricter light-mode target so accent ink passes WCAG AA over both surface AND tinted accent-soft pills
  const targetMin = isDark ? 5.2 : 5.4;
  const check = (c: string) =>
    contrastRatio(c, bgHex) >= targetMin && (!altBgHex || contrastRatio(c, altBgHex) >= 4.6);
  let candidate = isDark ? mixHex(accentHex, "#ffffff", 0.36) : mixHex(accentHex, "#000000", 0.22);
  if (check(candidate)) return candidate;
  const pullTarget = isDark ? "#ffffff" : "#000000";
  for (let step = 1; step <= 14; step++) {
    candidate = mixHex(accentHex, pullTarget, Math.min(0.95, (isDark ? 0.38 : 0.24) + step * 0.055));
    if (check(candidate)) return candidate;
  }
  return candidate;
}

export function getPresetById(id: string): ThemePreset {
  return THEME_PRESETS.find((p) => p.id === id) ?? THEME_PRESETS[0];
}

export function resolveThemePalette(config: BldyThemeConfig): {
  preset: ThemePreset;
  mode: ThemeBaseMode;
  palette: ThemePalette;
} {
  const preset = getPresetById(config.presetId);
  const custom = config.customOverrides ?? {};

  const bgCanvas = normalizeHex(custom.bgCanvas) ?? preset.palette.bgCanvas;
  const mode: ThemeBaseMode = custom.bgCanvas
    ? isHexLight(bgCanvas)
      ? "light"
      : "dark"
    : preset.mode;

  const bgSidebar =
    normalizeHex(custom.bgSidebar) ??
    (custom.bgCanvas
      ? mixHex(bgCanvas, mode === "dark" ? "#000000" : "#dbe0e8", mode === "dark" ? 0.22 : 0.35)
      : preset.palette.bgSidebar);

  const bgApp =
    custom.bgSidebar || custom.bgCanvas
      ? mixHex(bgSidebar, mode === "dark" ? "#000000" : "#cfd6e0", mode === "dark" ? 0.25 : 0.35)
      : preset.palette.bgApp;

  const bgSurface =
    normalizeHex(custom.bgSurface) ??
    (custom.bgCanvas
      ? mode === "dark"
        ? mixHex(bgCanvas, "#ffffff", 0.045)
        : "#ffffff"
      : preset.palette.bgSurface);

  const bgSurfaceHover =
    custom.bgSurface || custom.bgCanvas
      ? mixHex(bgSurface, mode === "dark" ? "#ffffff" : "#0f172a", mode === "dark" ? 0.06 : 0.045)
      : preset.palette.bgSurfaceHover;

  const bgElevated =
    custom.bgSurface || custom.bgCanvas
      ? mode === "dark"
        ? mixHex(bgSurface, "#ffffff", 0.03)
        : "#ffffff"
      : preset.palette.bgElevated;

  const ink =
    normalizeHex(custom.ink) ??
    (custom.bgCanvas && mode !== preset.mode
      ? mode === "dark"
        ? "#eceef2"
        : "#111318"
      : preset.palette.ink);

  const inkSecondary =
    custom.ink || (custom.bgCanvas && mode !== preset.mode)
      ? mixHex(ink, bgCanvas, mode === "dark" ? 0.28 : 0.26)
      : preset.palette.inkSecondary;

  let inkMuted =
    custom.ink || (custom.bgCanvas && mode !== preset.mode)
      ? mixHex(ink, bgCanvas, mode === "dark" ? 0.36 : 0.34)
      : preset.palette.inkMuted;
  // Guarantee WCAG AA (>= 4.5:1) for custom muted ink against canvas
  if (contrastRatio(inkMuted, bgCanvas) < 4.5) {
    for (let step = 1; step <= 8; step++) {
      const candidate = mixHex(inkMuted, ink, step * 0.12);
      if (contrastRatio(candidate, bgCanvas) >= 4.5) {
        inkMuted = candidate;
        break;
      }
    }
  }

  const accent =
    normalizeHex(custom.accent) ??
    normalizeHex(config.accentOverride) ??
    preset.palette.accent;

  const codeBg =
    custom.bgCanvas
      ? mixHex(bgCanvas, mode === "dark" ? "#ffffff" : "#0f172a", mode === "dark" ? 0.03 : 0.035)
      : preset.palette.codeBg;

  return {
    preset,
    mode,
    palette: {
      bgApp,
      bgSidebar,
      bgCanvas,
      bgSurface,
      bgSurfaceHover,
      bgElevated,
      ink,
      inkSecondary,
      inkMuted,
      accent,
      codeBg,
    },
  };
}

export function loadThemeConfig(): BldyThemeConfig {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BldyThemeConfig>;
      const preset = getPresetById(typeof parsed.presetId === "string" ? parsed.presetId : "codex");
      const lastDark = getPresetById(
        typeof parsed.lastDarkPresetId === "string" ? parsed.lastDarkPresetId : "codex"
      );
      const lastLight = getPresetById(
        typeof parsed.lastLightPresetId === "string" ? parsed.lastLightPresetId : "codex-light"
      );
      const radiusStyle: ThemeRadiusStyle =
        parsed.radiusStyle === "compact" || parsed.radiusStyle === "soft"
          ? parsed.radiusStyle
          : "default";
      const customRaw = parsed.customOverrides && typeof parsed.customOverrides === "object"
        ? parsed.customOverrides
        : {};
      const customOverrides: ThemeCustomOverrides = {};
      for (const key of ["bgSidebar", "bgCanvas", "bgSurface", "ink", "accent"] as const) {
        const val = normalizeHex(customRaw[key]);
        if (val) customOverrides[key] = val;
      }
      return {
        presetId: preset.id,
        lastDarkPresetId: lastDark.mode === "dark" ? lastDark.id : "codex",
        lastLightPresetId: lastLight.mode === "light" ? lastLight.id : "codex-light",
        accentOverride: normalizeHex(parsed.accentOverride),
        radiusStyle,
        ambientGlow: Boolean(parsed.ambientGlow),
        customOverrides,
      };
    }
    if (window.localStorage.getItem(LEGACY_THEME_KEY) === "light") {
      return {
        ...DEFAULT_THEME_CONFIG,
        presetId: "codex-light",
      };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_THEME_CONFIG, customOverrides: {} };
}

export function saveThemeConfig(config: BldyThemeConfig): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(config));
    const { mode, palette } = resolveThemePalette(config);
    window.localStorage.setItem(LEGACY_THEME_KEY, mode);
    window.localStorage.setItem(
      "bldy_theme_boot_v1",
      JSON.stringify({
        mode,
        bgApp: palette.bgApp,
        bgSidebar: palette.bgSidebar,
        bgCanvas: palette.bgCanvas,
        ink: palette.ink,
      })
    );
  } catch {
    // ignore storage errors
  }
}

export function applyThemeConfig(config: BldyThemeConfig): {
  mode: ThemeBaseMode;
  palette: ThemePalette;
} {
  const { mode, palette } = resolveThemePalette(config);
  const root = document.documentElement;
  const isDark = mode === "dark";

  root.classList.toggle("dark", isDark);
  root.classList.toggle("light", !isDark);
  root.dataset.themePreset = config.presetId;
  root.dataset.themeRadius = config.radiusStyle;
  // Keep imported white accents available for decoration, but off solid controls.
  root.toggleAttribute("data-pale-accent", isDark && relativeLuminance(palette.accent) > 0.75);
  root.style.colorScheme = mode;

  const onAccent = pickOnAccentColor(palette.accent);
  // Darken hover when foreground text is white; lighten hover when foreground text is dark so contrast stays >= 4.5:1
  const accentHover =
    onAccent === "#ffffff"
      ? mixHex(palette.accent, "#000000", isDark ? 0.14 : 0.16)
      : mixHex(palette.accent, "#ffffff", 0.14);
  const accentSoftFlat = mixHex(
    isDark ? palette.bgCanvas : palette.bgSurface,
    palette.accent,
    isDark ? 0.15 : 0.1
  );
  const accentInk = ensureAccessibleAccentInk(
    palette.accent,
    isDark ? palette.bgCanvas : palette.bgSurface,
    isDark,
    accentSoftFlat
  );
  const accentSoft = rgba(palette.accent, isDark ? 0.15 : 0.1);
  const accentRing = rgba(
    isDark ? mixHex(palette.accent, "#ffffff", 0.25) : palette.accent,
    0.72
  );

  const canvasGlow = config.ambientGlow
    ? `radial-gradient(960px 440px at 50% -10%, ${rgba(palette.accent, isDark ? 0.12 : 0.08)}, transparent 72%)`
    : "none";

  const isHighContrast = config.presetId === "high-contrast-dark" || config.presetId === "high-contrast-light";
  const vars: Record<string, string> = {
    "--bg-app": palette.bgApp,
    "--bg-sidebar": palette.bgSidebar,
    "--bg-canvas": palette.bgCanvas,
    "--bg-surface": palette.bgSurface,
    "--bg-surface-hover": palette.bgSurfaceHover,
    "--bg-elevated": palette.bgElevated,
    "--ink": palette.ink,
    "--ink-secondary": palette.inkSecondary,
    "--ink-muted": palette.inkMuted,
    "--accent": palette.accent,
    "--accent-hover": accentHover,
    "--accent-ink": accentInk,
    "--on-accent": onAccent,
    "--accent-soft": accentSoft,
    "--accent-ring": accentRing,
    "--code-bg": palette.codeBg,
    "--canvas-glow": canvasGlow,
    "--bg-subtle": isDark ? "rgba(255, 255, 255, 0.042)" : "rgba(15, 23, 42, 0.04)",
    "--bg-subtle-hover": isDark ? "rgba(255, 255, 255, 0.078)" : "rgba(15, 23, 42, 0.075)",
    "--border": isHighContrast
      ? isDark
        ? "rgba(255, 255, 255, 0.28)"
        : "rgba(15, 23, 42, 0.3)"
      : isDark
        ? "rgba(255, 255, 255, 0.075)"
        : "rgba(15, 23, 42, 0.085)",
    "--border-strong": isHighContrast
      ? isDark
        ? "rgba(255, 255, 255, 0.48)"
        : "rgba(15, 23, 42, 0.52)"
      : isDark
        ? "rgba(255, 255, 255, 0.13)"
        : "rgba(15, 23, 42, 0.14)",
    "--rim-highlight": isDark
      ? "inset 0 1px 0 rgba(255, 255, 255, 0.04)"
      : "inset 0 1px 0 rgba(255, 255, 255, 0.8)",
    "--toggle-off-bg": isDark ? "rgba(255, 255, 255, 0.16)" : "#cbd5e1",
    "--code-header": isDark ? "rgba(255, 255, 255, 0.028)" : "rgba(15, 23, 42, 0.035)",
    "--scrollbar-thumb": isHighContrast
      ? isDark
        ? "rgba(255, 255, 255, 0.42)"
        : "rgba(15, 23, 42, 0.44)"
      : isDark
        ? "rgba(160, 170, 188, 0.24)"
        : "rgba(15, 23, 42, 0.24)",
    "--scrollbar-thumb-hover": isHighContrast
      ? isDark
        ? "rgba(255, 255, 255, 0.65)"
        : "rgba(15, 23, 42, 0.68)"
      : isDark
        ? "rgba(160, 170, 188, 0.44)"
        : "rgba(15, 23, 42, 0.42)",
  };

  for (const [prop, value] of Object.entries(vars)) {
    root.style.setProperty(prop, value);
  }
  root.style.backgroundColor = palette.bgCanvas;
  root.style.color = palette.ink;

  try {
    window.localStorage.setItem(
      "bldy_theme_boot_v1",
      JSON.stringify({
        mode,
        bgApp: palette.bgApp,
        bgSidebar: palette.bgSidebar,
        bgCanvas: palette.bgCanvas,
        ink: palette.ink,
      })
    );
  } catch {
    // ignore storage errors
  }

  // Sync native macOS SpruceFable.app window chrome and appearance when running inside WKWebView
  const webkit = (
    window as unknown as {
      webkit?: { messageHandlers?: { bldyWindow?: { postMessage: (msg: unknown) => void } } };
    }
  ).webkit;
  try {
    webkit?.messageHandlers?.bldyWindow?.postMessage({
      action: "theme",
      appearance: mode,
      backgroundHex: palette.bgApp,
    });
  } catch {
    // ignore outside WKWebView
  }

  return { mode, palette };
}

export function exportThemeJson(config: BldyThemeConfig): string {
  const payload = {
    version: 1,
    presetId: config.presetId,
    accentOverride: config.accentOverride,
    radiusStyle: config.radiusStyle,
    ambientGlow: config.ambientGlow,
    customOverrides: config.customOverrides,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseImportedThemeJson(
  raw: string,
  fallback: BldyThemeConfig
): BldyThemeConfig {
  const cleaned = raw.trim().replace(/^codex-theme-v1\s*:\s*/i, "");
  const parsed = JSON.parse(cleaned) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Theme JSON must be a JSON object.");
  }
  const obj = parsed as Record<string, unknown>;

  // Native support for OpenAI Codex `codex-theme-v1:{...}` theme payloads
  if (obj.theme && typeof obj.theme === "object" && !Array.isArray(obj.theme)) {
    const codexTheme = obj.theme as Record<string, unknown>;
    const surface = normalizeHex(typeof codexTheme.surface === "string" ? codexTheme.surface : null);
    const ink = normalizeHex(typeof codexTheme.ink === "string" ? codexTheme.ink : null);
    const accent = normalizeHex(typeof codexTheme.accent === "string" ? codexTheme.accent : null);
    if (!surface && !ink && !accent) {
      throw new Error("Codex theme JSON must include at least one valid hex color (surface, ink, or accent).");
    }
    const isLightVariant =
      obj.variant === "light" || (surface ? isHexLight(surface) : false);
    const presetId = isLightVariant ? "codex-light" : "codex";
    const customOverrides: ThemeCustomOverrides = {};
    if (surface) customOverrides.bgCanvas = surface;
    if (ink) customOverrides.ink = ink;
    if (accent) customOverrides.accent = accent;
    return {
      presetId,
      lastDarkPresetId: isLightVariant ? fallback.lastDarkPresetId : "codex",
      lastLightPresetId: isLightVariant ? "codex-light" : fallback.lastLightPresetId,
      accentOverride: null,
      radiusStyle: fallback.radiusStyle,
      ambientGlow: false,
      customOverrides,
    };
  }

  const hasAnyValidKey =
    "presetId" in obj || "accentOverride" in obj || "radiusStyle" in obj || "customOverrides" in obj;
  if (!hasAnyValidKey) {
    throw new Error("Theme JSON does not contain any recognized SpruceFable or Codex theme fields.");
  }
  if (
    typeof obj.presetId === "string" &&
    !THEME_PRESETS.some((p) => p.id === obj.presetId)
  ) {
    throw new Error(`Unknown theme preset: "${obj.presetId}".`);
  }
  const presetId =
    typeof obj.presetId === "string" && THEME_PRESETS.some((p) => p.id === obj.presetId)
      ? obj.presetId
      : fallback.presetId;
  const preset = getPresetById(presetId);
  const radiusStyle: ThemeRadiusStyle =
    obj.radiusStyle === "compact" ||
    obj.radiusStyle === "default" ||
    obj.radiusStyle === "soft"
      ? obj.radiusStyle
      : fallback.radiusStyle;
  const accentOverride =
    obj.accentOverride === null
      ? null
      : typeof obj.accentOverride === "string"
        ? normalizeHex(obj.accentOverride)
        : fallback.accentOverride;
  const customOverrides: ThemeCustomOverrides = {};
  if (obj.customOverrides && typeof obj.customOverrides === "object" && !Array.isArray(obj.customOverrides)) {
    const customObj = obj.customOverrides as Record<string, unknown>;
    for (const key of ["bgSidebar", "bgCanvas", "bgSurface", "ink", "accent"] as const) {
      const hex = normalizeHex(typeof customObj[key] === "string" ? customObj[key] : null);
      if (hex) customOverrides[key] = hex;
    }
  }
  return {
    presetId,
    lastDarkPresetId: preset.mode === "dark" ? preset.id : fallback.lastDarkPresetId,
    lastLightPresetId: preset.mode === "light" ? preset.id : fallback.lastLightPresetId,
    accentOverride,
    radiusStyle,
    ambientGlow:
      typeof obj.ambientGlow === "boolean" ? obj.ambientGlow : fallback.ambientGlow,
    customOverrides,
  };
}
