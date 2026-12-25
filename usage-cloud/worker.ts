import { usageEvents, type UsageEvent } from "../src/shared/usageEvents";

interface Env {
  LIMIT: { limit(input: { key: string }): Promise<{ success: boolean }> };
  EVENTS: { writeDataPoint(data: { blobs: string[] }): void };
}

export default {
  async fetch(request: Request, env: Env) {
    const origin = request.headers.get("Origin") ?? "";
    if (!/^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(origin)) {
      return new Response(null, { status: 403 });
    }
    const reply = (status: number) => new Response(null, {
      status, headers: { "Access-Control-Allow-Origin": origin, Vary: "Origin" },
    });
    if (new URL(request.url).pathname !== "/v1/event") return reply(404);
    if (request.method !== "POST") return reply(405);
    if (!(await env.LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") || "unknown" })).success)
      return reply(429);
    const length = Number(request.headers.get("Content-Length"));
    if (!length || length > 32) return reply(400);
    const event = await request.text();
    if (!usageEvents.includes(event as UsageEvent)) return reply(400);
    env.EVENTS.writeDataPoint({ blobs: [event] });
    return reply(204);
  },
};
