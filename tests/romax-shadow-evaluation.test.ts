import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { criterionText, errorText, intentLabels, intentName, percent, suggestedCreate, usd } from '../src/components/provider/shadowEvaluation.ts';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('every intent the server accepts has a Spanish label', () => {
  const sql = read('supabase/migrations/20261211170904_romax_ai_shadow_evaluation.sql');
  const accepted = sql.match(/intent text not null check \(intent in \(([^)]*)\)/)![1].split(',').map((s) => s.trim().replaceAll("'", ''));
  assert.deepEqual(Object.keys(intentLabels).sort(), accepted.sort());
  assert.equal(intentName(null), 'Sin respuesta');
});

test('only a new request is preselected as creating an opportunity', () => {
  assert.deepEqual(Object.keys(intentLabels).filter(suggestedCreate), ['quote_request']);
});

test('figures read in plain Spanish', () => {
  assert.equal(percent(0.9512), '95.1 %');
  assert.equal(percent(null), 'Sin datos');
  assert.equal(usd(0.000829), 'USD 0.000829');
  assert.deepEqual(criterionText({ key: 'discarded_requests', target: 0, value: 0 }), { value: '0', target: 'ninguna' });
  assert.equal(criterionText({ key: 'budget_usd', target: 2, value: 0 }).target, 'máximo USD 2.00');
  assert.match(errorText('cualquier_cosa'), /No se pudo/);
});

test('the labelling screen cannot read predictions on its own', () => {
  const panel = read('src/components/provider/ShadowEvaluationPanel.tsx');
  // Everything goes through the server function, which enforces blind labelling.
  assert.doesNotMatch(panel, /\.from\(/);
  assert.doesNotMatch(panel, /romax_ai_shadow_/);
});

test('the evaluation stays owner-only, flagged and out of the main navigation', () => {
  const view = read('src/components/provider/OpportunitiesView.tsx');
  assert.match(view, /VITE_ROMAX_AI_EVALUATION_ENABLED==='true'/);
  assert.equal(view.match(/gmailAllowed&&shadowEnabled&&/g)?.length, 1);
  assert.doesNotMatch(view, /TabsTrigger value="evaluation"/);
});

test('the shadow function cannot reach the commercial action engine', () => {
  for (const file of ['handler.ts', 'classify.ts', 'sample.ts', 'index.ts', 'metrics.ts', 'mask.ts']) {
    const source = read('supabase/functions/romax-gmail-ai-shadow/' + file);
    assert.doesNotMatch(source, /ai-worker|romax_opportunities|romax_gmail_ai_|console\./, file);
  }
});
