// ID-01 site evidence, end to end: real Auth, REST, RPC and browser UI against a
// disposable local Supabase. Synthetic data only. Gmail Edge responses are simulated.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

const { API_URL, ANON_KEY, SERVICE_ROLE_KEY, DB_URL, APP_URL } = process.env;
for (const url of [API_URL, APP_URL]) assert.equal(new URL(url).hostname, '127.0.0.1', 'only loopback targets');
assert.match(DB_URL, /@127\.0\.0\.1:/, 'only a loopback database');
assert.ok(!existsSync('supabase/.temp/project-ref'), 'workspace must not be linked to Cloud');

const passed = [];
const ok = label => { passed.push(label); console.log('PASS', label); };
const sql = text => execFileSync('psql', [DB_URL, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { input: text, encoding: 'utf8' }).trim();
const file = path => execFileSync('psql', [DB_URL, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-f', path], { encoding: 'utf8' });
const MIGRATION = 'supabase/migrations/20261218140344_romax_site_explicit_evidence.sql';
const ROLLBACK = 'supabase/qa/id-01/rollback-site-evidence.sql';
// Body hash of the function as installed in production today, and after the fix.
const OLD = '70d1bd16feb9db457f58c75dc946b3e8', NEW = '6e2b7ed62f8a5cc43074737987dfdb5b';
const fn = () => sql(`select md5(prosrc)||'|'||prosecdef||'|'||coalesce(proconfig::text,'')||'|'||coalesce(proacl::text,'')||'|'||pg_get_userbyid(proowner)
  from pg_proc where oid='romax_identity_private.identify(uuid,uuid,boolean)'::regprocedure`);
const records = () => sql(['romax_opportunities', 'romax_request_revisions', 'commercial_clients', 'commercial_client_sites',
  'commercial_client_contacts', 'commercial_client_contact_sites'].map(t =>
  `select '${t}', count(*), md5(coalesce(string_agg(to_jsonb(x)::text, ',' order by to_jsonb(x)::text), '')) from public.${t} x;`).join('\n'));

// The application recognises ROMAX by this id; here it names a synthetic organization.
const A = 'a76fb740-78cf-4ed5-97dd-1e1e24fcab68', B = 'e2000000-0000-4000-8000-00000000000b';
const id = n => `e2000000-0000-4000-8000-0000000000${n}`;
const CLIENT = id('c1'), LIMA = id('d1'), PIURA = id('d2'), CONTACT = id('e1'), LEGACY = id('e2');

const admin = createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const password = randomUUID() + 'Aa1!';
const users = {};
for (const name of ['owner', 'admin', 'manager', 'quote_manager', 'technician', 'other']) {
  const email = `e2e-${name}@example.test`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(error);
  users[name] = { id: data.user.id, email };
}

assert.equal(fn().split('|')[0], NEW, 'clean install carries the PR function');
const privileges = fn().split('|').slice(1).join('|');
file(ROLLBACK);
assert.equal(fn(), `${OLD}|${privileges}`);
ok('rollback restores the function installed in production today');

sql(`
insert into public.organizations(id,name,organization_type,status) values
 ('${A}','Proveedor Sintetico A','provider_company','active'),('${B}','Proveedor Sintetico B','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values
 ${['owner', 'admin', 'manager', 'quote_manager', 'technician'].map(r => `('${A}','${users[r].id}','${r}',true)`).join(',')},
 ('${B}','${users.other.id}','owner',true);
insert into public.commercial_clients(id,organization_id,business_name,legal_name) values
 ('${CLIENT}','${A}','Cliente Ficticio Andes','Ficticio Andes S.A.C.');
insert into public.commercial_client_sites(id,organization_id,commercial_client_id,site_name,site_code) values
 ('${LIMA}','${A}','${CLIENT}','Lima Norte','LN-001'),('${PIURA}','${A}','${CLIENT}','Piura Centro','PIU-01');
insert into public.commercial_client_contacts(id,organization_id,commercial_client_id,full_name,email,commercial_site_id) values
 ('${CONTACT}','${A}','${CLIENT}','Ana Ficticia','ana@andes.example',null),
 ('${LEGACY}','${A}','${CLIENT}','Beto Ficticio','beto@andes.example','${LIMA}');
insert into public.commercial_client_contact_sites(organization_id,commercial_client_id,commercial_contact_id,commercial_site_id)
 values('${A}','${CLIENT}','${CONTACT}','${LIMA}');`);

const opp = (n, subject, sender = 'ana@andes.example') => {
  sql(`insert into public.romax_opportunities(id,organization_id,source_system,source_thread_id,source_message_id,sender_email,subject,snippet,received_at)
    values('${id(n)}','${A}','gmail','t-${n}','m-${n}','${sender}','${subject}','Texto inventado.',now());`);
  return id(n);
};
const row = key => JSON.parse(sql(`select to_jsonb(o) from public.romax_opportunities o where id='${key}'`));

// Saved with the previous rule, before the migration.
const oldWarn = opp('f1', 'Pintado en Piura, propuesta antigua');
const oldCorrect = opp('f2', 'Cubierta en Piura, por corregir');
const oldLegacy = opp('f3', 'Pedido antiguo de otra ciudad', 'beto@andes.example');
const confirmed = opp('f4', 'Asociacion ya confirmada');
sql(`update public.romax_opportunities set commercial_client_id='${CLIENT}',commercial_site_id='${LIMA}',match_status='confirmed' where id='${confirmed}'`);
for (const key of [oldWarn, oldCorrect, oldLegacy]) assert.equal(row(key).suggested_match.site_id, LIMA, 'old rule took the contact site');
ok('old rule reproduced: a Piura request was proposed with the contact site Lima Norte');

let before = records();
file(MIGRATION);
assert.equal(fn(), `${NEW}|${privileges}`);
assert.equal(records(), before);
ok('migration changes the function only: same privileges, no record touched');

const piura = opp('a1', 'Trabajo de fachada en Piura');
const byName = opp('a2', 'Trabajo en Piura Centro');
const byCode = opp('a3', 'Trabajo en local PIU-01');
const legacyNew = opp('a4', 'Otro pedido sin lugar', 'beto@andes.example');
const limaNamed = opp('a5', 'Trabajo en Lima Norte');
const match = key => row(key).suggested_match;
for (const key of [piura, legacyNew]) {
  assert.equal(match(key).client_id, CLIENT);
  assert.equal(match(key).site_id, null);
  assert.equal(row(key).commercial_site_id, null);
}
ok('Piura request without explicit site: no Lima Norte, for contact-sites and legacy contact');
for (const [key, site] of [[byName, PIURA], [byCode, PIURA], [limaNamed, LIMA]]) assert.equal(match(key).site_id, site);
ok('explicit site name or code proposes that site');

const session = async name => {
  const client = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } });
  if (name) assert.ifError((await client.auth.signInWithPassword({ email: users[name].email, password })).error);
  return client;
};
const identify = (client, org, key) => client.rpc('romax_opportunity_identify', { p_org: org, p_opportunity: key });
for (const name of ['owner', 'admin', 'manager', 'quote_manager']) assert.ifError((await identify(await session(name), A, piura)).error);
for (const name of ['technician', 'other', null]) {
  const client = await session(name);
  assert.ok((await identify(client, A, piura)).error, `${name ?? 'anonymous'} must be denied`);
  assert.ok((await client.rpc('romax_opportunity_reject_identification', { p_org: A, p_opportunity: piura })).error);
}
const other = await session('other');
assert.ok((await identify(other, B, piura)).error, 'foreign opportunity under own organization');
for (const table of ['romax_opportunities', 'commercial_clients', 'commercial_client_sites', 'commercial_client_contacts']) {
  assert.equal((await other.from(table).select('id').eq('organization_id', A)).data?.length ?? 0, 0, table);
}
ok('owner/admin/manager/quote_manager allowed; technician, anonymous and other organization denied');

