// VISIT-01. Synthetic mail only: invented companies, no real client, supplier or person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agreesWith, confirmValue, effectiveVisit, matchesVisit, suggestVisit, VISIT_FILTERS, type VisitDecision, type VisitInput } from '../src/components/provider/romaxVisit.ts';

const long = ' Quedamos atentos a su respuesta y agradecemos de antemano la atención brindada a esta solicitud de cotización.';
const s = (patch: VisitInput) => suggestVisit(patch);

test('an explicit request for a technical visit requires one, with the sentence as evidence', () => {
  const r = s({ subject: 'Cotización - mantenimiento tienda Demo', snippet: 'Estimados, solicitamos una visita técnica a la tienda para evaluar el cambio del sistema.' + long });
  assert.equal(r.value, 'required');
  assert.equal(r.rule, 'explicit_visit');
  assert.match(r.evidence[0].excerpt, /visita técnica/);
  assert.equal(r.evidence[0].source, 'snippet');
  assert.deepEqual(r.missing, []);
});

test('other ways of asking for a visit on site', () => {
  for (const text of [
    'Necesitamos coordinar una visita a la sede para ver el estado actual de los equipos.' + long,
    'Se requiere levantamiento en sitio antes de enviar la propuesta económica.' + long,
    'Favor programar inspección técnica del local durante la semana.' + long,
    'Pueden acudir al local de Surco para conocer el lugar antes de cotizar.' + long,
    'VISITA TÉCNICA obligatoria el martes a las 10:00 en nuestra planta.' + long,
  ]) assert.equal(s({ snippet: text }).value, 'required', text);
});

test('"no visit" is never read as "visit"', () => {
  for (const text of [
    'No requiere visita técnica, los planos y cantidades están en el mensaje.',
    'Para esta solicitud no se requiere una visita.',
    'La visita no es necesaria; se trata de reponer equipos iguales.',
    'Sin visita técnica, solo necesitamos el precio.',
    'No es necesario realizar la visita.',
  ]) {
    const r = s({ snippet: text + long });
    assert.equal(r.value, 'probably_not', text);
    assert.equal(r.rule, 'explicit_no_visit');
  }
});

test('a mail that says both, or only "if needed", is left to define', () => {
  const both = s({ snippet: 'Solicitamos visita técnica el lunes. Para el segundo local no se requiere visita.' + long });
  assert.equal(both.value, 'undefined');
  assert.equal(both.rule, 'contradiction');
  assert.equal(both.evidence.length, 2);
  const maybe = s({ snippet: 'De ser necesaria una visita técnica, la coordinaremos con su equipo.' + long });
  assert.equal(maybe.value, 'undefined');
  assert.equal(maybe.rule, 'conditional_visit');
  assert.ok(maybe.missing.some((m) => m.code === 'conditional'));
});

test('without information it says so, and it does not guess', () => {
  const empty = s({});
  assert.equal(empty.value, 'undefined');
  assert.ok(empty.missing.some((m) => m.code === 'no_text'));
  const short = s({ subject: 'Cotización urgente', snippet: 'Favor cotizar.' });
  assert.equal(short.value, 'undefined');
  assert.ok(short.missing.some((m) => m.code === 'short_text'));
  assert.match(short.reason, /Falta información/);
  const plain = s({ snippet: 'Buenos días, necesitamos cotizar el mantenimiento preventivo de las bombas de agua del edificio durante el próximo trimestre del año.' });
  assert.equal(plain.value, 'undefined');
  assert.equal(plain.rule, 'no_visit_signal');
});

