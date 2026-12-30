// Opens the connected Gmail mailbox read-only. Shared by the worker and the shadow evaluation,
// so the shadow never has to import the code that performs commercial actions.
import type { createServiceClient } from "../_shared/adminAuth.ts";
import { exactScope, importKey, unseal } from "./crypto.ts";
import { createGmailReader } from "./ai-gmail.ts";

type Db = ReturnType<typeof createServiceClient>;
export type MailboxDeps = { readEnv(name: string): string | undefined; request: typeof fetch };
export class ServiceError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

export async function openMailbox(deps: MailboxDeps, db: Db, organizationId: string) {
  const mailbox = (deps.readEnv("ROMAX_GMAIL_EXPECTED_EMAIL") ?? "").trim().toLowerCase();
  const clientId = deps.readEnv("ROMAX_GMAIL_CLIENT_ID") ?? "";
  const clientSecret = deps.readEnv("ROMAX_GMAIL_CLIENT_SECRET") ?? "";
  const key = deps.readEnv("ROMAX_GMAIL_ENCRYPTION_KEY") ?? "";
  if (!mailbox || !clientId || !clientSecret || !key) throw new ServiceError(503, "not_configured");
  const { data: row, error } = await db.from("romax_gmail_connections")
    .select("status,mailbox_email,refresh_ciphertext,connected_at").eq("organization_id", organizationId).maybeSingle();
  if (error) throw new ServiceError(503, "database");
  if (!row || row.status !== "connected" || row.mailbox_email !== mailbox) throw new ServiceError(409, "not_connected");
  const refresh = await unseal(await importKey(key), row.refresh_ciphertext, organizationId + ":refresh");
  const response = await deps.request("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "refresh_token", refresh_token: refresh }),
    signal: AbortSignal.timeout(15000), redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ServiceError(409, "google_authorization");
  }
  const tokens = await response.json();
  if (typeof tokens.access_token !== "string" || (tokens.scope !== undefined && !exactScope(tokens.scope))) {
    throw new ServiceError(409, "google_authorization");
  }
  const gmail = createGmailReader(deps.request, tokens.access_token);
  const profile = await gmail.profile();
  if (profile.email !== mailbox) throw new ServiceError(403, "wrong_mailbox");
  return { gmail, mailbox, historyId: profile.historyId, connectedAt: row.connected_at as string, accessToken: tokens.access_token as string };
}
