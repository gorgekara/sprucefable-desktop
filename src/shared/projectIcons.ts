export const projectIcons = [
  "Folder", "Globe", "Smartphone", "Laptop", "Layers", "Code", "Database",
  "Rocket", "Bot", "Gamepad", "Palette", "Music", "Book", "Star", "Sprout",
] as const;

export type ProjectIconName = (typeof projectIcons)[number];

export function isProjectIcon(value: unknown): value is ProjectIconName {
  return projectIcons.some(name => name === value);
}

// PATCH omission preserves the selection. Null restores the project kind default.
export function parseProjectIcon(value: unknown) {
  if (value === undefined || value === null || isProjectIcon(value)) return value;
  throw new Error("Choose a built-in project icon or Automatic.");
}
