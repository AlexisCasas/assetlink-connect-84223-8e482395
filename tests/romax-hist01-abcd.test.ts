import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const migration=readFileSync(new URL('../supabase/migrations/20261205231437_romax_hist01_sales_and_line_reviews.sql',import.meta.url),'utf8');
const attestation=readFileSync(new URL('../supabase/data/romax_hist01_sale_attestation.sql',import.meta.url),'utf8');
// The suggested line types now live in a shared module (also used by the reference search); both files are the review rules.
const review=readFileSync(new URL('../src/components/provider/HistoricalQuoteReviewPanel.tsx',import.meta.url),'utf8')+readFileSync(new URL('../src/components/provider/romaxHistoricalRole.ts',import.meta.url),'utf8');
const history=readFileSync(new URL('../src/components/provider/CommercialQuoteHistoryView.tsx',import.meta.url),'utf8');
test('business sale attestation is independent from document values',()=>{
 assert.match(migration,/CREATE TABLE public.commercial_quote_sale_confirmations/);
 assert.match(migration,/sale_status text NOT NULL DEFAULT 'confirmed_sale'/);
 assert.match(attestation,/import_batch IS NOT NULL;\s+IF v_source <> 25 THEN/);
 assert.match(attestation,/ON CONFLICT \(organization_id, history_id\) DO NOTHING/);
 assert.doesNotMatch(attestation,/\b(UPDATE|DELETE)\b\s+(FROM\s+)?public\./);
 assert.doesNotMatch(migration,/UPDATE public.commercial_quote_history\b/);
 assert.match(history,/Venta confirmada · ROMAX/);
});
test('structural migration installs without any tenant data',()=>{
 assert.doesNotMatch(migration,/\bINSERT INTO\b/i);
 assert.doesNotMatch(migration,/RAISE EXCEPTION/i);
 assert.doesNotMatch(migration,/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
});
test('line-review is append-only with tenant and role controls',()=>{
 assert.match(migration,/CREATE TABLE public.commercial_quote_line_reviews/);
 assert.match(migration,/ENABLE ROW LEVEL SECURITY/);
 assert.match(migration,/reviewed_by=\(select auth.uid\(\)\)/);
 assert.match(migration,/has_organization_role/);
 assert.match(migration,/FOREIGN KEY\(organization_id,history_id,line_id\)/);
 assert.doesNotMatch(migration,/GRANT\s+UPDATE/);
 assert.match(migration,/review_state text NOT NULL/);
});
test('global parents and included detail cannot double count',()=>{
 assert.match(review,/priced_parent/);
 assert.match(review,/included_detail/);
 assert.match(review,/alternative/);
 assert.match(review,/needs_review/);
 assert.match(review,/line_total!==null&&line.quantity!==null&&line.unit_price!==null/);
 assert.match(migration,/hist01_line_review_no_implicit_price/);
 assert.match(review,/Deja vacío un campo si no necesitas corregir/);
});
test('human review requires explicit reason and preserves original extraction',()=>{
 assert.match(review,/Guardar revisión auditada/);
 assert.match(review,/draft.reason.trim\(\).length<10/);
 assert.match(review,/\.insert\(payload\)/);
 assert.doesNotMatch(review,/\.update\(/);
 assert.match(history,/HistoricalQuoteReviewPanel/);
});

test('suggested line types stay pending until an explicit documentary review',()=>{
 assert.match(review,/const needsReview=existing\?\.review_state!=='confirmed'/);
 assert.match(review,/reviewLabel=existing\?\.review_state==='confirmed'/);
 assert.match(review,/Confirmada por el usuario/);
 assert.match(review,/Pendiente de validar/);
 assert.match(review,/Requiere aclaración/);
 assert.match(review,/Tipo por determinar/);
 assert.match(review,/Precio individual/);
 assert.match(review,/Precio global/);
 assert.match(review,/Tipo sugerido automáticamente/);
 assert.doesNotMatch(review,/role==='needs_review'\s*;\s*return\s*\{line,role,needsReview/);
});
test('one badge identifies value structure, another identifies review state',()=>{
 assert.match(review,/<Badge variant="outline">\{roleNames\[role\]\}<\/Badge>/);
 assert.match(review,/<Badge variant=\{reviewLabel==='Confirmada por el usuario'/);
 assert.match(review,/pendientes de validación o aclaración/);
 assert.match(review,/counted.filter\(x=>!x.needsReview\).length/);
});
