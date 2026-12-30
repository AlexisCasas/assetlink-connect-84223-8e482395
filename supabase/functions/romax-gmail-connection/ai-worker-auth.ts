// GMAIL-IA-01D: authentication for the future scheduled worker. Not mounted by index.ts.
// Fails closed. The organization comes from server configuration, never from the request.
export type WorkerAuth = { ok: true; organizationId: string } | { ok: false; status: 401 | 403 | 405 | 503 };
export const WORKER_HEADER = "x-romax-worker-secret";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

export async function authorizeWorker(
  req: Request, readEnv: (name: string) => string | undefined,
  names = { enabled: "ROMAX_GMAIL_AI_WORKER_ENABLED", secret: "ROMAX_GMAIL_AI_WORKER_SECRET" },
): Promise<WorkerAuth> {
  if (readEnv(names.enabled) !== "true") return { ok: false, status: 403 };
  const secret = readEnv(names.secret) ?? "";
  const organizationId = readEnv("ROMAX_GMAIL_ORGANIZATION_ID") ?? "";
  if (secret.length < 32 || !UUID.test(organizationId)) return { ok: false, status: 503 };
  if (req.method !== "POST") return { ok: false, status: 405 };
  // The worker is server to server: a browser always sends Origin.
  if (req.headers.has("Origin")) return { ok: false, status: 403 };
  // Comparing fixed-length digests without early exit keeps timing independent of the secret.
  const [a, b] = await Promise.all([digest(req.headers.get(WORKER_HEADER) ?? ""), digest(secret)]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0 ? { ok: true, organizationId } : { ok: false, status: 401 };
}
