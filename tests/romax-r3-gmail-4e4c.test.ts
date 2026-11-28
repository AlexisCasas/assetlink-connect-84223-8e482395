import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const ui=readFileSync('src/components/provider/ExtractionReview.tsx','utf8');
const sql=readFileSync('supabase/migrations/20261128224733_romax_r3_gmail_4e4c_proposal_review.sql','utf8');
test('review requires reason and partial acknowledgement and locks concurrent submits',()=>{assert.match(ui,/!reason\.trim\(\)/);assert.match(ui,/job\.status==='partial'&&!ack/);assert.match(ui,/sending\.current/);});
test('authenticated actor and immutable audit boundary',()=>{assert.match(sql,/actor uuid:=auth\.uid\(\)/);assert.match(sql,/p_doc.*p_generation/s);assert.match(sql,/p_reason,p_partial_ack/);assert.match(sql,/REVOKE ALL ON FUNCTION public\.romax_extract_review\(/);});

test('extraction flag requires explicit true',()=>{const view=readFileSync('src/components/provider/OpportunitiesView.tsx','utf8');assert.match(view,/VITE_ROMAX_EXTRACTION_REVIEW_ENABLED==='true'/);});
