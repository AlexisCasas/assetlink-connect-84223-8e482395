# ID-01 — Identificación de clientes, sedes y contactos

**Estado:** construido y probado en CI. **Sin aplicar en Cloud, sin desplegar, sin Gemini.**

## Qué hace

Al crearse una solicitud (worker, alerta resuelta, importación o alta manual), la base compara remitente, asunto y
extracto con el directorio de la misma organización y guarda una **propuesta** en `suggested_match`
(`match_status` = `suggested` o `ambiguous`). No vincula nada y no crea clientes, sedes ni contactos.

| Nivel | Señal | Condición |
| --- | --- | --- |
| 1 | Correo exacto de un contacto | Si no consta autenticado se muestra como «no verificado» |
| 2 | Dominio corporativo | Contactos de un solo cliente; nunca dominios públicos ni el propio de ROMAX |
| 3 | Razón social, nombre comercial, código o alias | Palabras completas, sin tildes; razón social sin sufijo |
| 4 | Código o nombre de sede | Código de 3+ caracteres, nombre de 5+ |
| 5 | Contacto del cliente y sede | Nombre completo escrito, o única sede del contacto del remitente |

- Gana el mejor nivel si lo cumple **un solo cliente**. Dos en el mismo nivel: ambigua.
- Un dominio pierde ante otra empresa nombrada en el texto: ambigua. Un correo exacto sí prevalece sobre una mención.
- Dos sedes o dos contactos posibles: no se elige.
- «Remitente autenticado» solo consta en las solicitudes creadas por el worker (`verified_new_request`).

## Persona

En la solicitud, pestaña «General»: **Confirmar**, **Corregir**, **Rechazar** y **Volver a identificar**. Confirmar y
corregir usan la revisión existente (`romax_save_request_review`): versionada, con autor e idempotente. Lo rechazado no
se vuelve a proponer en esa solicitud. Una vinculación confirmada no la modifica el motor. Propietario, administrador o
gerente pueden guardar un alias del cliente.

## Límites

- Solo lee asunto, extracto (500 caracteres) y remitente: una empresa o sede citada más abajo o en un adjunto no se ve.
- No reconoce errores de escritura, abreviaturas sin alias ni nombres de menos de 3–5 caracteres.
- Sin reproceso de solicitudes anteriores: se usa «Volver a identificar».
- Si la identificación falla, la solicitud se crea igual, sin propuesta.

## Futura IA

Candidatas: solicitudes sin vínculo cuya propuesta falte o sea ambigua. La IA solo propondría en `suggested_match`,
con texto enmascarado, entre clientes existentes y con autorización aparte.

## Activación (cada paso con autorización)

1. Aplicar `20261213000000_romax_opportunity_identification.sql` en Cloud.
2. `VITE_ROMAX_IDENTIFICATION_ENABLED=true` en Vercel y despliegue manual.

No requiere redesplegar el worker. **Rollback:** apagar la variable y ejecutar `supabase/qa/id-01/rollback.sql`
(conserva vinculaciones confirmadas; se niega si hay alias guardados).
