import { createCallerClient, createServiceClient, getAuthenticatedUser } from "../_shared/adminAuth.ts";
import { createAssistHandler } from "./handler.ts";

Deno.serve(createAssistHandler({
  readEnv: (name) => Deno.env.get(name),
  request: fetch,
  async caller(req) {
    let userId: string;
    try {
      userId = (await getAuthenticatedUser(req)).id;
    } catch {
      return null;
    }
    const db = createCallerClient(req);
    return {
      userId,
      opportunity: (id) =>
        db.from("romax_opportunities").select("organization_id,sender_email").eq("id", id).maybeSingle(),
      attachments: (organizationId, opportunityId) =>
        db.from("romax_opportunity_attachments").select("id,filename,source_received_at,source_direction")
          .eq("organization_id", organizationId).eq("opportunity_id", opportunityId),
      rpc: (name, args) => db.rpc(name, args),
    };
  },
  server: (name, args) => createServiceClient().rpc(name, args),
}));
