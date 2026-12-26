# ROMAX DOC-IA-00 — Diseño y ruta de implementación
Fecha: 2026-12-14. Estado: diseño propuesto; NO-GO para documentos reales.
Base: productization/mvp, posterior a ACT-05 (#203). No modificar Gmail IA, su piloto, presupuesto ni cron.

## Evidencia y alcance
- #151: plan maestro de cotizaciones; #153 integró #132–#150, excluyendo #152.
- #152 (HEAD ee8872b7): lectores PDF/XLSX/DOCX/TXT, ClamAV real y pruebas sintéticas; no integrado ni desplegado. Su documentación registra bloqueo OIDC VCR, falta de emisor confiable y adaptador Cloud. No fusionar íntegramente esa rama antigua.
- #157: análisis y cotización versionados, PDF corporativo y revisión comercial ya existentes.
- #192: matriz económica abierta, fuera de este incremento.
- Cloud: existen romax_opportunity_attachments, romax_opportunity_analyses, romax_opportunity_analysis_items, romax_opportunity_quote_versions y tablas de histórico. Inventario de metadatos, no evidencia de disponibilidad de worker.
- La autorización de Gemini para correo enmascarado no equivale a autorización para enviar documentos comerciales.

## Decisiones de diseño
D01 reutilizar lectores, evidencia y revisión existentes, mediante port selectivo desde #152.
D02 utilizar Gemini detrás de adaptador independiente; modelo, tratamiento de datos y presupuesto documental sujetos a aprobación antes de llamadas reales.
D03 fail-closed: escaneo vigente ligado a hash, tamaño, versión, organización y lease antes de parsear; sin descarga al usuario de archivos no escaneados.
D04 lanzamiento manual por propietario autorizado, documento individual; sin procesamiento masivo.
D05 evidencia literal con página/hoja/celda o ubicación verificable. No atribuir evidencia inexistente.
D06 distinguir explícito, inferido y faltante; contradicciones y cobertura parcial visibles.
D07 propuestas no modifican análisis ni cotizaciones automáticamente; aceptación humana versionada.
D08 presupuesto documental independiente, sin consumir el cupo de Gmail; reservar antes de llamada, conciliar uso e impedir reintentos duplicados.
D09 original inmutable, control tenant, idempotencia por fuente/versión/parser/modelo/prompt, auditoría sin contenido sensible.
D10 separar releases, flags, credenciales y cola del piloto Gmail.

## Arquitectura candidata (no aprobada para operación)
Mantener GitHub/Vercel/Supabase. No usar VPS de otros proyectos. Vercel Sandbox con imagen verificada es candidato, no decisión de contratación. La prueba previa de Sandbox no incluyó ClamAV/PDF y el registro de imagen quedó bloqueado por OIDC. No ampliar permisos ni usar tokens permanentes para eludirlo. Antes de elegir, verificar capacidades, región, coste, retención, política OIDC y actualización autenticada de firmas. Si no es viable, elevar alternativas y costes para aprobación.

Flujo: selección autorizada -> cuarentena/objeto privado -> capacidad acotada al objeto -> verificación de bytes -> escaneo -> recibo transaccional emitido por identidad restringida -> validación profunda -> parser aislado sin red ni secretos -> evidencia normalizada -> minimización/enmascaramiento -> adaptador Gemini con presupuesto separado -> propuestas -> revisión humana -> nueva versión técnica. El parser no puede invocar IA ni ejecutar instrucciones embebidas. El adaptador no recibe binarios por defecto. PDF escaneado, imágenes, formatos no admitidos o contenido ilegible: cobertura parcial/manual hasta prueba específica. Nunca confiar en MIME, nombre o texto del documento como autorización.

## Incrementos
01A: inventario y port selectivo del código #152, pruebas sintéticas, contrato de seguridad y matriz de compatibilidad sobre base actual; sin Cloud ni llamadas externas.
01B: viabilidad de imagen y OIDC; aprobación separada de infraestructura/coste y pruebas sintéticas en destino. 
01C: identidad de emisor, capacidades de objeto, leases, recibos, recuperación y aislamiento tenant; migraciones en repo, pruebas de instalación y upgrade, sin Cloud hasta autorización.
02: adaptador Gemini documental simulado, esquema estricto y validación de citas; datos reales y presupuesto sujetos a aprobación.
03: propuestas técnicas con cantidades/unidades/alcance y evidencia; sin inventar precios ni completar faltantes.
04: reutilizar interfaz de revisión, aceptar/corregir/rechazar y versionar sin sobreescribir historial.
05: QA sintético integral y piloto individual real autorizado; evaluar PDF, XLSX, DOCX, TXT y cobertura parcial. Imágenes/OCR requieren validación adicional.
Después: HIST-03, TEC-01, ECO-01 y GO-01, conciliando nomenclatura con #151 y #192 antes de ejecutar.

## Gates verificables
G01: CI existente y nuevas pruebas verdes sobre base actual; no regresión Gmail ni otros tenants.
G02: EICAR, scanner caído, firmas caducadas, hash/tamaño divergentes, archivo corrupto y veredicto desconocido bloquean antes del parser.
G03: rechazar acceso cross-tenant, capacidad vencida, redirección, lease expirado, recibo falso/repetido y permisos de aplicación para emitir recibos.
G04: límites de bytes, expansión, tiempo, memoria y salida; sin red ni credenciales en parser; limpieza verificable.
G05: fixtures de los cuatro formatos, evidencia exacta, cobertura parcial, instrucciones maliciosas en documento tratadas como datos; respuestas IA inválidas o sin evidencia rechazadas.
G06: idempotencia, concurrencia, reinicio/recuperación, presupuesto y rollback; conservar versiones y auditoría.
G07: respaldo/restauración verificado, revisión de privacidad y tratamiento del proveedor, aprobación explícita para infraestructura y Cloud, ensayo sintético de extremo a extremo en destino antes de archivos reales.
G08: QA manual propietario con selección individual; ninguna escritura automática en análisis aprobado ni cotización.

## Estado
DOC-IA-00: diseño documentado; selección operativa e inventario de código/migraciones detallado pendientes. DOC-IA-01A es el siguiente trabajo de código. Este PR solo documenta, no instala servicios, no habilita flags, no procesa documentos reales, no llama Gemini ni toca producción. No declarar PASS operativo.