const confirmedBefore = JSON.stringify(row(confirmed));
assert.ifError((await identify(await session('owner'), A, confirmed)).error);
assert.equal(JSON.stringify(row(confirmed)), confirmedBefore);
ok('confirmed association unchanged by migration and re-identification');

// ---- Browser ----
mkdirSync('e2e-artifacts', { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.setDefaultTimeout(30000);
const external = [], pageErrors = [];
let edge = { status: 200, body: {} };
page.on('pageerror', e => pageErrors.push(e.message));
await page.route('**/*', route => {
  const url = new URL(route.request().url());
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)) { external.push(url.hostname); return route.abort(); }
  if (!url.pathname.startsWith('/functions/v1/')) return route.continue();
  const headers = { 'access-control-allow-origin': APP_URL, 'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': route.request().headers()['access-control-request-headers'] ?? 'authorization, apikey, content-type, x-client-info' };
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
  const reread = route.request().postDataJSON()?.action === 'enrichment_preview';
  return route.fulfill({ status: reread ? edge.status : 200, headers, contentType: 'application/json', body: JSON.stringify(reread ? edge.body : {}) });
});

const dialog = page.getByRole('dialog');
const panel = dialog.getByRole('region', { name: 'Identificación del cliente' });
const confirmButton = panel.getByRole('button', { name: 'Confirmar', exact: true });
const open = async key => {
  await page.goto(APP_URL + '/');
  await page.getByRole('button', { name: 'Oportunidades', exact: true }).first().click();
  const view = page.getByRole('button', { name: 'Ver solicitud: ' + row(key).subject, exact: true });
  if (!(await dialog.isVisible())) await view.click();
  await panel.waitFor();
};
const until = async (check, label) => {
  for (let i = 0; i < 60; i++) { if (check()) return; await page.waitForTimeout(500); }
  assert.fail(label);
};

