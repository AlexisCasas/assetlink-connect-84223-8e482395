import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createAssistHandler } from "./handler.ts";

// The caller's own session decides: RLS only returns the opportunity to someone who can read it.
const canRead = async (req: Request, opportunityId: string) => {
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.toLowerCase().startsWith("bearer ")) return false;
  const client = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  const { data, error } = await client.from("romax_opportunities").select("id").eq("id", opportunityId).maybeSingle();
  return !error && !!data;
};

Deno.serve(createAssistHandler({
  readEnv: (name) => Deno.env.get(name),
  request: fetch,
  canRead,
  log: (line) => console.log(line),
}));
