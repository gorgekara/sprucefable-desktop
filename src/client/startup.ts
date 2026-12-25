import { api } from "./lib/api";
import { savedProject, startWorkspace } from "./lib/workspaceStartup";

// Start the two read-only requests before the UI modules initialize.
export const workspace = startWorkspace(api, savedProject());