try {
  await page.goto(APP_URL + '/login');
  await page.locator('#email').fill(users.owner.email);
  await page.locator('#password').fill(password);
  await page.locator('button[type=submit]').click();
  await page.waitForURL(url => !url.pathname.startsWith('/login'));

  before = records();
  await open(oldWarn);
  await panel.getByRole('alert').filter({ hasText: 'no aparece en el asunto' }).waitFor();
  assert.ok(await confirmButton.isDisabled());
  assert.equal(records(), before);
  await page.screenshot({ path: 'e2e-artifacts/1-old-proposal-warning.png' });
  ok('UI: old proposal shows the warning, Confirmar disabled, opening it writes nothing');

  await panel.getByRole('button', { name: 'Volver a identificar' }).click();
  await until(() => match(oldWarn).site_id === null, 're-identification did not drop the site');
  assert.equal(row(oldWarn).commercial_client_id, null);
  assert.equal(row(oldWarn).commercial_site_id, null);
  assert.equal(row(oldWarn).match_status, 'suggested');
  await panel.getByRole('alert').waitFor({ state: 'detached' });
  assert.equal(match(oldLegacy).site_id, LIMA);
  ok('UI: Volver a identificar refreshes only that proposal and links nothing');

  await open(oldCorrect);
  await panel.getByRole('checkbox').check();
  assert.ok(await confirmButton.isEnabled());
  await panel.getByRole('button', { name: 'Corregir' }).click();
  const selects = panel.locator('select');
  assert.equal(await selects.nth(0).inputValue(), CLIENT);
  assert.equal(await selects.nth(1).inputValue(), '', 'unconfirmed site is not preloaded');
  assert.equal(await selects.nth(2).inputValue(), '', 'unconfirmed contact is not preloaded');
  await selects.nth(1).selectOption(PIURA);
  await selects.nth(2).selectOption(CONTACT);
  await panel.getByRole('button', { name: 'Guardar vinculación' }).click();
  await until(() => row(oldCorrect).commercial_site_id === PIURA, 'correction not saved');
  await page.reload();
  await open(oldCorrect);
  await panel.getByText('Vinculación confirmada.').waitFor();
  await dialog.getByText('Piura Centro').first().waitFor();
  assert.equal(row(oldCorrect).commercial_contact_id, CONTACT);
  await page.screenshot({ path: 'e2e-artifacts/2-correction-after-reload.png' });
  ok('UI: correction to Piura Centro persists after reload');

  await open(byName);
  await panel.getByText('Sede: Piura Centro').waitFor();
  assert.equal(await panel.getByRole('alert').count(), 0);
  assert.ok(await confirmButton.isDisabled());
  await panel.getByRole('checkbox').check();
  await confirmButton.click();
  await until(() => row(byName).match_status === 'confirmed', 'confirmation not saved');
  await page.reload();
  await open(byName);
  await panel.getByText('Vinculación confirmada.').waitFor();
  assert.equal(row(byName).commercial_site_id, PIURA);
  ok('UI: explicit proposal needs the review checkbox, confirms and persists');

  await open(confirmed);
  assert.equal(await panel.getByRole('button', { name: 'Volver a identificar' }).count(), 0);
  assert.equal(JSON.stringify(row(confirmed)), confirmedBefore);
  ok('UI: confirmed association offers no re-identification');

  const marker = 'SYNTHETIC-SECRET-VALUE';
  before = records();
  for (const [error, expected] of [
    ['Enriquecimiento Gmail no habilitado', 'La relectura de Gmail está desactivada'],
    ['Acceso restringido', 'Tu cuenta no tiene acceso a la relectura de Gmail'],
    [`Fallo interno ${marker}`, 'El servidor rechazó la relectura'],
  ]) {
    edge = { status: 403, body: { error } };
    await open(piura);
    await dialog.getByRole('tab', { name: 'Enriquecimiento' }).click();
    await dialog.getByRole('button', { name: 'Enriquecer / revisar información' }).click();
    await dialog.getByRole('button', { name: 'Releer hilo Gmail' }).click();
    await dialog.getByRole('status').filter({ hasText: expected }).waitFor();
    const text = await dialog.innerText();
    assert.ok(!text.includes(marker) && !text.includes('ROMAX_GMAIL'), 'server text or setting names shown');
  }
  assert.equal(records(), before);
  await page.screenshot({ path: 'e2e-artifacts/3-reread-403.png' });
  ok('UI: simulated 403 disabled/no access/unknown give clear messages, no server text, no writes');

  assert.deepEqual(external.filter(h => h.endsWith('supabase.co')), [], 'no request to Cloud');
  assert.deepEqual(pageErrors, []);
  ok('UI: no request to Cloud and no page errors');
} catch (error) {
  await page.screenshot({ path: 'e2e-artifacts/failure.png' }).catch(() => {});
  console.log('page errors', pageErrors);
  throw error;
} finally {
  await browser.close();
}

before = records();
file(ROLLBACK);
assert.equal(fn(), `${OLD}|${privileges}`);
assert.equal(records(), before);
file(MIGRATION);
assert.equal(fn(), `${NEW}|${privileges}`);
assert.equal(records(), before);
ok('rollback and reapply on used data: function restored, no record modified');
console.log(`::notice title=ID-01 E2E::${passed.length} checks%0A${passed.join('%0A')}`);
