# ROMAX — Alta manual del maestro comercial desde solicitud (CM-01)

## Caso piloto
Oportunidad: `8491ae33-d8c3-4e74-9615-49361640e1fb`; asunto: «Servicios generales - UTP Lima Norte - SC-0000157486-2026». Importada desde Gmail, estado `new`, originalmente `unmatched`. El cliente UTP no existe todavía en el catálogo `commercial_clients`. No se crean clientes, sedes, contactos ni RUC ficticios en el repositorio o por SQL.

## Operativa propuesta
1. `Solicitudes comerciales → Solicitudes registradas → UTP Lima Norte → Ver → Enriquecimiento → Enriquecer / revisar información`.
2. Pulsar «+ Crear cliente», rellenar **nombre comercial** obligatorio y, si se conoce, razón social, RUC, código comercial y observaciones. «Guardar y seleccionar».
3. Con el nuevo cliente seleccionado, pulsar «+ Crear sede», indicar **nombre de sede** obligatorio, código, región/departamento, ciudad/provincia, distrito y dirección. «Guardar y seleccionar».
4. Pulsar «+ Crear contacto», indicar **nombre completo** obligatorio; cargo, correo y teléfono opcionales. Queda asociado al cliente y a la sede actual si está seleccionada. Es posible crear más de un contacto y seleccionar uno principal y otros adicionales.
5. Revisar datos, pulsar «Revisar cambios» y «Confirmar y guardar revisión». Solo esta confirmación registra los vínculos `commercial_client_id`, `commercial_site_id`, `commercial_contact_id` en la oportunidad mediante el RPC existente, preservando el historial de revisiones. Los maestros creados pueden quedar sin vincular a esta oportunidad hasta guardar la revisión; no repetir altas innecesarias.
6. Verificar que los tres vínculos persisten al cerrar/reabrir y que no se modifican ni el mensaje Gmail, ni los metadatos de adjuntos ni el estado comercial.

## Seguridad / permisos
- Esquema existente `public.commercial_clients`, `commercial_client_sites`, `commercial_client_contacts`. RLS INSERT requiere owner/admin/manager. La pantalla **no** muestra botones a `quote_manager` ni otros roles; la RLS del servidor sigue siendo la autoridad.
- Migración `20261205005000_romax_manual_commercial_master.sql` da `GRANT INSERT` **solo** a columnas necesarias (no UPDATE, DELETE, ni INSERT general). RLS de organización y FK compuestas mantienen el tenant. La lectura usa las políticas ya instaladas.
- Duplicados: índice único por (organización, nombre normalizado del cliente); por (organización, cliente, nombre normalizado de sede); contacto con correo no vacío por (organización, cliente, correo normalizado); contacto sin correo por (organización, cliente, sede, nombre normalizado). No se modifican los registros existentes. Se verificó que no existen conflictos previos para estas cuatro restricciones en Cloud.
- No hay permisos nuevos para descargar/abrir adjuntos, ni activación del motor documental real, ni cambios del PR #152.

## Criterios de aceptación
- CM01 Cliente UTP creación con campos mínimos y opcionales, detección de duplicado, control de permisos.
- CM02 Sede Lima Norte creada con ubicación y asociada solo a UTP.
- CM03 Contacto creado con datos y asociado a UTP, sede opcional; probar duplicado por email.
- CM04 Guardar revisión y confirmar que la oportunidad pasa de `unmatched` a `confirmed` y sus tres IDs corresponden al mismo cliente/organización.
- CM05 Rol quote_manager sin alta, pero conserva acceso permitido a las solicitudes.
- CM06 Aislamiento entre organizaciones (no seleccionar ni insertar objetos en otro tenant), versión e historial intactos; no reimportar Gmail.
- CM07 Verificar Vista General, Enriquecimiento y Análisis técnico después de los cambios, y que la detección de adjuntos registrada continúa funcionando independientemente.

## Release gate
No realizar merge ni Cloud migration hasta PASS de CI y revisión de los controles SQL/RLS. Se probará primero en Preview con la migración Cloud controlada, después despliegue a producción en un único merge y QA real del usuario. Rollback frontend independiente del rollback SQL. Documento de diseño del PR #155.
