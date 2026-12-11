import { createSmokeHandler } from "./handler.ts";

Deno.serve(createSmokeHandler({ readEnv: (name) => Deno.env.get(name), request: fetch }));
