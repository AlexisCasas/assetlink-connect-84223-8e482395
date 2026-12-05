import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const migration=readFileSync(new URL('../supabase/migrations/20261205230900_romax_hist01_sales_and_line_reviews.sql',import.meta.url),'utf8');
const review=readFileSync(new URL('../src/components/provider/HistoricalQuoteReviewPanel.tsx',import.meta.url),'utf8');
const history=readFileSync(new URL('../src/components/provider/CommercialQuoteHistoryView.tsx',import.meta.url),'utf8');
test('business sale attestation is independent from document values',()=>{
 assert.match(migration,/CREATE TABLE public.commercial_quote_sale_confirmations/);
 assert.match(migration,/sale_status text NOT NULL DEFAULT 'confirmed_sale'/);
 assert.match(migration,/count\(\*\).*import_batch IS NOT NULL\) <> 25/s);
 assert.match(migration,/ON CONFLICT \(organization_id,history_id\) DO NOTHING/);
 assert.doesNotMatch(migration,/UPDATE public.commercial_quote_history\b/);
 assert.match(history,/Venta confirmada · ROMAX/);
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
