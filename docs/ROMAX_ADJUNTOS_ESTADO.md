# Adjuntos ROMAX — estado de la cadena integrada

Fecha: 2026-12-18. Candidato de integración: cadena DOC-IA (#207, #209–#212) sobre `productization/mvp` más la constancia de escaneo (#217). Solo archivos y datos sintéticos. Sin Cloud, despliegue ni documentos reales.

> Actualización: las dos rutas descritas aquí se unieron en una. Los brokers y la versión v1 ya no existen. Ver `ROMAX_ADJUNTOS_RUTA_UNICA.md`.

## Qué impide leer un archivo sin constancia

| Camino | Control | Prueba |
|---|---|---|
| Brokers de cola (PDF, XLSX, DOCX, TXT) | la base rechaza `claim` sin constancia vigente del archivo exacto; el broker no llega a pedir los bytes | `scripts/qa/romax_scan_gate_e2e.py` |
| Archivo cambiado después del escaneo | el broker compara tamaño y SHA-256 antes de entregar al lector | misma prueba |
| `secure_pipeline.read_document` | exige veredicto limpio de esos bytes con firmas de menos de 48 horas | `test_secure_pipeline.py` |
| Publicación | la base rechaza resultados si la constancia venció o hubo detección | `supabase/tests/romax_scan_receipt.test.sql` |
| Permisos | solo `romax_scanner` certifica; ni `service_role` ni un usuario pueden | ambas pruebas de base |

## Límites que siguen abiertos

- El control está en la orquestación. Las funciones de lectura (`extract`) no comprueban nada: quien ejecute código en el host puede llamarlas.
- Si una detección llega **después** de `claim`, el archivo puede leerse dentro del contenedor, pero no se publica nada.
- La base confía en el emisor: no puede comprobar que de verdad haya escaneado.
- Hay dos caminos (broker de cola y `secure_pipeline`) con controles distintos. El adaptador debe unirlos en uno.
- Las reglas de los lectores cambiaron y la versión (`*-restricted-v1`) no. Subirla antes de usar la cola.
- La descarga de adjuntos sin escanear sigue existiendo en la interfaz; no se verificó su activación en producción.

## Listo y pendiente

| Parte | Listo en el repositorio | Falta |
|---|---|---|
| Antivirus | cliente ClamAV, probado con ClamAV real en CI; tabla y reglas de constancia | servidor, actualización de firmas, emisor con credencial para `romax_scanner` |
| Entorno aislado | imágenes de lectores sin red, probadas en CI | proveedor y presupuesto; imagen fijada y analizada; acceso de un solo objeto |
| Adaptador | brokers sintéticos con lista de archivos permitidos | unir escaneo, constancia, lectura y `finish`; reintentos y alertas |
| Revisión humana | cola, evidencia, propuestas y pantalla (apagada) | elegir un documento desde la interfaz; activar para el propietario |
| Análisis técnico | botón «Agregar al borrador» con propuestas aceptadas | estado de precio y origen por partida; conservar precios al versionar |

Plan y costos: `ROMAX_ADJUNTOS_ENTORNO_Y_PLAN.md`.
