import { createServiceClient, getAuthenticatedUser } from "../_shared/adminAuth.ts";
import { createShadowHandler } from "./handler.ts";

Deno.serve(createShadowHandler({
  readEnv: (name) => Deno.env.get(name),
  request: fetch,
  service: createServiceClient,
  async user(req) {
    try {
      return (await getAuthenticatedUser(req)).id;
    } catch {
      return null;
    }
  },
}));
