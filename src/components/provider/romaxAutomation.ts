// Automatic reading of attachments: the answer of romax_automation_status and its wording.
export const stateLabels = {
  infected: 'Detenido · el antivirus lo bloqueó',
  unsupported_format: 'Detenido · formato no admitido',
  too_large: 'Detenido · supera 10 MiB',
  restricted: 'Detenido · documento restringido',
  not_incoming: 'No se lee · no es un adjunto recibido',
  not_admitted: 'Anterior a la activación · no se lee sin tu aprobación',
  not_admitted_metadata: 'Anterior a la activación · no conservado',
  waiting: 'En espera de lectura automática',
  download_failed: 'No se pudo conservar desde Gmail',
  queued: 'En cola para escanear y leer',
  reading: 'Leyendo',
  read: 'Escaneado y leído · revisa las propuestas',
  partial: 'Escaneado y leído en parte · revisa las propuestas',
  unreadable: 'Escaneado · no se pudo extraer texto',
  failed: 'La lectura falló',
} as const;
export type AutomationState = keyof typeof stateLabels;

export const alertLabels = {
  owner_invalid: 'Quien la activó ya no es propietario activo: apágala y vuelve a encenderla.',
  worker_down: 'El servicio de lectura no responde. Los archivos quedan en espera.',
  mail_down: 'La conservación automática desde Gmail no está corriendo.',
  mail_errors: 'Hubo errores al conservar adjuntos desde Gmail.',
  jobs_parked: 'Hay trabajos detenidos tras varios intentos.',
  capacity_low: 'El servidor no tiene capacidad: no está tomando trabajos.',
  memory_low: 'Queda poca memoria en el servidor.',
  disk_low: 'Queda poco disco en el servidor.',
  signatures_old: 'Las firmas del antivirus están desactualizadas.',
  queue_stuck: 'Hay archivos esperando más de 30 minutos.',
} as const;
export type AutomationAlert = keyof typeof alertLabels;

export type AutomationStatus = {
  available: boolean;
  enabled: boolean;
  owner: boolean;
  since: string | null;
  alerts: AutomationAlert[];
  documents: { attachment_id: string; state: AutomationState; sha256: string | null }[];
};

const has = (o: object, k: unknown) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
const hash = /^[a-f0-9]{64}$/;

export function parseAutomation(v: unknown): AutomationStatus {
  const x = v as Record<string, unknown> | null;
  if (!x || typeof x.available !== 'boolean' || typeof x.enabled !== 'boolean' || typeof x.owner !== 'boolean' ||
    !(x.since === null || x.since === undefined || typeof x.since === 'string') ||
    !Array.isArray(x.alerts) || !Array.isArray(x.documents) || x.documents.length > 500) throw new Error('Invalid response');
  const documents = x.documents.map((d: Record<string, unknown>) => {
    if (!d || typeof d.attachment_id !== 'string' || !has(stateLabels, d.state) ||
      !(d.sha256 === null || d.sha256 === undefined || (typeof d.sha256 === 'string' && hash.test(d.sha256)))) throw new Error('Invalid response');
    return { attachment_id: d.attachment_id, state: d.state as AutomationState, sha256: (d.sha256 as string | null) ?? null };
  });
  // An alert added later by the database is left out instead of breaking the panel.
  const alerts = x.alerts.filter((a): a is AutomationAlert => has(alertLabels, a));
  return { available: x.available, enabled: x.enabled, owner: x.owner, since: (x.since as string | null) ?? null, alerts, documents };
}

/** The label that replaces the stored "sin escaneo" one. Off and never scanned keeps the old label. */
export function automationLabel(status: AutomationStatus | null, attachmentId: string): string | null {
  const d = status?.documents.find((x) => x.attachment_id === attachmentId);
  if (!status || !d) return null;
  const scannedOrQueued = ['infected', 'queued', 'reading', 'read', 'partial', 'unreadable', 'failed'].includes(d.state);
  return status.enabled || scannedOrQueued ? stateLabels[d.state] : null;
}
