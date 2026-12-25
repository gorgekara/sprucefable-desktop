import React, { useId } from "react";
import type { ExpertCategory, ExpertCharacterId, ExpertRole } from "@shared/types";

export interface ExpertCharacterMeta {
  id: ExpertCharacterId;
  label: string;
  tagline: string;
}

export const EXPERT_CHARACTERS: ExpertCharacterMeta[] = [
  { id: "captain", label: "Captain", tagline: "Command visor lead" },
  { id: "pixel", label: "Pixel", tagline: "Screen code bot" },
  { id: "pocket", label: "Pocket", tagline: "Friendly pill buddy" },
  { id: "macbot", label: "Cube", tagline: "Desktop CRT bot" },
  { id: "vault", label: "Vault", tagline: "Server telemetry bot" },
  { id: "muse", label: "Muse", tagline: "Creative beret dot" },
  { id: "sentinel", label: "Sentinel", tagline: "Shield visor guard" },
  { id: "scout", label: "Scout", tagline: "Monocle bug radar" },
  { id: "nova", label: "Nova", tagline: "North-star oracle" },
  { id: "astro", label: "Astro", tagline: "Orbital ring bot" },
  { id: "bolt", label: "Bolt", tagline: "Turbo speedster bot" },
  { id: "rocket", label: "Launch", tagline: "Release gatekeeper bot" },
  { id: "sprout", label: "Sprout", tagline: "Classic dot buddy" },
];

export const EXPERT_COLOR_SWATCHES = [
  "#6366F1",
  "#3B82F6",
  "#06B6D4",
  "#10B981",
  "#14B8A6",
  "#F59E0B",
  "#EF4444",
  "#EC4899",
  "#8B5CF6",
  "#94A3B8",
];

const SLUG_CHARACTER_MAP: Record<string, ExpertCharacterId> = {
  "project-manager": "captain",
  "web-frontend": "pixel",
  "mobile-engineering": "pocket",
  "desktop-engineering": "macbot",
  "backend-data": "vault",
  "ui-ux-design": "muse",
  "security-privacy": "sentinel",
  "testing-qa": "scout",
  "product-strategy": "nova",
  "systematic-debugging": "scout",
  "devops-infra": "bolt",
  "release-deploy": "rocket",
  "performance-engineering": "bolt",
  "ai-agent-engineering": "astro",
  "seo-growth": "sprout",
  "payments-billing": "vault",
  "x-growth": "astro",
};

const CATEGORY_CHARACTER_MAP: Record<ExpertCategory, ExpertCharacterId> = {
  management: "captain",
  web: "pixel",
  mobile: "pocket",
  desktop: "macbot",
  backend: "vault",
  design: "muse",
  security: "sentinel",
  qa: "scout",
  devops: "bolt",
  performance: "bolt",
  ai: "astro",
  growth: "sprout",
  product: "nova",
  general: "astro",
};

const CUSTOM_POOL: ExpertCharacterId[] = [
  "astro",
  "sprout",
  "bolt",
  "pixel",
  "muse",
  "scout",
  "nova",
  "vault",
  "pocket",
  "macbot",
];

