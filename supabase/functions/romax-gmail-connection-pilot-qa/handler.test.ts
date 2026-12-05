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

Deno.test('all data and Gmail actions remain closed without privileged dependencies', async () => {
  const handler = createPilotQaHandler();
  for (const action of ['status','preview','confirm_import','discover_attachments','quarantine_attachments','download_unscanned_attachment','start','disconnect']) {
    const response = await handler(new Request('https://example.invalid', {
      method: 'POST', headers: { Origin: PILOT_QA_ORIGIN, 'Content-Type':'application/json' },
      body: JSON.stringify({action})
    }));
    if (response.status !== 503) throw new Error('unavailable action was not denied: ' + action);
  }
});
