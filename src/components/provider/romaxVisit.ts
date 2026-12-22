// VISIT-01: "does this request need a technical visit?". Pure rules: no Gmail, no AI model, no network, no writes.
// The suggestion is calculated on screen from text the system already stores (subject, stored excerpt, human-reviewed
// summary), so it costs nothing per mail and also works for mail that was classified before this existed.
// It is only a suggestion: it never blocks a quotation and never schedules anything. A person decides.
import { normalize } from './romaxRequestList.ts';

export const VISIT_RULES_VERSION = 'visit-rules-1';

export type VisitSuggestionValue = 'required' | 'probably_not' | 'undefined';
export type VisitDecisionValue = 'required' | 'not_required' | 'undefined';
export type VisitSource = 'subject' | 'snippet' | 'review';
export type VisitMissingCode = 'no_text' | 'short_text' | 'attachments_unread' | 'attachments_unregistered' | 'conditional';
export type VisitSuggestion = {
  value: VisitSuggestionValue;
  /** One short sentence in Spanish, shown to the person. */
  reason: string;
  /** Sentences copied as written in the mail (or in the reviewed summary). */
  evidence: { source: VisitSource; excerpt: string }[];
  /** What is missing for a firm answer. Always shown, also when the suggestion is firm. */
  missing: { code: VisitMissingCode; text: string }[];
  rule: string;
  rulesVersion: string;
};
export type VisitInput = {
  subject?: string | null;
  snippet?: string | null;
  /** Fields of the human-reviewed snapshot. Optional. */
  review?: { title?: string | null; summary?: string | null; scope?: string | null; restrictions?: string | null } | null;
  /** Documents linked to the request. The system does not read their content. */
  attachments?: number;
};

export const suggestionLabels: Record<VisitSuggestionValue, string> = {
  required: 'Requiere visita', probably_not: 'Probablemente no requiere visita', undefined: 'Por definir',
};
export const decisionLabels: Record<VisitDecisionValue, string> = {
  required: 'Requiere visita', not_required: 'No requiere visita', undefined: 'Por definir',
};
export const DECISIONS: VisitDecisionValue[] = ['required', 'not_required', 'undefined'];

// A person says "no visit". Checked first, per sentence, so "no requiere visita" is never read as "requiere visita".
const NOT_REQUIRED = [
  /\b(no|sin)\s+(se\s+)?(requiere|requieren|necesita|necesitan|precisa|hace falta|habra|habria|realizara|realizaran|programara)\w*\s+(de\s+)?(una\s+|la\s+|ninguna\s+)?visita/,
  /\bsin\s+(la\s+|una\s+)?(necesidad\s+de\s+)?visita/,
  /\bno\s+(es\s+|sera\s+)?(necesari[oa]|obligatori[oa]|indispensable)\s+(realizar\s+|hacer\s+)?(la\s+|una\s+)?visita/,
  /\bvisita\s+(tecnica\s+)?(no\s+(es\s+)?(necesari|obligatori|requerid)|innecesaria)/,
  /\bno\s+(es\s+necesario\s+)?(visitar|acudir)\b/,
];
// "If needed a visit": the mail itself is not sure, so neither is the suggestion.
const CONDITIONAL = /\b(de ser necesari[oa]|de requerirse|si fuera(n)? necesari|si fuese(n)? necesari|si es necesari|si se requiere|si requieren|si lo requieren|en caso (sea|de ser|se requiera) necesari|en caso de requerirse|de ser requerid)/;
const REQUIRED = [
  /\bvisita\s+(tecnica|presencial|previa|de\s+(obra|campo|reconocimiento|inspeccion|verificacion|levantamiento)|a\s+(la\s+|el\s+|nuestra\s+|nuestro\s+)?(sede|local|tienda|obra|planta|oficina|instalacion(es)?|sitio|agencia|almacen|campo))/,
  /\b(agendar|programar|coordinar|realizar|efectuar|solicitamos|solicito|requerimos|requiere|requieren|necesitamos|necesita|favor de|favor)\b.{0,50}\bvisita\b/,
  /\b(levantamiento|reconocimiento|inspeccion|verificacion|medicion|mediciones|toma de medidas)\b.{0,40}\b(en\s+)?(sitio|campo|obra|el lugar|el local|la sede|terreno|planta)/,
  /\b(inspeccion|revision)\s+(tecnica|presencial|previa)\b/,
  /\b(acudir|acuda|acudan|asistir|asistan|apersonar)\w*\b.{0,40}\b(local|sede|sitio|tienda|obra|planta|oficina|instalaciones)/,
  /\b(conocer|ver)\s+(el\s+)?(sitio|lugar|local|estado actual)\s+(antes|para\s+cotizar)/,
];
// A plain order for supplies with quantities. Never "cambio" or "instalacion": those are work on site.
const SUPPLY = /\b(suministro|provision|venta|compra|adquisicion|reposicion)\s+de\b|\bsolo\s+(el\s+)?(material|materiales|suministro|equipos?)\b|\bprecio\s+(de|del|por)\b|\bcotizar\s+(los\s+)?(siguientes\s+)?(materiales|equipos|repuestos|insumos)\b/;
const QUANTITY = /\b\d+([.,]\d+)?\s*(und|unid|unidades|u|pza|pzas|piezas|m2|m3|ml|m|kg|lt|litros|galones|juegos|rollos|puntos|cajas|bolsas)\b|\bmetrado\b|\bcantidad(es)?\b/;
const ONSITE = /\b(instalacion|instalar|montaje|mantenimiento|reparacion|reparar|obra|trabajos?\s+en|servicio de|pintado|impermeabiliz|fumigacion|limpieza)\b/;
const ATTACHMENT_CUE = /\badjunt|\b(se anexa|anexamos)\b|\b(ver|revisar|segun|en el) (el |la )?(pdf|documento|archivo|excel|plano)|\bterminos de referencia\b|\btdr\b|\bbases del\b/;

