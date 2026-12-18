// GMAIL-V2-02: synchronization at a glance. Times are shown in Lima.
export type SyncState = {
  enabled: boolean; running: boolean; interval_minutes: number | null; last_success_at: string | null; next_run_at: string | null;
  last_run: { status: string; code: string | null; started_at: string; finished_at: string | null; enqueued: number | null; gap: boolean } | null;
  pending: number | null; delayed: boolean;
  /** Absent when the server does not report it yet. */
  auto_actions?: boolean;
};
const lima = (value: string | null) => value ? new Date(value).toLocaleString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : null;
const results: Record<string, string> = { ok: 'Correcta', partial: 'Incompleta', failed: 'Con error', abandoned: 'Interrumpida', running: 'En curso' };
const codes: Record<string, string> = {
  google_authorization: 'Google pide volver a autorizar el buzón.', not_connected: 'El buzón no está conectado.',
  classifier_paused: 'La IA está en pausa (presupuesto o límite del proveedor). Los correos quedan en cola.',
  classifier_not_configured: 'La IA no está configurada.', job_deferred: 'Algún correo quedó para el siguiente intento.',
  sync_incomplete: 'Quedan correos por traer; continúa en la siguiente ejecución.', database: 'No se pudo acceder a la base de datos.',
};

export const automationNotice = (autoActions: boolean | undefined) => autoActions === true
  ? 'La creación automática está activada: dentro de los límites del piloto, las solicitudes nuevas de alta confianza se registran sin confirmación; lo demás queda en Por evaluar.'
  : autoActions === false
    ? 'La creación automática está desactivada: una oportunidad se crea solo cuando una persona la confirma.'
    : 'No se pudo comprobar si la creación automática está activada.';

export default function SyncStatus({ sync }: { sync: SyncState }) {
  const run = sync.last_run;
  return <dl className="grid gap-x-4 gap-y-1 rounded-md border p-3 text-xs sm:grid-cols-2" aria-label="Estado de sincronización">
    <div><dt className="inline text-muted-foreground">Sincronización automática: </dt><dd className="inline">{!sync.enabled ? 'Apagada' : sync.interval_minutes ? `Cada ${sync.interval_minutes} minutos` : 'Activa'}</dd></div>
    <div><dt className="inline text-muted-foreground">Última exitosa: </dt><dd className="inline">{lima(sync.last_success_at) ?? 'Sin registro'}</dd></div>
    <div><dt className="inline text-muted-foreground">Próxima automática: </dt><dd className="inline">{lima(sync.next_run_at) ?? 'No disponible'}</dd></div>
    <div><dt className="inline text-muted-foreground">Último resultado: </dt><dd className="inline">{sync.running ? 'En curso' : run ? results[run.status] ?? 'Desconocido' : 'Sin registro'}</dd></div>
    {!!sync.pending && <div><dt className="inline text-muted-foreground">Correos en cola: </dt><dd className="inline">{sync.pending}</dd></div>}
    {run?.code && !sync.running && <p className="sm:col-span-2">{codes[run.code] ?? 'La última ejecución no terminó correctamente.'}</p>}
    {sync.delayed && <p role="alert" className="font-medium text-destructive sm:col-span-2">La sincronización está retrasada.</p>}
    {run?.gap && <p role="alert" className="text-destructive sm:col-span-2">Gmail no conservaba todo el historial: revisa los correos antiguos en la vista previa.</p>}
  </dl>;
}
