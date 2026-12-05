# REAL.1C — Decisión arquitectónica serverless (provisional)

Estado: **NO-GO para documentos reales**. GitHub es fuente de verdad; Vercel sirve One Facility y Supabase Cloud conserva Auth, base y Storage privado. Ningún VPS forma parte de esta decisión. Esta propuesta no autoriza contratar ni habilitar servicios adicionales.

## Compatibilidad comprobada en documentación

| Componente | Evaluación | Límite / condición |
|---|---|---|
| Supabase Edge Functions | Coordinación y autorización; no aptitud demostrada para antivirus/parsing | 256 MB, 2 s de CPU por worker; vida 150 s Free/400 s de pago, inactividad de solicitud 150 s. Son valores de plataforma, no garantías por ejecución. |
| Vercel Functions | Candidata a orquestación aislada del frontend | 2 GB/1 vCPU por defecto; hasta 4 GB/2 vCPU en planes compatibles. Duración según plan y Fluid Compute. Entrada/respuesta normalmente 4,5 MB. Beta de hasta 20 MiB es opt-in y requiere 4 GB; no habilitada ni necesaria si se usa Storage directo. |
| Storage privado Supabase | Almacenamiento y transferencia de objetos | Límite global/de bucket debe verificarse; el piloto limita archivos a 10 MiB. No pasar bytes por el body de Functions. |
| Vercel Sandbox | Candidato sujeto a evaluación | MicroVM Firecracker efímera, Python y ejecutables nativos; usar red denegada y persistencia desactivada, sin credenciales dentro de los lectores. Requiere validar plan, cuotas, facturación, región, manejo de datos, integridad de imagen, tiempos y borrado. No equivale a un servicio ya aprobado ni operativo. |
| XLSX, PDF, DOCX, TXT | Reutilización parcial | Los lectores Python y sus validaciones de salida pueden reutilizarse; su lanzador actual depende de Docker local y debe adaptarse. PDF tiene dependencia nativa fijada. No se ha demostrado equivalencia de aislamiento, límites ni validación profunda previa al parser. |
| ClamAV | Candidato, no operativo | Evita transferir documentos a un proveedor externo de análisis, pero debe medirse carga de firmas y memoria/CPU, vigencia, actualización y fallos. Un proceso efímero no reemplaza por sí solo supervisión ni un emisor confiable. |

