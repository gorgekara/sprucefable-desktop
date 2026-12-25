import React, { useId } from "react";
import { ChevronDown } from "lucide-react";
import type { Project } from "@shared/types";
import { SPRUCEFABLE_PATHS } from "./BldyLogo";
import { ProjectIcon } from "./ProjectIcon";

type ProjectChoice = Pick<Project, "id" | "name" | "kind" | "icon" | "path">;

interface ProjectStartProps {
  project: ProjectChoice;
  projects: ProjectChoice[];
  onSelectProject: (projectId: string) => void;
  disabled?: boolean;
}

function SpruceFableMark() {
  const gradient = useId();
  return (
    <svg
      aria-hidden="true"
      className="project-start-mark"
      width="60"
      height="72"
      viewBox="6 4 20 24"
      fill="none"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="10" y1="5" x2="22" y2="27">
          <stop stopColor="var(--ink)" />
          <stop offset=".45" stopColor="var(--ink-secondary)" />
          <stop offset=".55" stopColor="var(--ink)" />
          <stop offset="1" stopColor="var(--ink-secondary)" />
        </linearGradient>
      </defs>
      <g stroke={`url(#${gradient})`}>
        {SPRUCEFABLE_PATHS.map(d => <path key={d} d={d} pathLength="1" />)}
      </g>
      <path className="project-start-glint" d={SPRUCEFABLE_PATHS[0]} pathLength="1" stroke="var(--diff-add-ink)" />
    </svg>
  );
}

export function ProjectStart({ project, projects, onSelectProject, disabled }: ProjectStartProps) {
  const names = new Set(projects.map(p => p.name));
  const showPaths = names.size < projects.length;
  return (
    <div className="project-start flex w-full min-w-0 flex-col items-center text-center">
      <SpruceFableMark />
      <h2 className="text-balance text-[var(--ink)]">What do you want to build next?</h2>
      <label className="project-start-picker" title={project.name}>
        <ProjectIcon icon={project.icon} kind={project.kind} className="size-4 shrink-0 text-[var(--ink-secondary)]" />
        <span aria-hidden="true" className="truncate">{project.name}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ink-secondary)]" />
        <select
          aria-label="Project for new thread"
          className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-default"
          value={project.id}
          disabled={disabled}
          onChange={event => onSelectProject(event.currentTarget.value)}
        >
          {projects.map(p => (
            <option key={p.id} value={p.id}>{showPaths ? `${p.name} — ${p.path}` : p.name}</option>
          ))}
        </select>
      </label>
    </div>
  );
}
