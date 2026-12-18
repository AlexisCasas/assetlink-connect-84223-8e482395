# Relectura de hilos Gmail: activación

## Estado (18/12/2026)
| Parte | Estado |
|---|---|
| Activación en producción (`ROMAX_GMAIL_ENRICHMENT_ENABLED=true`) | **Hecha** a las 10:45 de Lima, con autorización del propietario |
| Prueba de relectura | **Superada** a las 10:46 de Lima en la solicitud de UTP Piura; se canceló sin guardar |
| Cambio de interfaz del PR #216 (botón deshabilitado cuando está apagada) | **Sin publicar**: no se ha fusionado ni desplegado |

La prueba mostró propuestas del hilo (título, resumen, referencia y plazo), sin sede ni dirección.
Solicitudes y revisiones quedaron idénticas, el piloto detenido y las acciones automáticas apagadas.

## Diagnóstico previo
Antes de activarla, la relectura respondía 403 con «La relectura de Gmail está desactivada en el servidor»:
la opción no existía en el proyecto. El servidor lo comprueba antes de contactar con Google.

## Para qué sirve el PR #216 ahora
Con la opción encendida la pantalla se comporta como hoy. Si se apaga (por ejemplo, al revertir),
el botón aparecerá deshabilitado con su motivo en lugar de fallar al pulsarlo. Necesita desplegar la
función y la web; con una sola de las dos, el comportamiento no cambia.

## Qué habilita
- `enrichment_preview`: lee un hilo existente y muestra propuestas. No guarda datos.
- `save_enrichment`: guarda una revisión cuando la persona la confirma.
- No llama a Gemini ni cambia piloto, acciones automáticas, cron o presupuesto.

## Procedimiento aplicado (repetirlo requiere autorización expresa)
1. Anotar la hora y los conteos de solicitudes y revisiones.
2. Panel de Supabase → proyecto de producción → Edge Functions → Secrets.
3. Ver si existe `ROMAX_GMAIL_ENRICHMENT_ENABLED`, sin copiar valores ni huellas de otros secretos.
4. Guardar el nombre `ROMAX_GMAIL_ENRICHMENT_ENABLED` con el valor `true` (minúsculas, sin espacios).
   No requiere volver a desplegar la función.

## Pruebas posteriores (ejecutadas el 18/12)
1. Con el propietario: abrir una solicitud de Gmail, «Enriquecimiento» → «Enriquecer / revisar información» → «Releer hilo Gmail» una vez.
2. Esperado: «Propuestas del hilo — no guardadas». Pulsar «Cancelar».
3. Comprobar que los conteos de solicitudes y revisiones no cambiaron.
4. Comprobar que el piloto sigue detenido y las acciones automáticas apagadas.

## Reversión
Guardar el mismo nombre con el valor `false` y repetir la prueba 1: debe volver el mensaje de relectura desactivada.
