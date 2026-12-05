import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const sql=readFileSync(new URL('../supabase/migrations/20261204000001_romax_quote_versions_pdf_review.sql',import.meta.url),'utf8');
const pdf=readFileSync(new URL('../src/components/provider/RomaxQuotationPdf.tsx',import.meta.url),'utf8');
const ui=readFileSync(new URL('../src/components/provider/RomaxOpportunityQuotation.tsx',import.meta.url),'utf8');
const workspace=readFileSync(new URL('../src/components/provider/OpportunityAnalysisView.tsx',import.meta.url),'utf8');
test('quotation snapshots are isolated, versioned, RLS-protected and simulations cannot be approved',()=>{
 assert.match(sql,/UNIQUE \(organization_id,opportunity_id,version_number\)/);
 assert.match(sql,/ENABLE ROW LEVEL SECURITY/);
 assert.match(sql,/REVOKE ALL ON public.romax_opportunity_quote_versions FROM PUBLIC,anon,authenticated/);
 assert.match(sql,/romax_quote_simulation_never_approved/);
 assert.match(sql,/public.has_organization_role/);
 assert.match(sql,/pg_advisory_xact_lock/);
 assert.match(sql,/tax_rate=0.18/);
});
test('only reviewed non-simulation quotes can enter commercial approval',()=>{
 assert.match(sql,/IF v_row.is_simulation THEN RAISE EXCEPTION/);
 assert.match(sql,/p_action='submit' AND v_row.quote_status='draft'/);
 assert.match(sql,/p_action='approve' AND v_row.quote_status='in_review'/);
 assert.match(sql,/p_action='reject'.*v_row.quote_status='in_review'/);
 assert.match(sql,/ARRAY\['owner','admin','manager'\]/);
 assert.match(ui,/!row.is_simulation&&row.quote_status==='draft'/);
});
test('PDF follows ROMAX seven-section template and uses saved snapshot totals',()=>{
 for(const header of ['ALCANCE Y PARTIDAS','ACLARACIONES TÉCNICAS','CONSIDERACIONES DE SEGURIDAD','SOPORTE DE GESTIÓN','RESUMEN ECONÓMICO','CONDICIONES COMERCIALES'])assert.ok(pdf.includes(header));
 assert.match(pdf,/quote\.lines\.map/);
 assert.match(pdf,/quote\.subtotal/);
 assert.match(pdf,/quote\.igv/);
 assert.match(pdf,/quote\.total/);
 assert.match(pdf,/SIMULACIÓN - NO EMITIR/);
});

test('three-tab workspace preserves distinct analysis/quotation models and a single active navigation',()=>{
 assert.match(workspace,/type WorkspaceTab = 'technical' \| 'economic' \| 'history'/);
 assert.match(workspace,/role="tablist"/);
 assert.match(workspace,/id=\{`romax-tab-\$\{id\}`\}/);
 for(const label of ['1. Análisis técnico','2. Cotización económica','3. PDF e historial'])assert.ok(workspace.includes(label));
 assert.match(workspace,/hidden=\{workspaceTab!=='technical'\}/);
 assert.match(workspace,/hidden=\{workspaceTab!=='history'\}/);
 assert.equal((workspace.match(/<RomaxOpportunityQuotation /g)||[]).length,1);
 assert.equal((workspace.match(/<OpportunityAnalysisHistory /g)||[]).length,1);
 assert.match(ui,/activeTab:'technical'\|'economic'\|'history'/);
 assert.match(ui,/hidden=\{activeTab!=='economic'\}/);
 assert.match(ui,/hidden=\{activeTab!=='history'\}/);
 assert.match(ui,/className=\{activeTab==='technical'\?'hidden':''\}/);
});
test('only the economic tab edits unit prices and only document tab shows PDF history',()=>{
 const economic=ui.indexOf('id="romax-panel-economic"');
 const history=ui.indexOf('id="romax-panel-history-quotes"');
 assert.ok(economic>0&&history>economic);
 assert.ok(ui.indexOf("act('save')",economic)<history);
 assert.ok(ui.indexOf("downloadQuotationPdf(row,identity)",history)>history);
 assert.ok(ui.indexOf("act('approve',row)",history)>history);
});
