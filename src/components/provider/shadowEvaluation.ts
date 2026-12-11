// Texts and small rules of the AI evaluation screen. No React, so it can be tested with Node.
export const intentLabels: Record<string, string> = {
  quote_request: 'Solicitud de cotización nueva',
  follow_up: 'Seguimiento de una solicitud',
  adjustment: 'Ajuste de precio, alcance o plazo',
  quoted: 'Cotización enviada por ROMAX',
  operational: 'Coordinación operativa o facturación',
  award: 'Adjudicación u orden de compra',
  promotion: 'Publicidad o promoción',
  spam: 'Correo basura',
  other: 'Otro, sin relación comercial',
  ambiguous: 'No queda claro',
  not_evaluable: 'No se puede evaluar',
};
const extraLabels: Record<string, string> = { review: 'Revisión humana', sin_modelo: 'Resuelto sin IA', invalida: 'Respuesta inválida' };
export const intentName = (value: string | null) => value === null ? 'Sin respuesta' : intentLabels[value] ?? extraLabels[value] ?? value;
export const kindLabels = { pilot: 'Piloto (30 correos)', evaluation: 'Evaluación (300 correos)' } as const;
export const statusLabels = { sampling: 'Preparando muestra', labeling: 'En etiquetado', review: 'Resultados en revisión', closed: 'Cerrada' } as const;
export const actionLabels: Record<string, string> = { create: 'Crearía una oportunidad', link: 'Vincularía a una existente', alert: 'Pediría revisión humana', exclude: 'Descartaría' };

/** Only a new request normally opens an opportunity; the person can still change it. */
export const suggestedCreate = (intent: string) => intent === 'quote_request';

export const percent = (value: number | null) => value === null ? 'Sin datos' : `${(value * 100).toFixed(1)} %`;
export const usd = (value: number) => `USD ${value.toFixed(value < 0.01 && value > 0 ? 6 : 2)}`;

export const criterionLabels: Record<string, string> = {
  recall: 'Solicitudes reales detectadas (recall)',
  precision: 'Aciertos al marcar una solicitud (precisión)',
  discarded_requests: 'Solicitudes reales que se descartarían',
  valid_responses: 'Respuestas válidas de la IA',
  budget_usd: 'Gasto de la evaluación',
};
export function criterionText(c: { key: string; target: number; value: number | null }) {
  if (c.key === 'discarded_requests') return { value: String(c.value ?? 'Sin datos'), target: 'ninguna' };
  if (c.key === 'budget_usd') return { value: usd(c.value ?? 0), target: `máximo ${usd(c.target)}` };
  return { value: percent(c.value), target: `al menos ${percent(c.target)}` };
}
export const verdictLabels = { cumple: 'Cumple los criterios', no_cumple: 'No cumple los criterios', no_concluyente: 'Todavía no es concluyente' } as const;

const errors: Record<string, string> = {
  disabled: 'La evaluación está desactivada en el servidor.',
  privacy_review_required: 'El envío a IA está bloqueado hasta autorizar y revisar el contenido enmascarado.',
  privacy_content_changed: 'El contenido cambió desde la revisión. Vuelve a cargar y revisar la muestra antes de enviar.',
  unauthorized: 'Tu sesión venció. Vuelve a iniciar sesión.',
  forbidden: 'No tienes permiso para esta evaluación.',
  not_configured: 'Falta configuración en el servidor.',
  not_connected: 'La cuenta de Gmail no está conectada.',
  google_authorization: 'Google rechazó la conexión. Vuelve a conectar Gmail.',
  gmail: 'Gmail no respondió. Inténtalo de nuevo.',
  invalid_state: 'La evaluación cambió de estado. Actualiza la pantalla.',
  labels_pending: 'Todavía faltan correos por etiquetar.',
  pool_changed: 'Los correos del rango cambiaron. Crea una evaluación nueva.',
  window_too_large: 'El rango tiene demasiados correos. Elige uno más corto.',
  model_changed: 'La configuración de IA cambió desde que se creó la evaluación. Crea una nueva.',
  invalid_request: 'Revisa los datos. El rango debe terminar antes de hoy y durar menos de 400 días.',
};
export const errorText = (code: string) => errors[code] ?? 'No se pudo completar la operación. Inténtalo de nuevo.';
export const pauseText: Record<string, string> = {
  budget: 'Se alcanzó el presupuesto de USD 2.', auth: 'El proveedor de IA rechazó la clave.', billing: 'El proveedor de IA reporta un problema de cobro.',
  rate_limit: 'El proveedor de IA pidió esperar. Continúa en unos minutos.', endpoint_or_model: 'El modelo de IA configurado no está disponible.',
};


// Local, conservative triage of already masked content. No network or persistence.
// A warning is a reason to inspect individually, not evidence of a privacy violation.
export type PrivacyMail = { complete: boolean; review_digest: string; messages: { subject: string; body: string; is_target: boolean }[] };
export function privacyWarnings(mail: PrivacyMail): string[] {
  const text = mail.messages.map(m => m.subject + '\n' + m.body).join('\n')
    .replace(/\b(?:SC|OC|RMX|TK)[- ]\d+(?:-\d+){1,4}\b/gi, ' ');
  const warnings: string[] = [];
  if (!mail.complete) warnings.push('Conversación limitada');
  if (!mail.messages.some(m => m.is_target)) warnings.push('Mensaje objetivo ausente');
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text)) warnings.push('Posible correo electrónico');
  if (/(?<![\d-])(?:\+51[ .-]?)?9\d{2}[ .-]?\d{3}[ .-]?\d{3}(?![\d-])/.test(text)) warnings.push('Posible teléfono');
  if (/(?<![\d-])\d{8}(?![\d-])/.test(text)) warnings.push('Posible documento o referencia numérica');
  if (/\b(?:km\.?|nro\.?|n[°º])\s*\d+(?:[.,]\d+)?/i.test(text) && /\b(?:av(?:enida)?\.?|carretera|calle|jir[oó]n|panamericana)\b/i.test(text)) warnings.push('Posible dirección');
  if (/(?:^|\n)\s*(?:contacto|atenci[oó]n|de|from|para|to|cc)\s*:\s*[\p{L}][\p{L}'’-]+[ \t]+[\p{L}][\p{L}'’-]+/iu.test(text) || /\b[\p{L}][\p{L}'’-]+\s+\[persona\]/u.test(text)) warnings.push('Posible nombre residual');
  return warnings;
}
export function canBulkReview(mail: PrivacyMail | undefined): boolean {
  return !!mail && /^[0-9a-f]{64}$/.test(mail.review_digest) && mail.messages.length > 0 && privacyWarnings(mail).length === 0;
}
export function bulkReviewIds(ids: string[], opened: string[], reviewed: string[], mails: Record<string, PrivacyMail>): string[] {
  const seen = new Set(opened), done = new Set(reviewed);
  return [...new Set(ids)].filter(id => seen.has(id) && !done.has(id) && canBulkReview(mails[id]));
}
