import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const sql=readFileSync(new URL('../supabase/migrations/20261204000001_romax_quote_versions_pdf_review.sql',import.meta.url),'utf8');
const pdf=readFileSync(new URL('../src/components/provider/RomaxQuotationPdf.tsx',import.meta.url),'utf8');
const ui=readFileSync(new URL('../src/components/provider/RomaxOpportunityQuotation.tsx',import.meta.url),'utf8');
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
