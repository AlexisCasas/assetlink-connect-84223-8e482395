# ROMAX — Integración controlada de PR #132–#150 (2026-12-04)

## Alcance y release

- PR de integración: [#153](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/pull/153), basado en `feature/romax-r3-gmail-4e4c` (`7aab5b40952a92ffd398c1d366af15193b864218`).
- Base de producción: `productization/mvp`, Vercel `one-facility.vercel.app` READY en `9117364a087871e3d84b2b21ca070d3f8effff47` al auditar.
- PR #151 (plan maestro) ya fusionado y presente en la base. El merge final debe conservarlo; la integración no modifica el plan maestro.
- PR #152 (piloto documental real, VCR/OIDC, ClamAV Sandbox) expresamente EXCLUIDO del release. La extracción operativa y los procesos automáticos permanecen apagados.
- La rama original contiene 98 commits y modifica 109 archivos respecto de producción; los PR #132–#150 siguen en Draft. Integrar mediante un PR consolidado evita 19 despliegues parciales al dominio productivo.

## Homologación de migraciones — revisión directa en Cloud

Proyecto OneFacility Supabase `hplchnsseylngjopgbtl`. Se comparó el contenido COMPLETO de `supabase_migrations.schema_migrations.statements[1]` con el contenido del archivo GitHub, mediante igualdad literal, no solo nombre ni hash.

| Incremento | Versión archivo GitHub | Versión registrada Cloud | SQL exacto |
|---|---|---|---|
| 4E.1 | 20261128220000 | 20261128230410 | **PASS** |
| 4E.3C | 20261128223000 | 20261128230420 | **PASS** |
| 4E.4AB | 20261128224000 | 20261128230429 | **PASS** |
| 4E.4C | 20261128224733 | 20261128230437 | **PASS** |

**No volver a aplicar** estas cuatro migraciones equivalentes. No modificar `schema_migrations` por inferencia. Las migraciones previas de Gmail, solicitudes y cuarentena figuran aplicadas con sus identificadores de versión.

La migración `20261203225745_romax_r3_gmail_review_optional_reason.sql` **NO figura aplicada en Cloud**. Verificación adicional: `romax_extract_private.review_human` existe, exige razón nula-no-permitida y carece de normalización de observación vacía. Se debe aplicar solo después de comprobar respaldo **restaurable**, regresión de roles/RLS, historial y concurrencia. La migración conserva el alcance por organización, el control de versiones y la idempotencia de recibos.

## Puertas de seguridad y despliegue

1. **UI:** se añadió guard explícito de modo QA (variable de rama `VITE_ROMAX_GMAIL_FUNCTION_NAME=romax-gmail-connection-qa`) en el botón y en la ejecución `download_unscanned_attachment`. En Production el control permanece oculto y bloqueado. La función Edge requiere adicionalmente `ROMAX_GMAIL_ATTACHMENT_UNSCANNED_ENABLED=true`, que debe permanecer **OFF** en Production. No confundir protección visual con autorización del servidor.
2. **Production Vercel:** inspección de variables muestra el selector `VITE_ROMAX_GMAIL_FUNCTION_NAME` únicamente con targets Preview, mientras que `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` sirven Production y Preview. No desplazar variables QA a Production. La bandera `VITE_ROMAX_EXTRACTION_REVIEW_ENABLED` existe para ramas Preview; el default es OFF.
3. **Edge:** no desplegar el worker operativo ni función Gmail QA en Production. La función `romax-gmail-connection` productiva requiere sus propias gates de seguridad antes de actualizar versión, distintos al despliegue Vite.
4. **CI:** ejecutar el suite completo de la integración; comprobar SQL/pgTAP, frontend, Deno, concurrencia, permisos y regresiones multi-tenant. GitHub PR #153 debe permanecer Draft hasta evidenciar PASS.
5. **Cloud:** no inferir backup recuperable del estado HEALTHY. Verificar la restauración, rollback ensayado, historial previo de decisiones y asesorías relevantes antes de migrar.
6. **Release:** staging/preview con configuración Production y sin asignación de dominio; prueba de humo de Gmail, clientes, solicitudes, oportunidades, catálogo, análisis y roles; publicar solo un commit validado con rollback inequívoco. Mantener `one-facility.vercel.app` apuntando al release actual mientras existan bloqueantes.

## Evidencia y estado

- Revisión GitHub: PR #132–#150, diff acumulado y ramas de bases sucesivas; PR #151 ya integrado; PR #152 excluido.
- Verificación Supabase solo lectura: listado de migraciones, igualdad literal SQL 4E.1/3C/4AB/4C, función actual de revisión humana y asesores.
- Estado al documentar: **INTEGRATION_BRANCH=CREATED; MIGRATION_PARITY_4=PASS; OPTIONAL_REASON_MIGRATION=PENDING; CI=IN_PROGRESS; CLOUD_WRITE=NOT_DONE; PRODUCTION_DEPLOY=NOT_DONE**.

No sustituir el QA manual del propietario por automatización. Las pruebas automatizadas establecen seguridad y compatibilidad técnica, no autorización para probar documentos comerciales reales.
