import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const ui=readFileSync('src/components/provider/ExtractionReview.tsx','utf8');
const sql=readFileSync('supabase/migrations/20261128224733_romax_r3_gmail_4e4c_proposal_review.sql','utf8');
test('review supports optional observations, partial acknowledgement and locks concurrent submits',()=>{assert.match(ui,/reason\.trim\(\)\|\|null/);assert.match(ui,/job\.status==='partial'&&!ack/);assert.match(ui,/sending\.current/);});
test('authenticated actor and immutable audit boundary',()=>{assert.match(sql,/actor uuid:=auth\.uid\(\)/);assert.match(sql,/p_doc.*p_generation/s);assert.match(sql,/p_reason,p_partial_ack/);assert.match(sql,/REVOKE ALL ON FUNCTION public\.romax_extract_review\(/);});

test('extraction flag requires explicit true',()=>{const view=readFileSync('src/components/provider/OpportunitiesView.tsx','utf8');assert.match(view,/VITE_ROMAX_EXTRACTION_REVIEW_ENABLED==='true'/);});

test('Gmail commercial view and safe entity decoding',()=>{
  const source=readFileSync('src/components/provider/GmailConnectionPanel.tsx','utf8');
  const start=source.indexOf('const commercialCategories =');
  const end=source.indexOf('type Preview =',start);
  assert.ok(start>=0&&end>start);
  assert.ok(source.includes("useState('commercial')"));
  assert.ok(source.includes('matchesCategory(c,filter)'));
  assert.ok(source.includes('{decodeMailText(c.snippet)}'));
  assert.ok(!source.includes('dangerouslySetInnerHTML'));
  assert.ok(source.includes('value="excluded"'));
});