Fuentes oficiales: [límites Supabase Edge](https://supabase.com/docs/guides/functions/limits), [dependencias Edge](https://supabase.com/docs/guides/functions/dependencies), [límites Vercel Functions](https://vercel.com/docs/functions/limitations), [runtime y sistema de archivos](https://vercel.com/docs/functions/runtimes), [beta de cuerpos de 20 MiB](https://vercel.com/changelog/vercel-functions-now-support-request-bodies-up-to-20mib), [Vercel Sandbox](https://vercel.com/docs/sandbox), [firewall Sandbox](https://vercel.com/docs/sandbox/concepts/firewall), [Storage](https://supabase.com/docs/guides/storage/uploads/file-limits), [ClamAV](https://docs.clamav.net/manual/Installing.html).

## Flujo propuesto, no implementado

1. El propietario autentica y selecciona un único documento; el backend verifica organización, propietario, vencimiento y objeto exacto. Ningún proceso tiene acceso directo a Gmail.
2. Un coordinador con permisos mínimos obtiene acceso acotado al único objeto de cuarentena sin exponer credenciales amplias al proceso que interpreta el archivo. Restricciones de ruta, tiempo, bytes y revocación requieren diseño y pruebas; una URL firmada es una credencial y debe tratarse como tal.
3. Una etapa de escaneo aislada obtiene hash y tamaño por sí misma, ejecuta ClamAV con firmas actuales, falla cerrado y devuelve un resultado limitado. Una identidad confiable separada verifica la vinculación y registra la constancia; definir cómo confiar en ese resultado y proteger su identidad es un bloqueo, no asumir que un JSON o nombre de motor acredita el análisis.
4. Validación estructural profunda antes del parser: límites de descompresión, archivos embebidos, contenido cifrado, firmas y formato. Se requiere un aislamiento adecuado también para la validación de contenido hostil.
5. Solo tras constancia válida se encola una ejecución para el mismo intento, hash y tamaño. El parser se ejecuta aislado, sin red ni credenciales, con imagen/dependencias verificadas, límites y destrucción de sesión; se verifican resultados antes de persistir evidencia. Se prohíben snapshots que contengan documentos y contenido sensible en logs.
6. El coordinador confirma el lease vigente y guarda resultados idempotentes y auditables; vencimientos, interrupciones, intentos y estados terminales se recuperan con límites. No hay procesamiento masivo ni escritura automática en análisis o cotizaciones.

La implementación anterior tiene una dependencia circular: la constancia se exige antes de encolar, pero el puente sintético descarga y escanea después de reclamar un trabajo. Hace falta una etapa de selección/escaneo previa con su propia autorización; no se deben sembrar constancias ficticias en Cloud para resolverlo.

## Gmail QA: separación de privilegios

La función propuesta previamente importaba el cliente service-role y exponía acciones Gmail, cuarentena y descarga en la misma superficie. La revisión automática rechazó su despliegue. Este cambio deja el endpoint específico de #152 como preflight de CORS y respuesta 503 para toda acción, sin importar clientes de servicio ni tocar Gmail o Storage. No se despliega para evitar confundir disponibilidad de CORS con Gmail operativo. La función QA anterior y producción no se modifican.

Para reabrir Gmail QA hacen falta funciones/capacidades separadas por acción, identidad limitada, controles de propietario y organización, límites de respuesta, pruebas negativas y revisión del flujo concreto; los tokens Gmail y acceso de servicio no deben entregarse a lectores. El rechazo no se elude ni se vuelve a intentar con el diseño rechazado.

## Migraciones, costos y pruebas pendientes

Cloud tiene funciones previas registradas bajo versiones que difieren de algunos nombres del repositorio; comparar SQL efectivo y ACL, no registrar equivalencias por nombre. La revisión opcional de #150 y la migración fail-closed de #152 siguen sin aplicar; la última afecta la fuente común y puede bloquear trabajos anteriores. Falta demostrar compatibilidad, respaldo y restauración de Supabase, sin modificar decisiones o recibos existentes.

Vercel publica consumo por CPU activa y memoria aprovisionada en [tarifas y cuotas de Sandbox](https://vercel.com/docs/sandbox/pricing). Su página general indica desde USD 0,128 por hora de CPU activa y USD 0,0212 por GB-hora de memoria, sujeto a plan, consumo incluido, región y vigencia. No se conoce el plan, cuota efectiva o gasto marginal de este proyecto; debe verificarse antes de usarlo y no se ha contratado ni aprovisionado nada. El análisis de confidencialidad debe cubrir región, subprocesadores, retención de logs, archivos y snapshots, y configuración efectiva.

Quedan por implementar identidad y adaptador de mínimo privilegio, fuente de firmas confiable, análisis y validación profunda previos, límites en ejecución, auditoría, recuperación, autorización con caducidad, pruebas sintéticas en el entorno definitivo y QA manual del propietario. No se considera PASS_READY_FOR_MANUAL_QA.


## Avance: lectura acotada y coordinador de escaneo previo

`pilot_cloud_source.py` acepta únicamente una URL firmada de un objeto privado cuyo proyecto, bucket, ruta y alcance coinciden con la selección; rechaza redirecciones, vencimientos superiores a cinco minutos, tamaño/hash incorrectos y uso repetido de la instancia. No posee claves de servicio. La URL es un bearer temporal y sigue siendo reutilizable hasta vencer si se copia; no se registra ni se entrega al parser.

`pilot_attestor.py` descarga y vuelve a comprobar los bytes, ejecuta el guard de ClamAV y solo envía un recibo sin bytes ni URL si el análisis devuelve limpio y las firmas cumplen los controles del guard. La emisión es una pieza de coordinación, **no un emisor operativo confiable completo**: faltan un control plane que autorice selección, emita la capacidad y vincule una identidad mínima y el recibo al lease mediante transacción en Cloud. No existe todavía una función desplegada ni un adaptador operativo de cola. Las pruebas en Actions usan respuestas de Storage simuladas y ClamAV real con fixtures sintéticos; no prueban el servicio Storage Cloud ni Vercel Sandbox. El endpoint y el piloto permanecen cerrados.


## Diagnóstico OIDC VCR — 2026-12-04 (PR #152)

Se agregó `policy: pol_71e4bf43-c385-45a3-99ff-7bc16dd362e4` al paso `vercel/vcr-action/login` y se eliminó la salida intencional del primer intento de diagnóstico; la acción fijada `768239251a1d0187eefddeb7d752d38169a89899` reconoce el input `policy` en `login/action.yml`. Commit de cambio `34a0b3d655ad35e017a03d54637221c7f9e28597`, ejecución [47415871716](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/actions/runs/47415871716).

**Resultado:** `verify-vcr-oidc=FAIL`, HTTP 400 `invalid_request / Not authorized` del intercambio de Vercel incluso al seleccionar la política por ID; el job registró el `policy` correcto y la misma audiencia y subject tradicionales ya contrastados. **No es un problema simplemente de selección automática de política**. Los screenshots del propietario muestran proveedor GitHub Actions, cuenta, repositorio, rama, workflow, audiencia `https://github.com/AlexisCasas`, permisos VCR read-write y proyecto `one-facility` aparentemente correctos, pero no se dispone de respuesta interna de evaluación de reglas del servidor Vercel. No se debe inferir la causa ni ampliar a All Projects/Any Branch/Any Workflow por ensayo y error.

**Bloqueo externo concreto:** solicitar a Vercel soporte una evaluación de la política VCR `pol_71e4bf43-c385-45a3-99ff-7bc16dd362e4` y razón del rechazo OIDC del team `team_L3xyguh5vtsdvJHJsjX4FLVR` (sin compartir JWT); confirmar compatibilidad del scope `Specific Projects` con login y de la ruta de workflow. Solo cuando la causa quede demostrada ejecutar un cambio mínimo y repetir `verify-vcr-oidc`. No publicar imagen ni gastar en registry/Sandbox mientras esté bloqueada la autorización; piloto real NO-GO.
