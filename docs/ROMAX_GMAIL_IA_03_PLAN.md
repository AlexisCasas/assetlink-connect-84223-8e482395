# GMAIL-IA-03 — Benchmark comercial en modo sombra (plan)

Estado: **propuesta, pendiente de aprobación** (11/12/2026). Este documento no cambia código, base de datos ni configuración.

## 1. Objetivo
Medir con correos reales y validación humana si Gemini 3.1 Flash-Lite detecta las solicitudes de cotización de ROMAX, antes de permitirle cualquier efecto operativo.

## 2. Auditoría de incrementos (11/12/2026)

| PR | Incremento | Base | CI | Estado en Cloud |
|---|---|---|---|---|
| #160 | HIST-01 ventas confirmadas | `productization/mvp` | **3 checks en rojo** (los corrige #167) | Migración `20261205231437` **ya aplicada** |
| #167 | HIST-01-FIX | rama de #160 | 4 ejecuciones manuales aprobadas | Nada que aplicar |
| #161 | IA-00 hoja de ruta | `productization/mvp` | Solo documentación | — |
| #162 | IA-01A contrato y política | `productization/mvp` | Aprobado, incluido el CI completo | — |
| #163 | IA-01B cola | #162 | Aprobado | No aplicado |
| #164 | IA-01C motor transaccional | #163 | Aprobado; commit con metadatos a sanear | No aplicado |
| #165 | IA-01D trazabilidad | #164 | Aprobado | No aplicado |
| #166 | IA-01E migración y QA | #165 | Aprobado | Migración `20261211190000` no aplicada |
| #168 | IA-01E-FIX integración Gmail | #166 | Aprobado | Worker no desplegado |
| #169 | IA-02A adaptador universal | #168 | Aprobado | — |
| #170 | IA-02B Gemini | #169 | Aprobado | Solo `romax-ai-smoke`, apagada |

