// Entry point of the GMAIL-IA worker. Not deployed and not scheduled.
// No AI provider is wired yet, so it only queues mail even when enabled.
import { createServiceClient } from "../_shared/adminAuth.ts";
import { createWorker } from "../romax-gmail-connection/ai-worker.ts";

Deno.serve(createWorker({
  readEnv: (name) => Deno.env.get(name),
  request: fetch,
  service: createServiceClient,
  classifier: () => null,
}));
