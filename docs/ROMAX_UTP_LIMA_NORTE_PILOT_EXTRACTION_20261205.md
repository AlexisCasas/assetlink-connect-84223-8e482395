# ROMAX R3-GMAIL — piloto UTP Lima Norte, extracción verificada (05-dic-2026)

**Origen**: adjunto Excel de Gmail para oportunidad `SC-0000157486-2026` (identificador de oportunidad `8491ae33-d8c3-4e74-9615-49361640e1fb`). Inspección controlada del archivo original, hoja **Alcance**, celdas **B12**, **B14**, **B16**; hoja **OPT** auxiliar, **no** convertir filas de catálogos de especialidades en partidas de esta solicitud. Se excluyen datos de contacto y dirección personal de la documentación GitHub.

**Servicio descrito**: correctivo de reemplazo de **7 mallas de hilo** en balcones de Torre B. Enumeración literal de ubicaciones (una por cada una de las siete):
1. 10 B Varones
2. 12 B Damas
3. 12 B Varones
4. 13 B Varones
5. 14 B Varones
6. 15 B Varones
7. 15 B Damas

**Cantidad**: total explícito 7 mallas; repartir 1 por ubicación es una hipótesis para presupuestar que debe confirmarse en la visita; tampoco se indican medidas de malla, material exacto, fijaciones, alturas ni costos. Entregables solicitados: informe del trabajo y del servicio realizado. Se requiere visita técnica. La hoja declara «servicio alto riesgo: NO», pero los trabajos en balcones deben evaluarse según condiciones reales.

**Alerta de datos**: la hoja incluye fechas de visita en abril/2026 y fecha máxima de ejecución noviembre/2026, anteriores al correo comercial de diciembre/2026. No tratarlas como vigentes ni corregirlas automáticamente.

**Estado de infraestructura verificado**: los dos adjuntos del expediente figuran `availability_status=quarantined`, `scan_status=pending`. El Excel es un archivo XLSX ~1.14 MiB; `romax_extract_private.jobs` no registra ejecución para este expediente. Se logró extracción *fuera de la plataforma*, desde el adjunto original conectado en Gmail; **no se ha desplegado un worker de extracción en One Facility**. No insertar resultados aparentando un procesamiento automático ni escribir directamente en tablas privadas de evidencia. El PR #152 mantiene bloqueante VCR/OIDC y su QA de ClamAV/Sandbox.

**Decisión del usuario**: acepta expresamente el riesgo de procesar un Excel de este piloto sin antivirus previo. Aplicar esta excepción como decisión de alcance **por expediente y por adjunto**; no habilitar descarga sin escaneo global ni procesado para todos los usuarios, evitar ingesta pública, no convertir en política general. El procesamiento futuro in-platform requiere una vía ejecutable bajo permisos y aislamiento acotados, con trazabilidad de hash, límites de recursos, revisión humana, errores y rollback.

**Resultado útil inmediato**: matriz preliminar de 7 ambientes, cantidad total 7, campos de precio unitario pendientes y alerta de visita. Debe cargarse manualmente al análisis técnico solo después de verificar la revisión de cantidades/ubicaciones. No hay cotización monetaria aprobada ni materiales calculados.