### Dependencias
```
productization/mvp ─┬─ #160 ◄── #167
                    ├─ #161
                    └─ #162 ◄─ #163 ◄─ #164 ◄─ #165 ◄─ #166 ◄─ #168 ◄─ #169 ◄─ #170
```
- La cadena de IA no contiene #160 y no comparten archivos; la fusión simulada de #167 con #170 no tiene conflictos. **No se ha ejecutado CI sobre ambas juntas.**
- Cloud tiene la migración `20261205231437`, pero `productization/mvp` no tiene su archivo. Hasta fusionar #160, el repositorio no refleja Cloud.
- La migración de IA tiene fecha posterior (`20261211190000`), así que el orden es #160 primero.
- #163 a #170 no pasaron el CI multiempresa completo porque su base no es `productization/mvp`.
- Fuera de esta cadena hay PR antiguos abiertos (#154 con un check en rojo, #158, #159, #119, #124, #125 y #133–#152). No bloquean IA-03.

### Límites conocidos que este plan atiende
1. No se verifica SPF, DKIM ni DMARC.
2. No hay pantalla ni función para resolver alertas. Una alerta pendiente impide crear oportunidades en esa conversación.
3. No existe modo sombra: el motor actual escribe alertas y decisiones, y cada mensaje admite una sola decisión definitiva.
4. La precisión con correos reales no se ha medido.

## 3. Modo sombra

Gemini clasifica y se registra lo que **habría** hecho. No crea ni modifica oportunidades, alertas, decisiones ni la cola.

```
Persona (owner/admin)
  └─ crea una corrida y elige el rango de fechas
romax-gmail-ai-shadow  (función nueva, manual)
  ├─ Gmail: solo lectura
  ├─ guarda los identificadores de la muestra
  ├─ la persona etiqueta cada correo SIN ver la respuesta de la IA
  ├─ enmascara correos, teléfonos y RUC/DNI
  ├─ Gemini clasifica
  ├─ aplica la misma política (decide) en memoria
  └─ escribe solo en las tablas *_shadow_*
```

### Garantías
| Garantía | Cómo se cumple |
|---|---|
| Sin efectos comerciales | Función separada que no importa el worker ni llama a `romax_gmail_ai_apply` |
| Comprobado, no supuesto | Prueba en CI: oportunidades, alertas, decisiones y cola idénticas antes y después |
| Solo manual | Sin cron; interruptor propio `ROMAX_AI_SHADOW_ENABLED`, apagado por defecto |
| `ROMAX_AI_ENABLED` | Sigue en `false` |
| Quién puede ejecutarlo | Sesión de usuario con rol owner o admin, verificado en el servidor |
| Gasto | Tope por corrida de USD 2 y máximo 330 correos, reservado en base de datos |
| Contenido | No se guardan ni registran cuerpos; no se envían adjuntos; solo un extracto de 300 caracteres como evidencia |
| Retención | Extractos borrados 30 días después de cerrar el benchmark |

### Datos (migración nueva, solo aditiva, con RLS)
- `romax_gmail_ai_shadow_runs`: organización, modelo, versión del prompt, tope de gasto, estado, autor.
- `romax_gmail_ai_shadow_items`: identificadores de Gmail, grupo de muestreo, etiqueta humana y autor, predicción, acción que habría tomado, extracto, resultado de autenticidad, tokens, costo y latencia.

No depende de la migración de IA `20261211190000`.

## 4. Benchmark

### Muestra
| Grupo (selección previa) | Correos |
|---|---|
| Piloto, para ajustar el prompt | 30 |
| Probables solicitudes de cotización | 100 |
| Seguimientos, ajustes, adjudicaciones, operativos | 60 |
| No comerciales y publicidad | 100 |
| Casos difíciles (reenvíos, hilos largos, ambiguos) | 40 |

La verdad la fija la etiqueta humana, no el grupo. El prompt se congela después del piloto; si cambia después de evaluar, se necesita muestra nueva.

### Validación humana
- Una persona de ROMAX etiqueta a ciegas: intención y «¿debe crear una oportunidad?».
- Revisa después los desacuerdos y puede corregir su etiqueta, dejando constancia.
- Esfuerzo estimado: 3 a 4 horas.

### Criterios de aceptación propuestos
| Métrica | Mínimo |
|---|---|
| Solicitudes reales detectadas (recall) | ≥ 95 % |
| Aciertos entre lo marcado como solicitud (precisión) | ≥ 85 % |
| Solicitudes reales que habrían sido descartadas | 0 |
| Respuestas válidas (JSON y evidencia literal) | ≥ 98 % |
| Cambios en datos comerciales | 0 |

El informe publica solo cifras agregadas. Se mide también la regla de texto actual sin IA, como referencia.

### Costo
La prueba sintética costó USD 0.0002 por correo corto. Para 330 correos reales se estima menos de USD 0.50; peor caso, unos USD 1.50. Tope: USD 2.

### Privacidad
Es la primera vez que contenido real de clientes sale hacia Google. Requiere autorización explícita del responsable, que además debe confirmar que los compromisos con clientes y la normativa peruana de datos personales lo permiten. Se usa la API de pago, cuyos datos Google indica que no emplea para entrenar.

## 5. Correcciones pendientes

### 5.1 Autenticidad del remitente (en 03A)
- Leer la cabecera `Authentication-Results` que añade Gmail: solo la primera cuyo servidor sea `mx.google.com`; las demás pueden estar falsificadas.
- Autenticado = `dmarc=pass` para el dominio del `From`, o `dkim=pass` con dominio alineado. Más de un `From` = no autenticado.
- Un remitente no autenticado nunca crea ni vincula: alerta `unauthenticated_sender`. Se comprueba también dentro de `romax_gmail_ai_apply`.
- Pruebas con cabeceras sintéticas, incluidas falsificadas. En sombra se mide cuántos correos legítimos fallarían.

### 5.2 Integración del PR #160 (en 03B, requiere autorización de merge)
1. Fusionar #167 en la rama de #160 y confirmar el CI completo en verde.
2. Fusionar #160 en `productization/mvp`. **Esto previsiblemente despliega el frontend en producción.** La base de datos no cambia.
3. Actualizar la cadena de IA y ejecutar el CI completo sobre la combinación.

Conviene avisar antes a quien creó #160.

### 5.3 Metadatos del commit de IA-01C (en 03B, requiere decisión)
Un commit de #164 expone metadatos del servidor en un repositorio público.

| Opción | Efecto |
|---|---|
| **A. Un PR consolidado con squash (recomendada)** | El commit no entra en `productization/mvp`. #162–#170 se cierran como reemplazados. Sin force push |
| B. Reescribir autor y force push de las ramas apiladas | Conserva el historial detallado; requiere force push de 6 ramas o más |

En ambas, el commit sigue accesible por su identificador hasta que GitHub Support lo purgue.

### 5.4 Pantalla de alertas (en 03F, después de aprobar el benchmark)
- Vista «Revisión IA» junto a Oportunidades: alertas pendientes, motivo en español, extracto y oportunidades candidatas.
- Acciones: descartar, vincular a una oportunidad, confirmar como solicitud nueva.
- Función en base de datos `security invoker` con RLS y registro inmutable de quién resolvió.
- Reutiliza los componentes de la pantalla de etiquetado de 03A.

## 6. Incrementos y compuertas

| Paso | Contenido | Toca producción | Autorización necesaria |
|---|---|---|---|
| **03A** | Autenticidad del remitente, función y tablas de sombra, pantalla de etiquetado, cálculo de métricas. Solo datos sintéticos y CI | No | Aprobar este plan |
| 03B | Integrar #160 y consolidar la cadena de IA | Sí (frontend) | Merges |
| 03C | Aplicar la migración de sombra y desplegar función y pantalla, apagadas | Sí | Migración y despliegue |
| 03D | Piloto: 30 correos reales | Lectura | Enviar correos reales a Gemini |
| 03E | Evaluación de 300 correos e informe | Lectura | Continuar tras el piloto |
| 03F | Pantalla de alertas y decisión sobre activar alertas reales | Sí | Según resultado |

El cron y las acciones automáticas quedan fuera de GMAIL-IA-03.

## 7. Decisiones del responsable
1. ¿Se aprueba 03A?
2. Metadatos: ¿opción A o B?
3. ¿Quién etiqueta los correos?
4. ¿Se aceptan los criterios de la sección 4?