test('an unread attachment is always reported, and blocks an implicit "probably not"', () => {
  const supply = 'Buenos días, requerimos el suministro de 20 unidades de luminarias LED de 18W para reposición en almacén, entrega en Lima.' + long;
  assert.equal(s({ snippet: supply }).value, 'probably_not');
  assert.equal(s({ snippet: supply }).rule, 'supply_with_quantities');
  const withFile = s({ snippet: supply, attachments: 2 });
  assert.equal(withFile.value, 'undefined');
  assert.ok(withFile.missing.some((m) => m.code === 'attachments_unread' && /2 adjuntos/.test(m.text)));
  // An explicit sentence still counts, but the person is told the file may change the answer.
  const explicit = s({ snippet: 'Solicitamos visita técnica a la sede.' + long, attachments: 1 });
  assert.equal(explicit.value, 'required');
  assert.ok(explicit.missing.some((m) => m.code === 'attachments_unread'));
  const mentioned = s({ snippet: 'Adjuntamos los términos de referencia para su revisión y cotización del servicio en nuestras sedes.' + long });
  assert.equal(mentioned.value, 'undefined');
  assert.ok(mentioned.missing.some((m) => m.code === 'attachments_unregistered'));
});

test('work on site is never an implicit "no visit"', () => {
  const r = s({ snippet: 'Compra de 10 unidades de luminarias, con instalación y mantenimiento en nuestra oficina principal de Lima.' + long });
  assert.notEqual(r.value, 'probably_not');
});

test('the reviewed summary counts as evidence, and the subject too', () => {
  const r = s({ subject: 'RV: Visita técnica sede Norte', snippet: null, review: { summary: null, scope: 'Cambio de luminarias en la sede norte, tres pisos, con dos turnos de trabajo por semana.' } });
  assert.equal(r.value, 'required');
  assert.equal(r.evidence[0].source, 'subject');
  const fromReview = s({ snippet: 'Buenos días, quedamos a la espera de su propuesta.', review: { summary: 'El cliente pide levantamiento en sitio del tablero general.', scope: null } });
  assert.equal(fromReview.value, 'required');
  assert.equal(fromReview.evidence[0].source, 'review');
});

test('evidence is copied as written and kept short', () => {
  const text = 'Solicitamos visita técnica ' + 'x'.repeat(400);
  const r = s({ snippet: text });
  assert.ok(r.evidence[0].excerpt.length <= 240);
  assert.ok(text.startsWith(r.evidence[0].excerpt.replace(/…$/, '')));
});

test('a person decision wins, and the filters follow it', () => {
  const required = s({ snippet: 'Solicitamos visita técnica a la sede.' + long });
  const undef = s({ snippet: 'Favor cotizar.' });
  const none = s({ snippet: 'No requiere visita.' + long });
  const decision = (patch: Partial<VisitDecision>): VisitDecision => ({ opportunity_id: 'o', revision: 1, decision: 'required', suggested: 'required', rules_version: 'x', agreed: true, reason: '', actor_name: 'Ana Prueba', created_at: '2027-01-11T15:00:00Z', ...patch });
  assert.deepEqual(effectiveVisit(required), { bucket: 'required', byPerson: false });
  assert.deepEqual(effectiveVisit(none), { bucket: 'not_required', byPerson: false });
  assert.deepEqual(effectiveVisit(required, decision({ decision: 'not_required', agreed: false })), { bucket: 'not_required', byPerson: true });
  assert.equal(confirmValue('probably_not'), 'not_required');
  assert.equal(agreesWith('probably_not', 'not_required'), true);
  assert.equal(agreesWith('required', 'not_required'), false);
  const m = (suggestion: typeof required, d: VisitDecision | null, f: (typeof VISIT_FILTERS)[number]) => matchesVisit(suggestion, d, f);
  assert.equal(m(required, null, 'to_confirm'), true);
  assert.equal(m(undef, null, 'to_confirm'), false, 'nothing to confirm when the system has no suggestion');
  assert.equal(m(required, decision({}), 'to_confirm'), false);
  assert.equal(m(required, decision({}), 'decided'), true);
  assert.equal(m(required, decision({ decision: 'undefined', agreed: false }), 'corrected'), true);
  assert.equal(m(required, decision({}), 'corrected'), false);
  assert.equal(m(none, null, 'not_required'), true);
  assert.equal(m(undef, null, 'undefined'), true);
  assert.equal(m(required, decision({ decision: 'undefined', agreed: false }), 'required'), false);
  for (const f of VISIT_FILTERS) assert.equal(m(required, null, f) || f !== 'all', true);
});
