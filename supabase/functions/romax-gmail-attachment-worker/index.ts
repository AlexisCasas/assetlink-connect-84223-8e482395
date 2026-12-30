// Moves new incoming attachments into quarantine by itself. Off unless configured and scheduled
// (docs/ROMAX_LECTURA_AUTOMATICA.md). It never queues, scans or reads: the database and the worker do.
import { createServiceClient } from "../_shared/adminAuth.ts";
import { createAttachmentWorker } from "../romax-gmail-connection/attachment-worker.ts";

Deno.serve(createAttachmentWorker({
  readEnv: (name) => Deno.env.get(name),
  request: fetch,
  service: createServiceClient,
}));