const MAX_EXCERPT = 240;
const sentences = (text: string) => text.split(/(?<=[.!?;])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const clip = (s: string) => (s.length > MAX_EXCERPT ? s.slice(0, MAX_EXCERPT - 1).trimEnd() + '…' : s);

type Piece = { source: VisitSource; text: string };
function pieces(i: VisitInput): Piece[] {
  const out: Piece[] = [];
  if (i.subject?.trim()) out.push({ source: 'subject', text: i.subject.trim() });
  if (i.snippet?.trim()) out.push({ source: 'snippet', text: i.snippet.trim() });
  for (const t of [i.review?.title, i.review?.summary, i.review?.scope, i.review?.restrictions]) if (t?.trim()) out.push({ source: 'review', text: t.trim() });
  return out;
}

/**
 * Order of precedence: explicit "no visit" wins over nothing, an explicit "visit" wins over an implicit hint,
 * and when the mail says both, or only "if needed", the answer is "to be defined" and a person reads it.
 */
export function suggestVisit(input: VisitInput): VisitSuggestion {
  const attachments = Math.max(0, input.attachments ?? 0);
  const all = pieces(input);
  const missing: VisitSuggestion['missing'] = [];
  const base = { rulesVersion: VISIT_RULES_VERSION };
  const whole = all.map((p) => p.text).join('\n');
  const words = whole.split(/\s+/).filter(Boolean).length;

  if (!all.length) missing.push({ code: 'no_text', text: 'No hay texto del correo guardado para revisar.' });
  else if (words < 15) missing.push({ code: 'short_text', text: 'El texto guardado es muy corto: puede no incluir todo el pedido.' });
  if (attachments > 0) missing.push({ code: 'attachments_unread', text: attachments === 1 ? 'Hay 1 adjunto que el sistema aún no lee: puede cambiar la respuesta.' : `Hay ${attachments} adjuntos que el sistema aún no lee: pueden cambiar la respuesta.` });
  else if (ATTACHMENT_CUE.test(normalize(whole))) missing.push({ code: 'attachments_unregistered', text: 'El correo menciona adjuntos que todavía no están registrados ni leídos.' });

  const hits = { required: [] as { source: VisitSource; excerpt: string }[], none: [] as { source: VisitSource; excerpt: string }[], conditional: [] as { source: VisitSource; excerpt: string }[] };
  for (const p of all) {
    for (const s of sentences(p.text)) {
      const f = normalize(s);
      if (!/visit|inspecc|levantamiento|reconocimiento|medicion|toma de medidas|acud|asist|apersonar|conocer|ver el/.test(f)) continue;
      const item = { source: p.source, excerpt: clip(s) };
      if (NOT_REQUIRED.some((r) => r.test(f))) hits.none.push(item);
      else if (REQUIRED.some((r) => r.test(f))) (CONDITIONAL.test(f) ? hits.conditional : hits.required).push(item);
    }
  }
  const uniq = (xs: { source: VisitSource; excerpt: string }[]) => xs.filter((x, n) => xs.findIndex((y) => y.excerpt === x.excerpt) === n).slice(0, 3);

  if (hits.required.length && hits.none.length) {
    return { ...base, value: 'undefined', rule: 'contradiction', missing, evidence: uniq([...hits.required, ...hits.none]),
      reason: 'El correo menciona una visita y también que no se necesita: una persona debe aclararlo.' };
  }
  if (hits.required.length) {
    return { ...base, value: 'required', rule: 'explicit_visit', missing, evidence: uniq(hits.required),
      reason: 'El correo pide o menciona una visita técnica, inspección o levantamiento en sitio.' };
  }
  if (hits.none.length) {
    return { ...base, value: 'probably_not', rule: 'explicit_no_visit', missing, evidence: uniq(hits.none),
      reason: 'El correo indica que no se necesita visita.' };
  }
  if (hits.conditional.length) {
    missing.push({ code: 'conditional', text: 'El correo habla de una visita solo "si fuera necesario".' });
    return { ...base, value: 'undefined', rule: 'conditional_visit', missing, evidence: uniq(hits.conditional),
      reason: 'La visita se menciona solo como posible: falta saber si finalmente se necesita.' };
  }

  // No word about visits. An implicit "probably not" needs a complete text, no unread documents and no work on site.
  const f = normalize(whole);
  if (!missing.length && SUPPLY.test(f) && QUANTITY.test(f) && !ONSITE.test(f)) {
    const line = all.flatMap((p) => sentences(p.text).map((s) => ({ source: p.source, excerpt: clip(s) }))).find((x) => SUPPLY.test(normalize(x.excerpt)));
    return { ...base, value: 'probably_not', rule: 'supply_with_quantities', missing, evidence: line ? [line] : [],
      reason: 'Parece un pedido de suministro con cantidades y sin trabajos en sitio; el correo no menciona visita.' };
  }
  return { ...base, value: 'undefined', rule: missing.length ? 'insufficient_information' : 'no_visit_signal', missing, evidence: [],
    reason: missing.length ? 'Falta información para sugerir: ' + missing.map((m) => m.text.replace(/\.$/, '').toLowerCase()).join('; ') + '.'
      : 'El correo no dice si se necesita una visita.' };
}

export type VisitDecision = {
  opportunity_id: string; revision: number; decision: VisitDecisionValue; suggested: VisitSuggestionValue; rules_version: string;
  agreed: boolean; reason: string; actor_name: string; created_at: string;
};
export type VisitEffective = { bucket: VisitDecisionValue; byPerson: boolean };
/** What the list shows and filters by: the person's last decision, else the suggestion. */
export function effectiveVisit(s: VisitSuggestion, d?: VisitDecision | null): VisitEffective {
  if (d) return { bucket: d.decision, byPerson: true };
  return { bucket: s.value === 'probably_not' ? 'not_required' : s.value, byPerson: false };
}
/** The decision that matches the suggestion, used by the "confirm" button. */
export const agreesWith = (s: VisitSuggestionValue, d: VisitDecisionValue) =>
  (s === 'required' && d === 'required') || (s === 'probably_not' && d === 'not_required') || (s === 'undefined' && d === 'undefined');
export const confirmValue = (s: VisitSuggestionValue): VisitDecisionValue => s === 'probably_not' ? 'not_required' : s;

export const VISIT_FILTERS = ['all', 'required', 'not_required', 'undefined', 'to_confirm', 'decided', 'corrected'] as const;
export type VisitFilter = typeof VISIT_FILTERS[number];
export const visitFilterLabels: Record<VisitFilter, string> = {
  all: 'Todas', required: 'Requiere visita', not_required: 'No requiere (o probablemente no)', undefined: 'Por definir',
  to_confirm: 'Sugerencia sin confirmar', decided: 'Decididas por una persona', corrected: 'Corregidas por una persona',
};
export function matchesVisit(s: VisitSuggestion, d: VisitDecision | null | undefined, filter: VisitFilter): boolean {
  const e = effectiveVisit(s, d);
  switch (filter) {
    case 'all': return true;
    case 'required': case 'not_required': case 'undefined': return e.bucket === filter;
    // Waiting for a person, and the system has something to say.
    case 'to_confirm': return !d && s.value !== 'undefined';
    case 'decided': return !!d;
    case 'corrected': return !!d && !d.agreed;
  }
}
export const visitBadgeText = (s: VisitSuggestion, d?: VisitDecision | null) =>
  d ? decisionLabels[d.decision] + ' · decidido por ' + d.actor_name : suggestionLabels[s.value] + ' · sugerida';
