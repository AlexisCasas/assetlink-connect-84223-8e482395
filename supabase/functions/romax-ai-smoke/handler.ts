// GMAIL-IA-02B: isolated connection test. It can reach one host (the AI provider) with four
// invented emails. No database client, no Gmail, no opportunities, no queue.
// It does not turn the AI on: ROMAX_AI_ENABLED stays false and is only overridden in memory.
import { GEMINI_SETTINGS } from "../romax-gmail-connection/ai-gemini.ts";
import { runSmoke } from "./smoke.ts";

export const SMOKE_HEADER = "x-romax-smoke-secret";
export type SmokeDeps = { readEnv(name: string): string | undefined; request: typeof fetch };

const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
async function sameSecret(given: string, expected: string) {
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

/** Names only, never values: tells the owner which stored secrets differ from the approved ones. */
function reviewSettings(readEnv: SmokeDeps["readEnv"]) {
  const missing: string[] = [], different: string[] = [];
  for (const [name, approved] of Object.entries(GEMINI_SETTINGS)) {
    const stored = readEnv(name)?.trim();
    if (!stored) missing.push(name);
    else if (stored !== approved) different.push(name);
  }
  return { missing, different };
}

export function createSmokeHandler(deps: SmokeDeps) {
  let running = false;
  return async (req: Request): Promise<Response> => {
    const reply = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
    // Closed unless the owner opens it, and meant to be closed again after the test.
    if (deps.readEnv("ROMAX_AI_SMOKE_ENABLED") !== "true") return reply({ error: "disabled" }, 403);
    if (req.method !== "POST") return reply({ error: "method" }, 405);
    // Server to server only: a browser always sends Origin.
    if (req.headers.has("Origin")) return reply({ error: "rejected" }, 403);
    const secret = deps.readEnv("ROMAX_AI_SMOKE_SECRET") ?? "";
    if (secret.length < 32) return reply({ error: "ROMAX_AI_SMOKE_SECRET missing or shorter than 32 characters" }, 503);
    if (!await sameSecret(req.headers.get(SMOKE_HEADER) ?? "", secret)) return reply({ error: "unauthorized" }, 401);
    if (deps.readEnv("ROMAX_AI_ENABLED") === "true") return reply({ error: "ROMAX_AI_ENABLED must stay false for this test" }, 409);
    if (running) return reply({ error: "already_running" }, 429);
    running = true;
    try {
      const log: string[] = [];
      // The request body is ignored: the caller cannot choose what is sent or where.
      const passed = await runSmoke(deps.readEnv("ROMAX_AI_API_KEY") ?? "", deps.request, (line) => log.push(line));
      return reply({ result: passed ? "PASS" : "FAIL", settings: reviewSettings(deps.readEnv), log });
    } catch {
      return reply({ error: "smoke_failed" }, 500);
    } finally {
      running = false;
    }
  };
}
