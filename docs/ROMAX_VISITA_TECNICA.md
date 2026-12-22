# VISIT-01 — Sugerencia de visita técnica en la bandeja de solicitudes

**Estado:** construido y probado con datos sintéticos. **Nada está activado:** la migración no está en Cloud, la
pantalla está apagada (`VITE_ROMAX_VISIT_ENABLED`), no se llamó a ningún modelo de IA, no se tocó Gmail, ni el cron,
ni el piloto, ni presupuestos.

## 1. Qué hace

Para cada solicitud sugiere una de tres opciones y muestra por qué:

| Sugerencia | Cuándo |
| --- | --- |
| **Requiere visita** | El correo pide o menciona una visita técnica, inspección o levantamiento en sitio. |
| **Probablemente no requiere visita** | El correo dice que no hace falta visita, o es un pedido de suministro con cantidades, sin trabajos en sitio, sin adjuntos pendientes y con texto suficiente. |
| **Por definir** | Todo lo demás: el correo no lo dice, es muy corto, dice una cosa y la contraria, habla de visita solo «si fuera necesaria», o hay adjuntos que el sistema no lee. |

- Muestra la **frase del correo** que motivó la sugerencia (asunto, extracto guardado o resumen revisado por una persona).
- Avisa siempre lo que falta: texto corto o ausente, **adjunto sin leer**, adjunto mencionado pero no registrado, visita condicional.
- Una persona de ROMAX **confirma o corrige**. Corregir exige un motivo. Se guarda quién, cuándo, qué sugería la pantalla
  (y con qué versión de reglas, `visit-rules-1`) y la evidencia mostrada. Cada decisión nueva es un registro nuevo; no se
  edita ni se borra nada (historial completo).
- **Filtro «Visita técnica»** en la bandeja: Todas, Requiere, No requiere (o probablemente no), Por definir,
  Sugerencia sin confirmar, Decididas por una persona, Corregidas por una persona. Cada fila muestra su etiqueta.
- **No bloquea** ninguna cotización, **no cambia estados** y **no programa visitas**. Es solo información y un registro.

## 2. Qué ya existía (revisado antes de construir)

- `requests.requires_visit / visit_date / visit_schedule_mode` y `TechnicalVisitDialog`: pertenecen al **formulario de
  solicitudes del cliente** (módulo de mantenimiento), no a las oportunidades comerciales de ROMAX. No sirven para el correo.
- La palabra «visita técnica» ya era una **señal de solicitud comercial** en `ai-engine.ts` (ayuda a reconocer que un
  correo es una solicitud), y las instrucciones de la IA la citan como ejemplo de `quote_request`. Pero **no se guardaba**
  si la solicitud la necesita.
- No existía campo, clasificación ni pantalla para «requiere visita» en `romax_opportunities` ni en las alertas.

## 3. Cómo se calcula (sin IA, sin costo por correo)

La sugerencia se calcula **en la pantalla**, con reglas fijas (`romaxVisit.ts`) sobre texto que el sistema ya guarda:
asunto, extracto del correo (500 caracteres) y el resumen/alcance revisado por una persona. No se guarda la sugerencia
como un hecho; solo la decisión humana y lo que se mostraba en ese momento.

Consecuencias: no hay llamada adicional al modelo; **funciona también para correos ya clasificados** sin reprocesarlos
ni leer Gmail otra vez; y cambiar una regla no exige reprocesar nada. Límite: el extracto guardado es corto (500
caracteres) y los adjuntos no se leen, así que muchas solicitudes quedarán en «Por definir» y el aviso lo dice.

## 4. ¿Podría ir dentro de la clasificación de IA existente, sin una segunda llamada?

**Sí, es posible**, pero hoy no es necesario y no se implementó. Se agregaría un campo `visit {suggestion, reason}` a la
misma respuesta JSON (`ai-provider.ts` ya devuelve `version/intent/evidence/reason` en una sola llamada) y unas líneas a
las instrucciones. Datos reales de uso en Cloud (165 llamadas, solo lectura): entrada media 2 887 tokens, salida media
118 tokens, costo medio 0,0009 USD por correo.

Estimación del cambio: ≈ +100 tokens de entrada (+3,5 %) y ≈ +45 de salida (+38 % de la salida), es decir, de orden
+10 % del costo por correo (depende de los precios configurados; no medido). Requeriría: nuevo `PROMPT_VERSION`, contrato
`parseClassification` tolerante al campo nuevo, guardar la sugerencia (columna nueva en la decisión) y **desplegar la
función Edge** (acción separada, con autorización). La ventaja sería ver el motivo del modelo; la desventaja, que cuesta
en cada correo y solo vale para correos futuros. Recomendación: usar primero las reglas gratuitas, medir cuántas
solicitudes quedan «Por definir» y recién entonces decidir si el campo del modelo vale ese costo.

## 5. Cómo activarlo (cuando ROMAX lo autorice)

1. Revisar y aplicar la migración `20261222120000_romax_visit_decisions.sql` (solo agrega tablas y una función; reversión en `supabase/rollback/`).
2. Definir `VITE_ROMAX_VISIT_ENABLED=true` en el build de producción y desplegar.

Sin la migración, con la variable encendida, la pantalla muestra la sugerencia y el filtro, y avisa que el registro de
decisiones no está disponible; no falla.

## 6. Pruebas

- `tests/romax-visit.test.ts`: reglas (afirmativas, negaciones, contradicción, condicional, adjuntos, textos cortos, evidencia, filtros).
- `tests/ui/visit.test.tsx`: apagado por defecto, etiquetas, filtro, detalle, confirmar, corregir con motivo, historial.
- `supabase/tests/romax_visit_decisions.test.sql`: permisos por rol, aislamiento entre organizaciones, idempotencia,
  conflicto de revisión, corrección sin motivo, inmutabilidad, y que una decisión no cambia el estado de la solicitud.
- Flujo `romax-visit-01.yml`: todo lo anterior, compilación con la función apagada y encendida, y reversión de la migración.
