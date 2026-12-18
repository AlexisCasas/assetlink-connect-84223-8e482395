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

Los pasos 1 y 5 pueden avanzar en GitHub sin decidir el entorno. El 3 necesita además una credencial para `romax_scanner`, que hoy no existe.
