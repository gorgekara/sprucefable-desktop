import type {
  LivePlanStep,
  PendingPermission,
  ProviderStatus,
  SlashCommand,
  ToolCallRecord,
  TurnUsage,
} from "../../shared/types.js";

export type AcpContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; mimeType: string; data: string }
  | { type: "audio"; mimeType: string; data: string }
  | {
      type: "resource";
      resource: { uri: string; mimeType: string; text: string };
    };

export interface ProviderPromptCallbacks {
  onTextDelta?: (delta: string) => void;
  onThoughtDelta?: (delta: string) => void;
  onToolCall?: (toolCall: ToolCallRecord) => void;
  onPermissionRequest?: (permission: PendingPermission) => Promise<string | null>;
  onUsage?: (usage: TurnUsage) => void;
  onPlanUpdate?: (update: { steps?: LivePlanStep[]; focus?: string | null }) => void;
  onSessionId?: (sessionId: string) => void;
  onCommands?: (commands: SlashCommand[]) => void;
}

export type AcpMcpServerParam =
  | {
      name: string;
      command: string;
      args: string[];
      env: Array<{ name: string; value: string }>;
    }
  | {
      type: "http";
      name: string;
      url: string;
      headers: Array<{ name: string; value: string }>;
    };

export interface ProviderTurnInput {
  projectId?: string;
  /** Cancels startup even before a provider has a turn ID to interrupt. */
  signal?: AbortSignal;
  threadId: string;
  cwd: string;
  prompt: string;
  contentBlocks?: AcpContentBlock[];
  sessionId?: string | null;
  systemPromptAppend?: string;
  model?: string | null;
  thoughtLevel?: string | null;
  mode?: string | null;
  additionalDirs?: string[];
  mcpServers?: AcpMcpServerParam[];
}

export interface ProviderTurnResult {
  sessionId: string | null;
  text: string;
  thoughts: string;
  toolCalls: ToolCallRecord[];
  usage: TurnUsage | null;
  stopReason: string;
}

export interface StructuredPromptOptions {
  projectId?: string;
  cwd: string;
  prompt: string;
  jsonSchema: Record<string, unknown>;
  model?: string;
  effort?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface HeadlessPromptOptions {
  projectId?: string;
  images?: Extract<AcpContentBlock, { type: "image" }>[];
  cwd: string;
  prompt: string;
  model?: string;
  effort?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface AgentProvider {
  readonly id: string;
  readonly name: string;

  getCachedStatus(): ProviderStatus | null;
  getStatus(options?: { forceRefresh?: boolean }): Promise<ProviderStatus>;
  setBinaryPath(binaryPath: string | null): Promise<ProviderStatus>;
  startBrowserLogin(onComplete?: (status: ProviderStatus) => void): Promise<{ started: boolean; message: string }>;
  startManualLogin(): Promise<{ authUrl: string; message: string }>;
  submitManualLoginCode(code: string): Promise<{ authenticated: boolean; message: string; status: ProviderStatus }>;
  logout(): Promise<ProviderStatus>;
  reconnect(): Promise<ProviderStatus>;

  runTurn(
    input: ProviderTurnInput,
    callbacks: ProviderPromptCallbacks
  ): Promise<ProviderTurnResult>;
  steerTurn(threadId: string, prompt: string, contentBlocks?: AcpContentBlock[]): Promise<boolean>;
  cancelTurn(threadId: string): Promise<void>;

  runStructuredPrompt<T>(options: StructuredPromptOptions): Promise<T>;
  runHeadlessPrompt(options: HeadlessPromptOptions): Promise<{
    text: string;
    usage: TurnUsage | null;
  }>;

  shutdown(): void;
}
