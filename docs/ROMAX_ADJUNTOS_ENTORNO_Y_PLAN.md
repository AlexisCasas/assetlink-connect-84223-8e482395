# Adjuntos ROMAX — entorno aislado y plan hasta la cotización asistida

Fecha: 2026-12-18. Nada contratado. Sin documentos reales. Precios de lista en moneda original, sin impuestos.

## 1. Requisito que condiciona el costo

ClamAV pide como mínimo 3 GiB de RAM ([documentación](https://docs.clamav.net/)). Además, el lector corre en un contenedor de 256 MB sin red. Un entorno de menos de 4 GB no sirve.

## 2. Alternativas

| | A. Servidor pequeño dedicado | B. Vercel Sandbox | C. Cloud Run Jobs |
|---|---|---|---|
| Qué es | Máquina propia de 4–8 GB, siempre encendida | Máquina virtual efímera por documento | Contenedor efímero por documento |
| Costo de referencia | Hetzner CX23 (4 GB) ≈ €5,49/mes, CX33 (8 GB) ≈ €8,49/mes, más IPv4 ≈ €0,50 | 4 GB: ≈ USD 0,085 por hora de memoria, más USD 0,128 por hora de CPU activa; el plan Pro incluye USD 20 de crédito mensual | 1 vCPU + 4 GiB: ≈ USD 0,09 por hora; nivel gratuito mensual de 240 000 vCPU-s y 450 000 GiB-s |
| A 500 documentos/mes de 2 min cada uno | costo fijo | ≈ USD 3,5, dentro del crédito | dentro del nivel gratuito |
| Antivirus | firmas residentes, actualización programada | cargar firmas en cada ejecución o mantener una instantánea | igual que B |
| Aislamiento | hay que construirlo y mantenerlo | microVM administrada; los contenedores actuales habría que adaptarlos | gVisor administrado; no ejecuta Docker dentro, habría que separar el lector |
| Operación | parches, alertas y accesos a cargo de ROMAX | baja | media |

Fuentes: [Vercel Sandbox](https://vercel.com/docs/sandbox/pricing) (actualizada 2026-12-16, región `iad1`), [Cloud Run](https://cloud.google.com/run/pricing) (tarifas de `us-central1`; São Paulo es de otro nivel y no se obtuvo su precio), [Hetzner](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/) (cifras tomadas de fuentes secundarias porque la página no se pudo leer: confirmarlas y verificar disponibilidad). Las estimaciones por documento son supuestos, no mediciones.

## 3. Recomendación

Para el piloto, **A**: un servidor dedicado de 8 GB, usado solo para esto. Reutiliza sin cambios los contenedores y el cliente ClamAV que ya pasan CI, y el costo es fijo y bajo. Su contra es la operación: si nadie en ROMAX la asume, evaluar B antes que C.

## 4. Decisiones pendientes

1. Proveedor, región (ubicación de los datos de clientes) y tope mensual.
2. Quién aplica parches y recibe alertas.
3. Plazo de conservación y borrado de copias.
4. Descarga sin escanear: apagar o aceptar temporalmente.
5. Si algún contenido puede enviarse a un proveedor de IA (hoy: no).

## 5. Plan hasta la cotización asistida

| Paso | Entrega | Se apoya en | Se da por hecho cuando |
|---|---|---|---|
| 0 | Constancia obligatoria (#217) | cola 4E | CI verde y migración aprobada |
| 1 | Integrar lectores seguros y compatibilidad | #207, #209, #210 | medidos con archivos sintéticos guardados desde Office |
| 2 | Entorno aislado y firmas | decisión de la sección 4 | EICAR bloqueado y firmas vencidas detienen el trabajo |
| 3 | Adaptador: escanear → constancia → leer → `finish` | `secure_pipeline`, `clamav_guard` | recorrido completo con archivos sintéticos en una base aislada |
| 4 | El propietario elige un documento y ve estado y evidencia | `RequestExtraction`, `ExtractionReview` | sin lectura automática |
| 5 | Propuestas revisadas → borrador de análisis | #211, #212 (resolver conflicto en `OpportunitiesView.tsx`) | solo aceptadas o corregidas; no sobrescribe |
| 6 | Origen y estado de precio por partida; conservar precios al versionar | análisis y cotización V2 | migración nueva y pruebas |
| 7 | Cotización asistida: partidas y cantidades del análisis, precios del catálogo o de una persona | catálogo ROMAX | nunca inventa precios ni cantidades; envío manual |
| 8 | Piloto con un documento real autorizado | 1–5 | autorización expresa y reversión probada |

Los pasos 1 y 5 pueden avanzar en GitHub sin decidir el entorno. El 3 usa usuarios de la API (`romax_scan_api`, `romax_work_api`, `romax_reader`), que hoy no existen; ver `ROMAX_ADJUNTOS_PROCESOS.md`.

## 6. Antes de crear credenciales

Todo esto en un proyecto de pruebas separado, nunca en producción. Ninguna casilla está cumplida.

- [ ] Decisiones de la sección 4: proveedor, región, tope de gasto y persona responsable.
- [ ] Proyecto de pruebas sin datos de clientes, con las migraciones candidatas y la marca de pruebas.
- [ ] Revisar quién tiene acceso de propietario y la clave de servicio de ese proyecto: con acceso SQL se pueden añadir secretos de firma.
- [ ] `net` fuera de los esquemas expuestos; ningún acceso SQL para los servicios; ningún secreto reutilizable en tareas que usen `pg_net`.
- [ ] Dónde se generan, guardan, rotan y revocan las tres contraseñas y el secreto de firma, y quién puede leerlos. Nunca en el repositorio ni en el historial de comandos.
- [ ] Registro público de usuarios desactivado en el proyecto de pruebas.
- [ ] Servidor con los tres usuarios de Linux, reinicio automático del lanzador y Docker sin privilegios probado (o su riesgo aceptado por escrito).

## 7. Antes de procesar adjuntos reales

- [ ] Recorrido completo en el servidor de pruebas con archivos sintéticos: EICAR bloqueado, firmas vencidas detienen el trabajo, reinicios y caídas.
- [ ] Funciones que lanzan `40001` y se llaman por la API: envolverlas o cambiar el código, con prueba (PostgREST puede reintentarlas sin fin).
- [ ] Salida de red del servidor limitada y comprobada desde dentro.
- [ ] Alertas: antivirus caído, firmas atrasadas, trabajos detenidos, constancias rechazadas.
- [ ] Plazo de conservación y borrado de copias; procedimiento de incidente y de reversión probado.
- [ ] La descarga sin escanear, apagada o su riesgo aceptado.
- [ ] Autorización expresa del responsable y del cliente para el primer documento.
- [ ] Revisión de seguridad por una persona distinta de quien lo construyó. Las pruebas automáticas no la sustituyen.
