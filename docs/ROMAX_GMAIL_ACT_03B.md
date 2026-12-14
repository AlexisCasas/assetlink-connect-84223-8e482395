# ACT-03b — Reconciliación de correos retenidos

Estado: desarrollo abierto; no implementado ni aprobado.

Base funcional: sección 8 de ROMAX_GMAIL_IA_ACT.md.

- [ ] Verificar esquema de cola y mecanismo de retención.
- [ ] Retención explícita y exclusión de claim.
- [ ] Resolución individual transaccional con historial inmutable, actor y fecha.
- [ ] Validar oportunidad de misma organización, permisos, idempotencia y concurrencia.
- [ ] Liberación individual solo con clasificación habilitada.
- [ ] Pantalla de revisión con metadatos de Gmail y sugerencias sin cierre automático.
- [ ] Pruebas sintéticas y CI integral.

La reconciliación corresponde al backlog de activación, no a cada nueva solicitud clara. No aplicar migraciones Cloud, habilitar cron, procesar correo real, llamar Gemini, fusionar ni desplegar sin autorización.
