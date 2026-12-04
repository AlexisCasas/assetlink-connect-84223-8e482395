// Dedicated preview origin. No Gmail, Storage, service-role or database access.
// This endpoint is intentionally unavailable until least-privilege separation is reviewed.
export const PILOT_QA_ORIGIN = 'https://one-facility-git-feature-romax-r3-2dbd33-alexiscasasrs-projects.vercel.app';
export function createPilotQaHandler() {
  return async (req: Request): Promise<Response> => {
    const headers = { 'Access-Control-Allow-Origin': PILOT_QA_ORIGIN,
      'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
      'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin',
      'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    if (req.headers.get('Origin') !== PILOT_QA_ORIGIN)
      return new Response(JSON.stringify({error:'Origen no autorizado'}), {status:403,headers});
    if (req.method === 'OPTIONS') return new Response(null,{status:204,headers});
    return new Response(JSON.stringify({error:'Gmail QA no disponible'}),{status:503,headers});
  };
}
