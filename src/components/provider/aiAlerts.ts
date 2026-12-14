// GMAIL-IA-03F: rules of the "Por evaluar" tab. Pure functions; the database re-checks everything.

export const intentLabels: Record<string, string> = {
  quote_request: 'Solicitud de cotización',
  follow_up: 'Seguimiento',
  adjustment: 'Ajuste de cotización',
  quoted: 'Cotización enviada',
  operational: 'Coordinación operativa',
  award: 'Adjudicación',
  promotion: 'Publicidad',
  spam: 'Correo no deseado',
  other: 'Sin relación comercial',
  ambiguous: 'Ambiguo',
};

const reasonLabels: Record<string, string> = {
  automation_disabled: 'La creación automática está apagada',
  pilot_not_started: 'El piloto de creación automática no está iniciado',
  pilot_stopped: 'El piloto de creación automática está detenido',
  pilot_expired: 'El piloto de creación automática venció',
  pilot_daily_limit: 'Se alcanzó el límite diario del piloto',
  pilot_total_limit: 'Se alcanzó el límite total del piloto',
  pilot_dismissed_sender: 'Remitente descartado antes: requiere una persona',
  ambiguous: 'El mensaje es ambiguo',
  commercial_evidence_not_clear: 'La evidencia comercial no es clara',
  unverified_exclusion: 'Parece irrelevante, pero no se pudo confirmar',
  unverified_or_incomplete_evidence: 'La evidencia no se pudo verificar',
  evidence_not_from_message: 'La evidencia no pertenece a este mensaje',
  conflicting_match: 'Coincide con más de una oportunidad',
  commercial_conflict_or_unmatched_quote: 'Contradicción comercial o cotización sin solicitud',
  unauthenticated_sender: 'No se pudo autenticar al remitente',
  unverified_sender: 'El remitente no está vinculado a esa solicitud',
  internal_sender: 'Remitente interno',
  possible_duplicate: 'Posible duplicado',
  duplicate_without_unique_match: 'Posible duplicado sin coincidencia única',
  not_a_new_request: 'No es una solicitud nueva',
  unmatched_commercial_event: 'Evento comercial sin oportunidad asociada',
  no_unique_match: 'No hay una oportunidad única',
  matched_discarded: 'Coincide con una oportunidad descartada',
  exclusion_matches_opportunity: 'Parece irrelevante, pero pertenece a una oportunidad',
  retries_exhausted: 'No se pudo analizar tras varios intentos',
  recovered_from_exclusion: 'Recuperado de los correos excluidos',
  attachment_unread: 'Depende de un adjunto no analizado',
  evidence_from_quoted_text: 'La evidencia viene del historial citado',
  verified_new_request: 'Solicitud nueva y explícita',
  new_intent_in_thread: 'Nueva solicitud posible en una conversación ya registrada',
  verified_noncommercial: 'Publicidad, oferta o mensaje sin relación comercial',
  confirmed_spam: 'Gmail lo marcó como correo no deseado',
};
export const reasonLabel = (reason: string) => reasonLabels[reason] ?? 'Requiere revisión';

export type AiAlert = {
  id: string;
  reason: string;
  evidence: { excerpt?: string }[] | null;
  candidate_opportunity_ids: string[] | null;
  created_at: string;
  subject: string | null;
  sender_email: string | null;
  received_at: string | null;
  snippet: string | null;
  intent: string | null;
  thread_id?: string;
  messages?: import('./conversation').ConversationMessage[];
};

/** Advertising and unrelated mail stays out of the default list. It is never deleted. */
export const isLikelyIrrelevant = (alert: Pick<AiAlert, 'intent' | 'reason' | 'messages'>) =>
  alert.reason === 'unverified_exclusion' && ['promotion', 'spam', 'other'].includes(alert.intent ?? '')
  // A later message that is not advertising brings the conversation back to the main list.
  && (alert.messages ?? []).every((m) => ['promotion', 'spam', 'other'].includes(m.intent ?? ''));

/** When the conversation last moved: new replies surface an open alert again. */
export const lastActivity = (alert: Pick<AiAlert, 'messages' | 'received_at' | 'created_at'>) =>
  alert.messages?.[alert.messages.length - 1]?.received_at ?? alert.received_at ?? alert.created_at;

export type Action = 'create' | 'link' | 'dismiss';
export type Draft = { action: Action; intent: string; reason: string; opportunity: string };

const allowed: Record<Action, string[]> = {
  create: ['quote_request', 'follow_up', 'adjustment'],
  link: ['quote_request', 'follow_up', 'adjustment', 'quoted', 'operational', 'award', 'other'],
  dismiss: ['quote_request', 'follow_up', 'adjustment', 'quoted', 'operational', 'award', 'promotion', 'spam', 'other'],
};
export const intentsFor = (action: Action) => allowed[action];

/** The model's proposal when it is valid for the action; otherwise the person must choose. */
export const defaultIntent = (action: Action, proposed: string | null) =>
  proposed && allowed[action].includes(proposed) ? proposed : '';

export function draftProblem(draft: Draft): string | null {
  if (!allowed[draft.action].includes(draft.intent)) return 'Elige la clasificación correcta.';
  if (draft.action === 'link' && !draft.opportunity) return 'Elige la oportunidad a vincular.';
  const length = draft.reason.trim().length;
  if (length < 3 || length > 500) return 'Escribe el motivo de tu decisión (entre 3 y 500 caracteres).';
  return null;
}

export type Exclusion = {
  id: string; reason: string; intent: string | null; created_at: string;
  subject: string | null; sender_email: string | null; received_at: string | null; snippet: string | null;
};

export const outcomeMessages: Record<string, string> = {
  resolved: 'Decisión registrada.',
  unchanged: 'Esta decisión ya estaba registrada.',
  already_resolved: 'Otra persona ya resolvió esta alerta. No se cambió nada.',
  opportunity_exists: 'Ya existe una oportunidad para esta conversación. Usa «Vincular».',
};
