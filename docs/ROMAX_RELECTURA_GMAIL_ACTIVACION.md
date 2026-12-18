# Relectura de hilos Gmail: activación (preparada, NO ejecutada)

## Diagnóstico (18/12/2026)
Una relectura en producción respondió 403 con «La relectura de Gmail está desactivada en el servidor».
Ese texto solo corresponde a `ROMAX_GMAIL_ENRICHMENT_ENABLED` distinto de `true` en `romax-gmail-connection`.
El servidor lo comprueba antes de contactar con Google: no se leyó el hilo. Afecta a todas las solicitudes de Gmail.

## Qué habilita
- `enrichment_preview`: lee un hilo existente y muestra propuestas. No guarda datos.
- `save_enrichment`: guarda una revisión cuando la persona la confirma.
- No llama a Gemini ni cambia piloto, acciones automáticas, cron o presupuesto.

## Procedimiento (requiere autorización expresa)
1. Anotar la hora y los conteos de solicitudes y revisiones.
2. Panel de Supabase → proyecto de producción → Edge Functions → Secrets.
3. Ver si existe `ROMAX_GMAIL_ENRICHMENT_ENABLED`, sin copiar valores ni huellas de otros secretos.
4. Guardar el nombre `ROMAX_GMAIL_ENRICHMENT_ENABLED` con el valor `true` (minúsculas, sin espacios).
   No requiere volver a desplegar la función.

## Pruebas posteriores
1. Con el propietario: abrir una solicitud de Gmail, «Enriquecimiento» → «Enriquecer / revisar información» → «Releer hilo Gmail» una vez.
2. Esperado: «Propuestas del hilo — no guardadas». Pulsar «Cancelar».
3. Comprobar que los conteos de solicitudes y revisiones no cambiaron.
4. Comprobar que el piloto sigue detenido y las acciones automáticas apagadas.

## Reversión
Guardar el mismo nombre con el valor `false` y repetir la prueba 1: debe volver el mensaje de relectura desactivada.