function hashSeed(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export function resolveExpertCharacter(input: {
  avatar?: ExpertCharacterId | string | null;
  slug?: string | null;
  category?: ExpertCategory | null;
  role?: ExpertRole | string | null;
}): ExpertCharacterId {
  if (input.avatar && EXPERT_CHARACTERS.some((c) => c.id === input.avatar)) {
    return input.avatar as ExpertCharacterId;
  }

  const slug = (input.slug ?? "").toLowerCase().trim();
  if (input.role === "manager" || slug === "project-manager") {
    return "captain";
  }

  if (slug && SLUG_CHARACTER_MAP[slug]) {
    return SLUG_CHARACTER_MAP[slug];
  }

  if (slug) {
    if (/(security|auth|privacy|crypto|trust)/.test(slug)) return "sentinel";
    if (/(design|ui|ux|brand|motion|css|style)/.test(slug)) return "muse";
    if (/(qa|test|playwright|bug|audit|reliability)/.test(slug)) return "scout";
    if (/(backend|data|sql|db|api|infra|cloud|server)/.test(slug)) return "vault";
    if (/(mobile|ios|android|swift|kotlin|flutter)/.test(slug)) return "pocket";
    if (/(desktop|mac|electron|tauri|rust|native|system)/.test(slug)) return "macbot";
    if (/(release|ship|deploy|rollout|gatekeeper)/.test(slug)) return "rocket";
    if (/(perf|speed|devops|ci|docker|k8s)/.test(slug)) return "bolt";
    if (/(ai|ml|llm|agent|model|space|astro|grok)/.test(slug)) return "astro";
    if (/(product|growth|strategy|copy|marketing|seo)/.test(slug)) return "nova";
    if (/(web|front|react|next|vue|svelte|html)/.test(slug)) return "pixel";
  }

  if (input.category && input.category !== "general" && CATEGORY_CHARACTER_MAP[input.category]) {
    return CATEGORY_CHARACTER_MAP[input.category];
  }

  return CUSTOM_POOL[hashSeed(slug || "expert") % CUSTOM_POOL.length];
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = (hex || "#6366F1").replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "6").slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return [99, 102, 241];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixHex(hex: string, target: [number, number, number], weight: number): string {
  const [r, g, b] = parseHexRgb(hex);
  const mr = Math.round(r + (target[0] - r) * weight);
  const mg = Math.round(g + (target[1] - g) * weight);
  const mb = Math.round(b + (target[2] - b) * weight);
  return `#${[mr, mg, mb].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")).join("")}`;
}

export interface ExpertCharacterProps {
  slug?: string;
  color?: string;
  avatar?: ExpertCharacterId | string | null;
  category?: ExpertCategory | null;
  role?: ExpertRole | string | null;
  size?: number;
  mood?: "idle" | "working";
  framed?: boolean;
  title?: string;
  className?: string;
}

export const ExpertCharacter: React.FC<ExpertCharacterProps> = ({
  slug,
  color = "#6366F1",
  avatar,
  category,
  role,
  size = 24,
  mood = "idle",
  framed = false,
  title,
  className = "",
}) => {
  const uid = useId().replace(/:/g, "");
  const kind = resolveExpertCharacter({ avatar, slug, category, role });
  const baseColor = color || "#6366F1";
  const light = mixHex(baseColor, [255, 255, 255], 0.34);
  const softGlow = mixHex(baseColor, [255, 255, 255], 0.68);
  const deep = mixHex(baseColor, [10, 12, 20], 0.36);
  const visor = "#10131C";
  const gradId = `ec-g-${uid}`;

  // Stagger animation phase & blink timing per character so teams feel alive and never blink in lockstep
  const seed = hashSeed(`${slug ?? ""}:${kind}`);
  const delaySec = -((seed % 47) / 10).toFixed(2);
  const blinkDurSec = (4.4 + ((seed >> 3) % 28) / 10).toFixed(2);
  const breatheDurSec = (3.1 + ((seed >> 5) % 15) / 10).toFixed(2);
  const timingVars = {
    "--ec-delay": `${delaySec}s`,
    "--ec-blink-dur": `${blinkDurSec}s`,
    "--ec-breathe-dur": `${breatheDurSec}s`,
  } as React.CSSProperties;

  const renderGlyph = () => {
    switch (kind) {
      case "captain":
        return (
          <g className="expert-char-body">
            {/* Pulsing command crest */}
            <path className="expert-char-beacon" d="M16 2.5 L18.2 6.5 H13.8 Z" fill={softGlow} />
            <rect x="12" y="6" width="8" height="2.4" rx="1.2" fill={light} />
            {/* Side comms pods */}
            <rect x="2.2" y="13.2" width="3.2" height="7.6" rx="1.6" fill={deep} />
            <rect x="26.6" y="13.2" width="3.2" height="7.6" rx="1.6" fill={deep} />
            <circle className="expert-char-beacon" cx="3.8" cy="17" r="0.9" fill={softGlow} />
            <circle className="expert-char-beacon" cx="28.2" cy="17" r="0.9" fill={softGlow} />
            {/* Head chassis */}
            <rect x="5" y="7.5" width="22" height="20.5" rx="8.5" fill={`url(#${gradId})`} />
            <path d="M10 9.4 H22" stroke="rgba(255,255,255,0.38)" strokeWidth="1.2" strokeLinecap="round" />
            {/* Panoramic dark visor */}
            <rect x="7.8" y="12" width="16.4" height="9.6" rx="4.6" fill={visor} />
            {/* Blinking expressive eyes */}
            <g className="expert-char-eyes">
              <rect x="10.7" y="14.7" width="3.2" height="4.2" rx="1.6" fill="#F8FAFC" />
              <rect x="18.1" y="14.7" width="3.2" height="4.2" rx="1.6" fill="#F8FAFC" />
              <circle cx="11.8" cy="15.7" r="0.7" fill={softGlow} />
              <circle cx="19.2" cy="15.7" r="0.7" fill={softGlow} />
            </g>
            {/* Friendly chin smile */}
            <path
              d="M13.3 23.7 Q16 25.4 18.7 23.7"
              fill="none"
              stroke="#0F1118"
              strokeOpacity="0.58"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </g>
        );

      case "pixel":
        return (
          <g className="expert-char-body">
            <g className="expert-char-aerial">
            <line x1="16" y1="5.2" x2="16" y2="8.2" stroke={deep} strokeWidth="2.2" strokeLinecap="round" />
            <circle className="expert-char-beacon" cx="16" cy="4.2" r="2.1" fill={softGlow} />
            </g>
            {/* Monitor head */}
            <rect x="4" y="8" width="24" height="19.5" rx="6.5" fill={`url(#${gradId})`} />
            <path d="M9.5 9.8 H22.5" stroke="rgba(255,255,255,0.34)" strokeWidth="1.1" strokeLinecap="round" />
            {/* Screen face */}
            <rect x="6.8" y="11" width="18.4" height="12.2" rx="3.8" fill={visor} />
            {/* Blinking code-bot eyes */}
            <g className="expert-char-eyes">
              <circle cx="12.2" cy="16.6" r="2.2" fill="#F8FAFC" />
              <circle cx="11.5" cy="15.8" r="0.7" fill={softGlow} />
              <path
                d="M18.2 15.1 L20.8 16.6 L18.2 18.1"
                fill="none"
                stroke="#F8FAFC"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
            {/* Mini dock indicator */}
            <rect x="13" y="24.6" width="6" height="1.4" rx="0.7" fill="rgba(15,17,24,0.42)" />
          </g>
        );

      case "pocket":
        return (
          <g className="expert-char-body">
            {/* Playful wiggling capsule ears */}
            <g className="expert-char-wiggle">
              <circle cx="10.2" cy="6.6" r="2.6" fill={deep} />
              <circle cx="21.8" cy="6.6" r="2.6" fill={deep} />
              <circle cx="10.2" cy="6.6" r="1.2" fill={softGlow} />
              <circle cx="21.8" cy="6.6" r="1.2" fill={softGlow} />
            </g>
            {/* Soft rounded pill body */}
            <rect x="5.5" y="6.2" width="21" height="22.8" rx="10.5" fill={`url(#${gradId})`} />
            <path d="M11 8.5 Q16 7.3 21 8.5" fill="none" stroke="rgba(255,255,255,0.38)" strokeWidth="1.2" strokeLinecap="round" />
            {/* Blinking dot-eyes */}
            <g className="expert-char-eyes">
              <circle cx="12.2" cy="16.2" r="2.35" fill={visor} />
              <circle cx="19.8" cy="16.2" r="2.35" fill={visor} />
              <circle cx="11.5" cy="15.3" r="0.85" fill="#FFFFFF" />
              <circle cx="19.1" cy="15.3" r="0.85" fill="#FFFFFF" />
            </g>
            {/* Soft cheeks + happy curve */}
            <circle cx="9.2" cy="19.2" r="1.25" fill="rgba(255,255,255,0.28)" />
            <circle cx="22.8" cy="19.2" r="1.25" fill="rgba(255,255,255,0.28)" />
            <path
              d="M13.6 20.1 Q16 22.3 18.4 20.1"
              fill="none"
              stroke={visor}
              strokeWidth="1.65"
              strokeLinecap="round"
            />
            <rect x="13.2" y="25.3" width="5.6" height="1.3" rx="0.65" fill="rgba(255,255,255,0.45)" />
          </g>
        );

      case "macbot":
        return (
          <g className="expert-char-body">
            {/* Chassis body */}
            <rect x="4.5" y="4.5" width="23" height="23.5" rx="5.5" fill={`url(#${gradId})`} />
            <path d="M8.5 6.4 H23.5" stroke="rgba(255,255,255,0.35)" strokeWidth="1.1" strokeLinecap="round" />
            {/* Inset CRT screen */}
            <rect x="7.5" y="8.2" width="17" height="13.2" rx="3" fill={visor} />
            {/* Blinking friendly cube eyes */}
            <g className="expert-char-eyes">
              <rect x="10.8" y="11.8" width="2.4" height="3.6" rx="1.1" fill="#F8FAFC" />
              <rect x="18.8" y="11.8" width="2.4" height="3.6" rx="1.1" fill="#F8FAFC" />
            </g>
            <path
              d="M12.6 17.6 Q16 19.8 19.4 17.6"
              fill="none"
              stroke={softGlow}
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            {/* Drive slot & glowing power LED */}
            <rect x="16.5" y="24" width="6.5" height="1.5" rx="0.75" fill="rgba(15,17,24,0.45)" />
            <circle className="expert-char-beacon" cx="10.2" cy="24.75" r="1.2" fill={softGlow} />
          </g>
        );

      case "vault":
        return (
          <g className="expert-char-body">
            {/* Side data fins */}
            <rect x="2.6" y="14" width="2.6" height="6.5" rx="1.3" fill={deep} />
            <rect x="26.8" y="14" width="2.6" height="6.5" rx="1.3" fill={deep} />
            {/* Domed tower head */}
            <rect x="5" y="5" width="22" height="23" rx="7.5" fill={`url(#${gradId})`} />
            <rect x="10.5" y="7.4" width="11" height="1.7" rx="0.85" fill="rgba(255,255,255,0.42)" />
            {/* Visor band */}
            <rect x="7.4" y="11.5" width="17.2" height="8.8" rx="4" fill={visor} />
            {/* Blinking server-LED eyes */}
            <g className="expert-char-eyes">
              <rect x="10.6" y="14.2" width="3.4" height="3.4" rx="1" fill="#F8FAFC" />
              <rect x="18" y="14.2" width="3.4" height="3.4" rx="1" fill="#F8FAFC" />
              <circle cx="11.7" cy="15.3" r="0.65" fill={softGlow} />
              <circle cx="19.1" cy="15.3" r="0.65" fill={softGlow} />
            </g>
            {/* Sequential telemetry status LEDs */}
            <circle className="expert-char-led-1" cx="11.6" cy="23.8" r="1.15" fill={softGlow} />
            <circle className="expert-char-led-2" cx="16" cy="23.8" r="1.15" fill="#F8FAFC" />
            <circle className="expert-char-led-3" cx="20.4" cy="23.8" r="1.15" fill={softGlow} />
          </g>
        );

      case "muse":
        return (
          <g className="expert-char-body">
            {/* Round dot head */}
            <circle cx="16" cy="18.2" r="10.8" fill={`url(#${gradId})`} />
            {/* Jaunty tilted artist beret with softly bobbing pom */}
            <ellipse cx="15.6" cy="8.4" rx="9.8" ry="3.9" transform="rotate(-11 15.6 8.4)" fill={deep} />
            <circle className="expert-char-beacon" cx="15" cy="4.7" r="1.7" fill={softGlow} />
            {/* Expressive studio eyes (left blinking dot, right twinkling 4-point star) */}
            <g className="expert-char-eyes">
              <circle cx="12" cy="18.2" r="2.35" fill={visor} />
              <circle cx="11.3" cy="17.4" r="0.85" fill="#FFFFFF" />
            </g>
            <path
              className="expert-char-star"
              d="M20.2 15.3 L21.1 17.3 L23.1 18.2 L21.1 19.1 L20.2 21.1 L19.3 19.1 L17.3 18.2 L19.3 17.3 Z"
              fill="#FFFFFF"
            />
            {/* Rosy dot cheeks + smile */}
            <circle cx="8.8" cy="21.1" r="1.4" fill="rgba(255,255,255,0.34)" />
            <circle cx="23.2" cy="21.1" r="1.4" fill="rgba(255,255,255,0.34)" />
            <path
              d="M13.8 22.3 Q16 24 18.2 22.3"
              fill="none"
              stroke={visor}
              strokeWidth="1.55"
              strokeLinecap="round"
            />
          </g>
        );

      case "sentinel":
        return (
          <g className="expert-char-body">
            {/* Shield silhouette */}
            <path
              d="M16 3.5 L26.5 7.6 V16.4 C26.5 22.7 21.8 26.8 16 29 C10.2 26.8 5.5 22.7 5.5 16.4 V7.6 Z"
              fill={`url(#${gradId})`}
            />
            {/* Pulsing forehead lock emblem */}
            <circle className="expert-char-beacon" cx="16" cy="8.4" r="1.5" fill={softGlow} />
            {/* Stealth angular visor */}
            <path
              d="M8.4 13.6 Q16 11.4 23.6 13.6 L22.5 19.4 Q16 21 9.5 19.4 Z"
              fill={visor}
            />
            {/* Calm scanning security eyes */}
            <g className="expert-char-scan">
              <g className="expert-char-eyes">
                <path d="M10.7 15.6 L14.4 16.4 L14.1 18 L10.9 17.5 Z" fill="#F8FAFC" />
                <path d="M21.3 15.6 L17.6 16.4 L17.9 18 L21.1 17.5 Z" fill="#F8FAFC" />
              </g>
            </g>
            <path d="M13.4 23.4 H18.6" stroke="rgba(15,17,24,0.45)" strokeWidth="1.6" strokeLinecap="round" />
          </g>
        );

      case "scout":
        return (
          <g className="expert-char-body">
            {/* Wiggling bug-radar antennae */}
            <g className="expert-char-wiggle">
              <line x1="11.5" y1="8.4" x2="9.2" y2="4.4" stroke={deep} strokeWidth="1.8" strokeLinecap="round" />
              <line x1="20.5" y1="8.4" x2="22.8" y2="4.4" stroke={deep} strokeWidth="1.8" strokeLinecap="round" />
              <circle cx="8.8" cy="4" r="1.9" fill={softGlow} />
              <circle cx="23.2" cy="4" r="1.9" fill={softGlow} />
            </g>
            {/* Round head */}
            <rect x="4.8" y="7.8" width="22.4" height="20.6" rx="10" fill={`url(#${gradId})`} />
            <path d="M10.5 9.8 Q16 8.8 21.5 9.8" fill="none" stroke="rgba(255,255,255,0.34)" strokeWidth="1.1" strokeLinecap="round" />
            {/* Left blinking eye + right inspecting monocle */}
            <g className="expert-char-eyes">
              <circle cx="11.6" cy="17.2" r="2.2" fill={visor} />
              <circle cx="11" cy="16.4" r="0.8" fill="#FFFFFF" />
            </g>
            <circle cx="20.2" cy="17" r="4.6" fill={visor} stroke="#F8FAFC" strokeWidth="1.6" />
            <circle className="expert-char-beacon" cx="20.2" cy="17" r="1.7" fill={softGlow} />
            <circle cx="18.8" cy="15.5" r="0.75" fill="#FFFFFF" />
            <path
              d="M13.5 23.3 Q16 24.7 18.6 23"
              fill="none"
              stroke={visor}
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </g>
        );

      case "nova":
        return (
          <g className="expert-char-body">
            {/* Floating twinkling north-star spark */}
            <path
              className="expert-char-float-star"
              d="M16 1.8 L17 4.4 L19.6 5.4 L17 6.4 L16 9 L15 6.4 L12.4 5.4 L15 4.4 Z"
              fill={softGlow}
            />
            {/* Smooth rounded diamond-squircle head */}
            <rect x="5" y="8.8" width="22" height="19.6" rx="9.6" fill={`url(#${gradId})`} />
            <rect x="8" y="12.6" width="16" height="9.2" rx="4.6" fill={visor} />
            <g className="expert-char-eyes">
              <path
                d="M10.6 17.8 Q12.3 15.2 14 17.8"
                fill="none"
                stroke="#F8FAFC"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M18 17.8 Q19.7 15.2 21.4 17.8"
                fill="none"
                stroke="#F8FAFC"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </g>
            <circle cx="16" cy="24.8" r="1.15" fill="rgba(255,255,255,0.45)" />
          </g>
        );

      case "bolt":
        return (
          <g className="expert-char-body">
            {/* Energetic ear-fins */}
            <g className="expert-char-wiggle">
              <path d="M5.5 11.5 L2.2 7.2 L7.8 9.2 Z" fill={softGlow} />
              <path d="M26.5 11.5 L29.8 7.2 L24.2 9.2 Z" fill={softGlow} />
            </g>
            {/* Sleek head */}
            <rect x="5.2" y="6.8" width="21.6" height="21" rx="9" fill={`url(#${gradId})`} />
            <path
              className="expert-char-beacon"
              d="M14.2 10 L16 8.4 L17.8 10"
              fill="none"
              stroke={softGlow}
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <rect x="7.4" y="12.2" width="17.2" height="8.6" rx="4.3" fill={visor} />
            <g className="expert-char-eyes">
              <path d="M10.6 15.1 L14.4 16.5 L10.6 17.9 Z" fill="#F8FAFC" />
              <path d="M21.4 15.1 L17.6 16.5 L21.4 17.9 Z" fill="#F8FAFC" />
            </g>
            <path
              d="M13.5 23.6 Q16 25 18.5 23.6"
              fill="none"
              stroke={visor}
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </g>
        );

      case "rocket":
        return (
          <g className="expert-char-body">
            {/* Pulsing Go-beacon nose cone */}
            <circle className="expert-char-beacon" cx="16" cy="4.2" r="2.2" fill={softGlow} />
            <path d="M16 5.4 L19.6 9.4 H12.4 Z" fill={light} />
            {/* Swept launch fins */}
            <path d="M7.4 19.2 L3.4 24.4 L7.6 25.2 Z" fill={deep} />
            <path d="M24.6 19.2 L28.6 24.4 L24.4 25.2 Z" fill={deep} />
            {/* Sleek launch commander fuselage */}
            <rect x="7" y="8.4" width="18" height="17.8" rx="8.2" fill={`url(#${gradId})`} />
            <path d="M11.6 10.2 H20.4" stroke="rgba(255,255,255,0.4)" strokeWidth="1.2" strokeLinecap="round" />
            {/* Flight visor */}
            <rect x="9.2" y="12.4" width="13.6" height="8.2" rx="4.1" fill={visor} />
            {/* Blinking launch-ready eyes */}
            <g className="expert-char-eyes">
              <circle cx="13.1" cy="16.5" r="1.75" fill="#F8FAFC" />
              <circle cx="18.9" cy="16.5" r="1.75" fill="#F8FAFC" />
              <circle cx="13.6" cy="15.9" r="0.55" fill={softGlow} />
              <circle cx="19.4" cy="15.9" r="0.55" fill={softGlow} />
            </g>
            {/* Subtle thruster glow beneath hull */}
            <path
              className="expert-char-beacon"
              d="M12.6 26.8 Q16 30.2 19.4 26.8 Z"
              fill={softGlow}
            />
          </g>
        );

      case "sprout":
        return (
          <g className="expert-char-body">
            {/* Gently swaying twin-leaf sprout */}
            <g className="expert-char-sway">
              <path d="M16 9.2 V5.6" stroke={deep} strokeWidth="1.8" strokeLinecap="round" />
              <ellipse cx="13.2" cy="5.4" rx="3.1" ry="1.6" transform="rotate(-24 13.2 5.4)" fill={softGlow} />
              <ellipse cx="18.8" cy="5.4" rx="3.1" ry="1.6" transform="rotate(24 18.8 5.4)" fill={light} />
            </g>
            {/* Pure spherical dot buddy */}
            <circle cx="16" cy="18.4" r="10.8" fill={`url(#${gradId})`} />
            <path d="M11 11.4 Q16 9.6 21 11.4" fill="none" stroke="rgba(255,255,255,0.34)" strokeWidth="1.2" strokeLinecap="round" />
            <g className="expert-char-eyes">
              <circle cx="12" cy="17.8" r="2.35" fill={visor} />
              <circle cx="20" cy="17.8" r="2.35" fill={visor} />
              <circle cx="11.3" cy="17" r="0.85" fill="#FFFFFF" />
              <circle cx="19.3" cy="17" r="0.85" fill="#FFFFFF" />
            </g>
            <circle cx="8.9" cy="20.6" r="1.35" fill="rgba(255,255,255,0.32)" />
            <circle cx="23.1" cy="20.6" r="1.35" fill="rgba(255,255,255,0.32)" />
            <path
              d="M13.5 21.6 Q16 23.8 18.5 21.6"
              fill="none"
              stroke={visor}
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </g>
        );

      case "astro":
      default:
        return (
          <g className="expert-char-body">
            {/* Orbiting planetary ring (back) */}
            <g className="expert-char-orbit">
              <ellipse
                cx="16"
                cy="16.2"
                rx="14"
                ry="4.8"
                transform="rotate(-22 16 16.2)"
                fill="none"
                stroke={softGlow}
                strokeWidth="2.1"
                strokeOpacity="0.55"
              />
            </g>
            {/* Spherical space helmet */}
            <circle cx="16" cy="16.4" r="10.2" fill={`url(#${gradId})`} />
            <ellipse cx="16" cy="16.6" rx="7.6" ry="5.3" fill={visor} />
            <g className="expert-char-eyes">
              <rect x="11.6" y="14.5" width="2.8" height="4.2" rx="1.4" fill="#F8FAFC" />
              <rect x="17.6" y="14.5" width="2.8" height="4.2" rx="1.4" fill="#F8FAFC" />
            </g>
            {/* Orbiting planetary ring (front) */}
            <g className="expert-char-orbit">
              <path
                d="M3.6 21.2 C7.2 23.4 22.8 17.6 28.4 11.2"
                fill="none"
                stroke={softGlow}
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </g>
          </g>
        );
    }
  };

  const svg = (
    <svg
      width={framed ? Math.round(size * 0.78) : size}
      height={framed ? Math.round(size * 0.78) : size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={timingVars}
      className={`expert-char-svg shrink-0 select-none ${mood === "working" ? "expert-char-working" : ""}`}
    >
      <defs>
        <linearGradient id={gradId} x1="6" y1="4" x2="26" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={light} />
          <stop offset="55%" stopColor={baseColor} />
          <stop offset="100%" stopColor={deep} />
        </linearGradient>
      </defs>
      {renderGlyph()}
    </svg>
  );

  if (framed) {
    return (
      <span
        title={title}
        style={{
          width: size,
          height: size,
          backgroundColor: `${baseColor}18`,
          borderColor: `${baseColor}40`,
        }}
        className={`expert-char-wrap inline-flex items-center justify-center rounded-lg border shrink-0 transition-transform ${
          mood === "working" ? "expert-char-working-frame" : ""
        } ${className}`}
      >
        {svg}
      </span>
    );
  }

  return (
    <span
      title={title}
      style={{ width: size, height: size }}
      className={`expert-char-wrap inline-flex items-center justify-center shrink-0 transition-transform ${className}`}
    >
      {svg}
    </span>
  );
};
