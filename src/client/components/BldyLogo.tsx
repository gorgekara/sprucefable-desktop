import React, { useId } from "react";

interface SpruceFableLogoProps {
  size?: number;
  className?: string;
}

// SpruceFable mirrored S-Spire emblem: exact G1-tangent arcs + 45-deg Swiss geometry on a crisp white squircle
export const SPRUCEFABLE_PATHS = [
  "M 23.400 12.300 L 16.000 4.900 L 8.741 12.159 A 2.250 2.250 0 0 0 10.332 16.000 L 21.668 16.000 A 2.250 2.250 0 0 1 23.259 19.841 L 16.000 27.100 L 8.600 19.700",
  "M 11.950 12.750 L 16.000 8.700 L 20.050 12.750",
  "M 11.950 19.250 L 16.000 23.300 L 20.050 19.250",
] as const;

export const SpruceFableLogo: React.FC<SpruceFableLogoProps> = ({ size = 28, className = "" }) => {
  const uid = useId().replace(/:/g, "");
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={`${uid}-bg`} x1="16" y1="0" x2="16" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="60%" stopColor="#F7F8FA" />
          <stop offset="100%" stopColor="#ECEFF4" />
        </linearGradient>
        <clipPath id={`${uid}-clip`}>
          <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" />
        </clipPath>
      </defs>

      <rect
        x="0.5"
        y="0.5"
        width="31"
        height="31"
        rx="7.5"
        fill={`url(#${uid}-bg)`}
      />

      <g clipPath={`url(#${uid}-clip)`}>
        <g
          stroke="#111318"
          strokeWidth="1.60"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {SPRUCEFABLE_PATHS.map((d, idx) => (
            <path key={idx} d={d} />
          ))}
        </g>
      </g>

      <rect
        x="0.5"
        y="0.5"
        width="31"
        height="31"
        rx="7.5"
        stroke="#000000"
        strokeOpacity="0.10"
        strokeWidth="1"
      />
    </svg>
  );
};

// Backwards-compatible export alias for existing component imports
export const BldyLogo = SpruceFableLogo;
