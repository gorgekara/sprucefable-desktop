export const usageEvents = [
  "view_spruce", "view_chat", "view_analytics", "view_automations",
  "settings_open", "message_sent", "message_queued", "message_steered",
] as const;
export type UsageEvent = typeof usageEvents[number];
