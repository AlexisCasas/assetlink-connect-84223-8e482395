# ROMAX ECO-00A.4 / ECO-00A.5: homologación e importación de costos

Este documento no contiene precios, proveedores ni datos del archivo de origen.

## Diseño

| Pieza | Función |
|---|---|
| `scripts/qa/romax_eco00a_economics.py` | Reglas de las fórmulas del libro: FII, IGV, vigencia, alertas |
| `scripts/qa/romax_eco00a_homologate.py` | Clasificación fila por fila; solo `confirmada` es importable |
| `scripts/qa/romax_eco00a_import.py` | `plan`, `dry-run`, `apply`, `verify`, `rollback` |
| `scripts/qa/romax_eco00a_integration.py` | Prueba de extremo a extremo en una base desechable |

Se usan las tablas existentes (`provider_cost_suppliers`, `provider_cost_rates`); no hay migraciones ni catálogo paralelo.
La escritura va por la API REST como un usuario autenticado, por lo que aplican RLS, privilegios de columna y el
disparador `guard_provider_cost_rate`.

### Decisiones

- Precio vigente en la matriz: `pending_review`. Antecedentes: `draft`. Ninguna tarifa se aprueba.
- Costo original con hasta seis decimales, PEN, IGV incluido (18 %). El precio de venta no se guarda como costo.
- Proveedor solo cuando la fuente trae RUC de 11 dígitos. Se reutiliza por RUC.
- Vigencia: la de cada fila de la fuente; 180 días solo si la fila no la indica.
- Unidad: la del recurso del catálogo; se aceptan grafías equivalentes (ML = M), nunca conversiones.
- Clave de idempotencia en `source_reference` (`ECO00A:` + resumen de código, fecha, RUC y costo).
- Todas las tarifas se insertan en una sola sentencia: se guardan todas o ninguna.
- El registro de lotes (`provider_catalog_import_batches`) no admite escritura de usuarios; el resumen SHA-256 del
  libro queda en `source_notes` de cada tarifa.

## Reglas económicas verificadas en las fórmulas

| Regla | Fórmula del libro |
|---|---|
| FII estándar | `BUSCARV(REDONDEAR(costo,2))`: menos de 500: 30 %; 500 a menos de 1000: 20 %; desde 1000: 15 % |
| FII aplicado | El excepcional, si existe; si no, el estándar |
| Con IGV | `REDONDEAR(costo × (1 + FII), 2)`; recargo sobre costo, no margen sobre venta |
| Sin IGV | `REDONDEAR(con IGV / 1,18, 2)`; el IGV no se suma otra vez |
| Vencimiento | Fecha de consulta + vigencia; aviso 30 días antes |
| Sin costo válido | Menor a 0,01 o vacío: «Precio pendiente de validación» |

Como el tramo se busca con el costo redondeado, un costo de 499,995 cae en el tramo de 500.
Flete y movilización se cotizan aparte y no forman parte del costo importado.

## Procedimiento

Requisitos: quien ejecuta tiene la capacidad `market_cost.manage` en la organización. Quien aprueba debe ser otra
persona con `market_cost.validate` (el sistema impide aprobar lo que uno mismo registró).

```
python romax_eco00a_import.py plan --workbook LIBRO --catalog catalogo.json --out CARPETA_FUERA_DEL_REPO
python romax_eco00a_import.py dry-run --plan plan.json --organization ORG --url URL --key CLAVE_PUBLICABLE --email CORREO
python romax_eco00a_import.py apply   (mismos argumentos) --confirm
python romax_eco00a_import.py verify  (mismos argumentos)
```

`plan` requiere `openpyxl`; los demás comandos solo la biblioteca estándar. La contraseña se escribe en el propio
terminal y no se guarda.

## Reversión

```
python romax_eco00a_import.py rollback (mismos argumentos)            # simulación
python romax_eco00a_import.py rollback (mismos argumentos) --confirm
```

Archiva las tarifas `draft` y `pending_review` de este plan y desactiva los proveedores que creó y quedaron sin uso.
No elimina filas ni toca tarifas ajenas al plan. Una tarifa ya aprobada o rechazada no se modifica y se informa.

## Limitaciones

- Dos ejecuciones de `apply` al mismo tiempo podrían duplicar versiones: ejecutar una sola vez a la vez. `verify`
  detecta duplicados.
- La creación de proveedores y la de tarifas son dos peticiones; repetir `apply` completa una ejecución interrumpida.

## Resultado agregado (2026-12-14)

| Indicador | Resultado |
|---|---|
| Filas de la matriz | 779 |
| Confirmadas y compatibles | 736 |
| Pendientes: ambigua / diferencia de unidad / pendiente de revisión | 23 / 10 / 10 |
| Materiales nuevos | 0 |
| Con costo positivo | 245 (precios calculados iguales a los del libro) |
| Importables | 240 materiales, 265 versiones (240 vigentes en la matriz y 25 antecedentes) |
| Con costo pero sin homologar | 5 materiales |
| Sin costo válido | 534 |
| Registro histórico repetido exacto | 1 |
| Vigentes en la matriz ya vencidos / por vencer | 181 / 25 |

**Estado:** ECO-00A.4 completado. ECO-00A.5 desarrollado y probado en una base desechable; **la escritura en Cloud está
pendiente**: ningún usuario de la organización tiene aún `market_cost.manage`, y conceder ese permiso corresponde al
propietario. Cloud no se modificó.

Decisión comercial abierta: casi todas las filas indican 120 días de vigencia y el parámetro general indica 180.
Se respeta la fila (vence antes).
