# GMAIL-IA-03B: integración de HIST-01 y la cadena de IA

**Fecha:** 11/12/2026 · **Rama:** `integration/romax-gmail-ia-03b` · **PR:** #173 (borrador).
**No fusionado.** Sin migraciones en Cloud, sin despliegue de funciones, sin correos reales, `ROMAX_AI_ENABLED=false`.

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

## 3. Qué pasa al fusionar (requiere autorización)

- Vercel publica el frontend. Cambio visible: las funciones de HIST-01 (ventas confirmadas y revisión
  de partidas), cuya migración ya está en Cloud. La pestaña «Evaluación IA» queda oculta.
- No se aplica ninguna migración ni se despliega ninguna función por el hecho de fusionar:
  `20261211190000` y `20261212000000` siguen pendientes de autorización.

## 4. Procedimiento

1. Confirmar que `productization/mvp` sigue en `9777e94`; si avanzó, actualizar la rama y repetir la CI.
2. Fusionar #173 con **Create a merge commit** (conserva separados HIST-01 y la IA).
3. Verificar el despliegue en Vercel y el histórico en producción.
4. Cerrar #162–#172 como reemplazados y #167 como incluido.

No incluidos: #161 (documentación IA-00) y #158 (roadmap del 05/12).

**Reversión:** revertir el merge en un PR nuevo, o promover en Vercel el despliegue anterior. No hay
cambios de base de datos que deshacer.
