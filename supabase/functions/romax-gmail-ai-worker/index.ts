// Entry point of the GMAIL-IA worker. Not deployed and not scheduled (docs/ROMAX_GMAIL_IA_04.md).
// Without a complete ROMAX_AI_* configuration it only queues mail, even when enabled.
import { createServiceClient } from "../_shared/adminAuth.ts";
import { createWorker } from "../romax-gmail-connection/ai-worker.ts";
import { configuredClassifier } from "../romax-gmail-connection/ai-provider.ts";

Deno.serve(createWorker({
  readEnv: (name) => Deno.env.get(name),
  request: fetch,
  service: createServiceClient,
  classifier: configuredClassifier((name) => Deno.env.get(name), fetch),
}));
