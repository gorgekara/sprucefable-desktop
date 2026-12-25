import React from "react";

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
  disabled?: boolean;
}

export const ToggleSwitch: React.FC<ToggleSwitchProps> = ({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
}) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onChange(!checked);
      }}
      className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors duration-150 cursor-pointer disabled:opacity-40 ${
        checked
          ? "bg-[var(--accent)]"
          : "bg-[var(--toggle-off-bg)] border border-[var(--border-strong)]"
      }`}
    >
      <span
        className={`inline-block h-3 w-3 rounded-full shadow-sm transition-transform duration-150 ${
          checked ? "translate-x-[14px] bg-[var(--on-accent)]" : "translate-x-[2px] bg-white"
        }`}
      />
    </button>
  );
};
