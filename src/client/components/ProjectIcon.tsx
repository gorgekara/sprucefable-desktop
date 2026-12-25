import {
  Folder, Globe, Smartphone, Laptop, Layers, Code, Database, Rocket, Bot,
  Gamepad, Palette, Music, Book, Star, Sprout, WandSparkles, type LucideIcon,
} from "lucide-react";
import { projectIcons, type ProjectIconName } from "@shared/projectIcons";
import type { Project, ProjectKind } from "@shared/types";

const icons = {
  Folder, Globe, Smartphone, Laptop, Layers, Code, Database, Rocket, Bot,
  Gamepad, Palette, Music, Book, Star, Sprout,
} satisfies Record<ProjectIconName, LucideIcon>;

const defaults: Record<ProjectKind, LucideIcon> = {
  web: Globe, mobile: Smartphone, desktop: Laptop, multi: Layers, general: Folder,
};

export function ProjectIcon({ icon, kind, className }: Pick<Project, "icon" | "kind"> & {
  className: string;
}) {
  const Glyph = (icon && icons[icon]) || defaults[kind] || Folder;
  return <Glyph aria-hidden="true" className={className} />;
}

export function ProjectIconPicker({ value, onChange, disabled }: {
  value: ProjectIconName | null;
  onChange: (icon: ProjectIconName | null) => void;
  disabled: boolean;
}) {
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-1.5 text-[12px] font-medium text-[var(--ink)]">
        Project icon <span className="ml-1 font-normal text-[var(--ink-muted)]">{value ?? "Automatic"}</span>
      </legend>
      <div className="grid grid-cols-8 gap-1">
        {[null, ...projectIcons].map(name => {
          const Glyph = name ? icons[name] : WandSparkles;
          const label = name ?? "Automatic";
          return (
            <label key={label} title={name ?? "Automatic (based on project type)"} className="relative">
              <input type="radio" name="project-icon" aria-label={label} checked={value === name}
                onChange={() => onChange(name)} className="peer sr-only" />
              <span className="flex h-9 cursor-pointer items-center justify-center rounded-lg border border-transparent text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle-hover)] peer-checked:border-[var(--accent-ink)] peer-checked:text-[var(--accent-ink)] peer-checked:bg-[var(--bg-canvas)] peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--ink)] peer-disabled:opacity-50">
                <Glyph aria-hidden="true" className="size-4" />
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
