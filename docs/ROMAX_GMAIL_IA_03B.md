# GMAIL-IA-03B: integración de HIST-01 y la cadena de IA

**Fecha:** 11/12/2026 · **Rama:** `integration/romax-gmail-ia-03b` · **PR:** #173.
**Cerrado el 11/12/2026: fusionado y publicado.** Sin migraciones en Cloud, sin despliegue de funciones, sin correos reales, `ROMAX_AI_ENABLED=false`.

## 1. Composición sobre `productization/mvp` (`9777e94`)

| Commit | Contenido |
| --- | --- |
| `6dd9922` | Merge de HIST-01 con su corrección de instalación limpia (#160, #167) |
| `6c90139` | Squash de GMAIL-IA-01 a 03A (#162–#166, #168–#172) |

Sin conflictos. Ninguna versión de migración repetida. Los commits nuevos usan solo la identidad
`noreply` de GitHub; el commit antiguo con metadatos del servidor no entra en la historia.

## 2. CI sobre la combinación (`6c90139`)

Todo aprobado: 18 trabajos del PR y 5 flujos lanzados a mano.

| Área | Evidencia |
| --- | --- |
| Base de datos | pgTAP: 45 archivos, 3197 pruebas, PASS |
| Instalación limpia y actualización | PASS, incluida la paridad de la migración de IA |
| HIST-01 | `ROMAX_HIST01_ATTESTATION=PASS` y paso de datos separado |
| IA | SQL 01C, 01D, 01F, 02A, 03A; concurrencia 01C; extremo a extremo 01F, 02A, 03A |
| Gmail y documentos | Concurrencia de importación, solicitudes, adjuntos y extracción; lectores PDF, XLSX y texto |
| Regresión multiempresa y frontend | 9C.6, 9C.7, 9C.8; TypeScript, lint y build |
| Manuales | PDF de cotización, piloto XLSX, catálogo, permisos de precios, acceso a reportes |

No se ejecutó el flujo de detalle de materiales: no admite lanzamiento manual y este PR no toca su archivo.

## 3. Fusión y publicación

| Paso | Resultado |
| --- | --- |
| Autorización | Del propietario, el 11/12/2026 |
| Candidato | `817f213`, 20 de 20 checks aprobados |
| Merge commit | `20f8bfd` (árbol idéntico al candidato) |
| Despliegue Vercel | `dpl_HL6nYnMhc2z5FfG76PykwpDckyov`, READY, en `one-facility.vercel.app` |
| Despliegue anterior (reversión) | `dpl_H5tKFi4PwPnhCLcufM7VJYEygKpF` |

El despliegue automático de `productization/mvp` está desactivado en `vercel.json`; la publicación
se lanzó manualmente sobre `20f8bfd`.

## 4. Verificación posterior

| Comprobación | Resultado |
| --- | --- |
| Rutas `/`, `/login`, `/dashboard`, `/gmail/callback` | 200 |
| Pantalla de acceso | Carga sin errores en consola |
| Código publicado incluye HIST-01, Gmail, cotizaciones y catálogo | Sí |
| Pestaña «Evaluación IA» | Desactivada en el código publicado; la variable no existe en Vercel |
| Migraciones en Cloud | Sin cambios; la última es `20261205231437` |
| Edge Functions | Sin cambios; ni worker ni modo sombra desplegados |
| `ROMAX_AI_ENABLED` | No se modificó; `false` en la última verificación (02B) |
| Recorrido con sesión iniciada (solo lectura) | Correcto, sin errores en consola |
| Histórico y HIST-01 | 25 ventas confirmadas; detalle con partidas, panel de revisión y documento de origen |
| Solicitudes comerciales | Listado y detalle cargan; solo las pestañas «Solicitudes registradas» y «Bandeja Gmail» |
| Expediente de cotización | Análisis técnico y cotización económica cargan |
| Catálogo de costos | 772 recursos activos |

## 5. PR cerrados como sustituidos

#162–#166 y #168–#172 (contenido en el squash `6c90139`) y #167 (commits en `6dd9922`). GitHub marcó
#160 como fusionado. Las ramas y las discusiones se conservan. Siguen abiertos #161 y #158, que no
formaban parte de esta integración.

**Reversión:** promover en Vercel el despliegue anterior, o revertir `20f8bfd` en un PR nuevo. No hay
cambios de base de datos que deshacer.
