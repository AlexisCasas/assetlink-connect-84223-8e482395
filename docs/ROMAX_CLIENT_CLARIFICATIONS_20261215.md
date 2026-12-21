# ROMAX — Aclaraciones del cliente, 15/12/2026
Estado: requisitos documentados; implementación y auditoría pendientes. Complemento de ROMAX_DOC_IA_00_DESIGN.md y plan maestro #151. Fuente: reunión Alexis/César, 15 diciembre, 23 minutos. No almacenar transcripción ni datos comerciales originales en GitHub.

## Alcance
Mantener objetivo de primeras cotizaciones asistidas, revisión humana y piloto Gmail sin cambios. Sincronización cada 30 minutos y manual. No ampliar histórico Gmail anterior al 14/12/2026 00:00 Lima. No contratar infraestructura ni enviar documentos reales a IA sin aprobación separada.

## Requisitos y criterios
- PRI-01 (21:00–21:50; 3:40–4:00): priorizar solicitudes por plazo, urgencia, cliente, especialidad y facilidad de atención. Extraer plazo con evidencia del correo y posteriormente adjuntos; distinguir fecha explícita, inferida y ausente. Proponer reglas deterministas explicables y ajuste humano. Descuento rápido es ejemplo, no prioridad máxima universal. No inventar ponderaciones ni plazos; definir con ROMAX. Pruebas: fecha vencida, ausencia, contradicción, empate, cambio de prioridad y aislamiento tenant.
- SEG-01 (8:07–9:46): seguimiento de conversación vinculada, respuestas y reajustes; actualizar sin duplicar oportunidad, conservar historial y decisiones humanas. Auditar capacidades actuales antes de desarrollar. No alterar cron ni piloto.
- DOC-IA (3:00–4:00; 6:35–7:00): interpretar adjuntos, TDR y plazos; conservar barreras de seguridad. Descarga masiva no urgente.
- HIST-03 (11:03–11:28): recuperar partidas y ejemplos desde base de datos; separar fixtures sintéticos de ventas confirmadas; evidencia de referencia, no inventar precios.
- TEC-01A (16:18–19:40): delegar visita a usuario autorizado del sistema, mostrar TDR y análisis previo, registrar materiales, cantidades y personal. Para piloto, carga manual de información recibida por WhatsApp. Auditar módulo existente antes de crear tablas o pantallas.
- TEC-01B: definir mínimos por especialidad con ROMAX; advertir faltantes, impedir cierre ordinario incompleto mediante reglas verificables, prever excepción supervisada auditada como propuesta pendiente de aprobación. IA no certifica por sí sola completitud.
- TEC-01C: alertar supervisor sobre levantamiento incompleto y facilitar seguimiento; definir plazo, destinatarios, deduplicación y resolución antes de activar.
- ECO-02 (21:50–23:00): detectar importe/porcentaje solicitado con evidencia, vincular cotización original, proponer versión nueva con cálculo determinista y validación de margen; aprobación humana antes de conceder descuento. Preservar versión anterior.
- DOC-02: generar borrador de respuesta comercial coherente con versión aprobada; no enviar automáticamente.

## Secuencia propuesta
PRI-00/SEG-00 auditoría de código y datos de solo lectura; PRI-01A priorización basada en correo sin llamadas IA adicionales si es viable; SEG-01 solo brechas confirmadas. En paralelo DOC-IA-01A a 05 según gates previos; completar priorización con evidencia documental cuando disponible. HIST-03; TEC-01A/B/C y propuesta técnica; ECO-01/02; DOC-01/02; GO-01. Correlativos nuevos son propuestas y deben conciliarse con plan maestro antes de implementación.

## Fuera del piloto
App móvil independiente para externos, integración automática WhatsApp, envío autónomo, modelo local, reducción de frecuencia Gmail, descarga masiva. Evaluar en fase posterior.

## Gates
Auditar primero capacidades existentes, definir decisiones funcionales pendientes, implementar PRs independientes con pruebas sintéticas y CI. No cambiar producción, migraciones Cloud, flags, cron, presupuestos ni datos reales en este PR. No declarar funcionalidad implementada por documentación. 
