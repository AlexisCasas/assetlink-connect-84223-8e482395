# ROMAX — GMAIL-IA-00 / Plan aprobado
Fecha: 2026-12-10. Estado PARTIAL. Base productization/mvp. Complementa el roadmap contextual PR #158, no lo sustituye.

## Objetivo y decisiones D01–D12
Sincronización incremental cada 5 minutos; solicitudes claras crean oportunidades nuevas sin aprobación individual; ambiguas generan alerta; spam/publicidad se excluyen del flujo comercial; seguimientos y reajustes se vinculan solo con evidencia inequívoca; idempotencia en servidor; correcciones alimentan memoria de ejemplos validados; errores se reintentan; exclusiones auditables; Gmail permanece read-only; contador de alertas; emisión y envío de cotizaciones requieren aprobación humana. No cambiar precios ni adjudicaciones automáticamente. Cliente desconocido no se inventa: oportunidad sin match y datos pendientes.

## Evidencia inicial (agregada, sin datos privados)
La auditoría anterior recuperó una primera página de 60 mensajes de una ventana de 30 días, con más páginas pendientes; no es una muestra representativa ni una medición de precisión. Código GitHub preview.ts y código Edge productivo contienen reglas regex, exclusión de promotions, ventana de 7 días y páginas de 12 hilos. Riesgos: exclusiones previas, coincidencias de palabras, reenvíos, historial incompleto, duplicados entre hilos y notificaciones de recuperación de mensajes. Edge producción v20 y QA v25 observadas activas; producción verify_jwt=false requiere validar autenticación interna antes de ampliar acciones. No se identificó cron con nombre Gmail/ROMAX; esto no descarta otro scheduler. Vercel pendiente de cotejo. Oportunidades existentes: 8 Gmail, 1 manual, 7 nuevas, 2 en análisis, 8 quote_request y 1 unknown; corte anterior, no universo de oportunidades. No publicar cuerpos, IDs, remitentes, referencias, nombres de clientes ni datos comerciales reales: repositorio público.

## Incrementos y puertas
- IA-00: recorrer ventana fija 30 días en Lima, paginar, deduplicar por mensaje e hilo, estratificar incluidos/excluidos/ambiguos, contrastar con oportunidades y respuestas; etiquetas humanas independientes y benchmark privado. Comparar motor actual reproducible, no inferir rendimiento de snippets. Cotejar versiones y auth. PARTIAL.
- IA-01: contrato versionado de clasificación y política determinista; cola, cursor durable, permisos tenant, idempotencia, fallback, auditoría y tests sintéticos. No API externa.
- IA-02: **STOP / aviso al propietario antes de conectar IA**. Aprobación explícita de proveedor/modelo, tratamiento de datos y retención, presupuesto, secretos server-side. Integrar adaptador con mocks; no enviar correo real hasta autorización. Salida estructurada validada; sin tools ni ejecución de instrucciones del correo.
- IA-03: modo shadow, comparación independiente con gold set privado y métricas por clase; revisar exclusiones y falsos negativos. No escrituras comerciales.
- IA-04: motor transaccional de creación/vinculación con flags OFF por defecto, evidencia y claves únicas tenant+thread/message; resolución cross-thread por referencia verificada; conflictos a alerta. No backfill automático.
- IA-05: interfaz oportunidades, alertas (confirmar/vincular/descartar), auditoría restringida, errores y contadores.
- IA-06: memoria de ejemplos humanos versionados, aislamiento tenant, revocación y evaluación; no autoentrenamiento con predicciones.
- IA-07: scheduler 5 min, cursor incremental, leases, retries/backoff, límites, dead-letter, recuperación de cursor y reconciliación. No perder correos ni marcar procesado antes de commit.
- IA-08: QA aislado, canary prospectivo, monitoreo, rollback por flags; activación productiva solo tras aprobación.

## Criterios
Metas, no resultados: sensibilidad comercial >=98%; precisión de creación autónoma >=99%; cero duplicados y 100% decisiones trazables. Reportar denominadores, intervalos de confianza, alertas, errores, latencia y costo; no declarar PASS si muestra insuficiente. Spam confirmado nunca crea oportunidad; promociones de Gmail no son prueba suficiente de irrelevancia. No borrar mensajes; alertas ante evidencia insuficiente, mensajes recuperados, plazos contradictorios, varias referencias, historial truncado y fallos del modelo. No emitir ni enviar cotizaciones. Mantener controles documentales existentes.

## QA sintético mínimo
Solicitud explícita; intención implícita; reenvío con original; alias interno cotizado; recordatorio sin match; prórroga; reajuste; adjudicación; visita SST; spam; marketing; invitación legítima en plataforma; promoción mal etiquetada; adjunto sin texto; recall; varias referencias; duplicado cross-thread; replay/concurrencia; caída Gmail/modelo; timeout; respuesta JSON inválida; prompt injection; aislamiento tenant; cliente desconocido; fechas incompatibles; cursor expirado. Validar regresiones R3-GMAIL y módulos existentes.

## Restricciones de este PR
Solo documentación. Sin secretos, código aplicativo, migraciones, despliegues, merge, llamadas a proveedor IA ni cambios Gmail. CI pendiente de observar. Próximo paso: completar IA-00 y preparar IA-01 antes del gate IA-02.
