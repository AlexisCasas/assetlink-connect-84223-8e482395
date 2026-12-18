# Constancia de escaneo obligatoria antes de procesar un adjunto

Estado: candidato solo en repositorio. Plan relacionado: `ROMAX_ADJUNTOS_ENTORNO_Y_PLAN.md`. **La migración no está aplicada en Cloud.** No hay escáner ni worker conectado.

## Regla

La cola de extracción no permite tomar un trabajo ni publicar contenido sin una constancia antivirus:

| Exigencia | Detalle |
|---|---|
| Ligada al archivo | organización, solicitud, adjunto, intento de descarga, SHA-256 y tamaño |
| Vigente | firmas del antivirus con menos de 48 horas, al tomar el trabajo y al publicar |
| Bloqueo | una detección impide para siempre procesar esos mismos bytes, aunque luego llegue un «limpio» |
| Inmutable | no se puede editar ni borrar |
| Emisor separado | rol `romax_scanner`; quien extrae (`service_role`) no puede certificar su propia entrada |

Se aplica con disparadores sobre las tablas de trabajos y ejecuciones, sin reescribir `claim` ni `finish`.

## Qué no hace

- No escanea: recibe el veredicto de un escáner que todavía no existe en ningún entorno operativo.
- `romax_scanner` no puede iniciar sesión ni está disponible por la API. Darle una credencial es una decisión aparte.
- No comprueba los bytes en la base: el emisor y el worker deben calcular el SHA-256 sobre lo que leen.
- No oculta propuestas ya publicadas si después aparece una detección.
- No cambia la descarga sin escanear que ofrece la interfaz (ver `ROMAX_DOC_IA_04.md`, §4.1, en la rama DOC-IA).

## Efecto al aplicarla

Sin constancias, ningún trabajo nuevo puede tomarse. Hoy no se conoce ningún worker desplegado, así que no debería cambiar la operación; confirmarlo antes de aplicar.

## Reversión

```sql
DROP TRIGGER require_scan_on_claim ON romax_extract_private.jobs;
DROP TRIGGER require_scan_on_publish ON romax_extract_private.runs;
```

Las constancias se conservan como historial.
