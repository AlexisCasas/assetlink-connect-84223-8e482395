import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const master=readFileSync(new URL('../src/components/provider/CommercialMasterCreate.tsx',import.meta.url),'utf8');
const enrichment=readFileSync(new URL('../src/components/provider/RequestEnrichment.tsx',import.meta.url),'utf8');
const opportunities=readFileSync(new URL('../src/components/provider/OpportunitiesView.tsx',import.meta.url),'utf8');
const migration=readFileSync(new URL('../supabase/migrations/20261205005000_romax_manual_commercial_master.sql',import.meta.url),'utf8');

test('master creation requires active organization authorization and uses narrow DML grants',()=>{
 for(const table of ['commercial_clients','commercial_client_sites','commercial_client_contacts']){
  assert.match(migration,new RegExp('ON public\\.'+table+' TO authenticated;'));
 }
 assert.doesNotMatch(migration,/GRANT\s+(UPDATE|DELETE|ALL)/i);
 assert.match(migration,/CREATE UNIQUE INDEX IF NOT EXISTS commercial_clients_tenant_normalized_name_manual_uniq/);
 assert.match(migration,/CREATE UNIQUE INDEX IF NOT EXISTS commercial_client_sites_tenant_normalized_name_manual_uniq/);
 assert.match(migration,/commercial_client_contacts_tenant_email_manual_uniq/);
});
test('manual master only creates within organization and scoped parent client/site',()=>{
 assert.match(master,/organization_id:organizationId/);
 assert.match(master,/payload\.commercial_client_id=clientId!/);
 assert.match(master,/payload\.commercial_site_id=siteId\|\|null/);
 assert.match(master,/\.insert\(payload\)\.select\('id'\)\.single\(\)/);
 assert.match(master,/insertError\.code==='23505'/);
 assert.doesNotMatch(master,/service_role|\.update\(|\.delete\(/);
});
test('authorized roles create master inside request review and still require reviewed save',()=>{
 assert.match(opportunities,/canManageMaster=\{\['owner','admin','manager'\]/);
 for(const kind of ['client','site','contact'])assert.match(enrichment,new RegExp('CommercialMasterCreate kind="'+kind+'"'));
 assert.match(enrichment,/romax_save_request_review/);
 assert.match(enrichment,/Confirmar y guardar revisión/);
});
