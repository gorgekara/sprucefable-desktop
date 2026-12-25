import type { api } from "./api";

// The request can settle before React subscribes (or while Strict Mode
// remounts). Observe failures now and let the owning view handle the original
// rejected promise, including its usual Retry action.
function early<T>(request: Promise<T>) {
  void request.catch(() => {});
  return request;
}

export function startWorkspace(
  source: Pick<typeof api, "listProjects" | "listThreads">,
  savedId: string | null,
) {
  return early(source.listProjects().then(projects => {
    const initial = projects.find(project => project.id === savedId) ?? projects[0];
    // Never use a stored identifier as a speculative URL. Read the list only
    // for a current project, leaving thread selection and read receipts to App.
    const threads = initial ? early(source.listThreads(initial.id)) : undefined;
    return { projects, initial, threads };
  }));
}

export function savedProject() {
  try {
    return window.localStorage.getItem("bldy_active_project_id");
  } catch {
    return null;
  }
}
