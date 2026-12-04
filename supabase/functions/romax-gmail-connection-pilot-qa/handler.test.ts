import { createPilotQaHandler, PILOT_QA_ORIGIN } from './handler.ts';
Deno.test('only the dedicated stable preview origin is accepted', async () => {
  const handler = createPilotQaHandler();
  const allowed = await handler(new Request('https://example.invalid', { method: 'OPTIONS', headers: { Origin: PILOT_QA_ORIGIN } }));
  if (allowed.status !== 204 || allowed.headers.get('access-control-allow-origin') !== PILOT_QA_ORIGIN) throw new Error('pilot origin rejected');
  for (const origin of ['https://example.invalid','https://one-facility-git-feature-romax-r3-29c35c-alexiscasasrs-projects.vercel.app']) {
    const denied = await handler(new Request('https://example.invalid', { method: 'OPTIONS', headers: { Origin: origin } }));
    if (denied.status !== 403 || denied.headers.get('access-control-allow-origin') !== PILOT_QA_ORIGIN) throw new Error('unexpected origin accepted');
  }
});
