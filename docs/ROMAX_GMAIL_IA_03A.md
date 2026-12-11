# ROMAX GMAIL-IA-03A: autenticidad de remitentes y evaluación en modo sombra

Plan: `docs/ROMAX_GMAIL_IA_03_PLAN.md`. Todo se construyó y probó **solo con datos sintéticos**.
No se aplicó ninguna migración en Cloud, no se desplegó ninguna función, no se activó cron y no se
envió ningún correo real a Gemini. `ROMAX_AI_ENABLED` sigue en `false`.

## 1. Autenticidad de remitentes

`supabase/functions/romax-gmail-connection/ai-sender-auth.ts`

- Solo se cree el primer encabezado `Authentication-Results` y solo si lo firma `mx.google.com`.
  Los demás llegaron con el mensaje y pueden estar falsificados.
- **Autenticado:** DMARC `pass` para el dominio del `From`; o, sin veredicto DMARC, DKIM `pass`
  con exactamente ese dominio; o un mensaje enviado por el propio buzón.
- **SPF** solo cuenta en contra: habla del sobre, no del `From` que ve la persona.
- Cualquier duda (varios `From`, encabezado ausente, ajeno o mal formado, alineación solo por
  subdominio) da `failed` o `unknown`, y ambos van a **revisión humana** (`unauthenticated_sender`).
- La regla se aplica en el motor y otra vez dentro de `romax_gmail_ai_apply`: sin
  `sender_authenticated = true` no se crea ni se vincula nada.

## 2. Modo sombra

Función nueva `romax-gmail-ai-shadow` (no desplegada). Ejecuta el motor real con todos los efectos
reemplazados: la decisión se anota en la evaluación y no se aplica.

- Apagada salvo `ROMAX_AI_SHADOW_ENABLED=true`. No necesita `ROMAX_AI_ENABLED=true`.
- Requiere sesión de un `owner` o `admin` de la organización dueña del buzón.
- Gmail solo en lectura. No importa el worker ni toca `romax_opportunities` ni las tablas
  `romax_gmail_ai_*`. La CI compara esos datos antes y después, byte por byte.

## 3. Tablas

Migración `20261211170904_romax_ai_shadow_evaluation.sql`, aditiva e independiente del motor.

| Tabla (`romax_ai_shadow_*`) | Contenido |
| --- | --- |
| `runs` | evaluación: tipo, semilla, rango, modelo, versión de instrucciones, presupuesto, autor y fechas |
| `items` | identificadores de Gmail, huella y posición; sin asunto ni cuerpo |
| `labels` | etiquetas humanas, versionadas e inmutables, con autor y marca «después de ver resultados» |
| `predictions` | respuesta de la IA, decisión que habría tomado, reglas actuales, autenticidad, tokens, costo |
| `usage` | reservas y consumo real |
| `evidence` | extracto enmascarado (máximo 300 caracteres), borrable |
| `examples` | correcciones validadas, versionadas |

Todas con RLS. El navegador solo lee, y solo `owner`/`admin` de su organización. Las escrituras
pasan por funciones `security invoker` reservadas al servidor.

## 4. Etiquetado a ciegas

Pestaña **Evaluación IA** en Solicitudes comerciales, oculta salvo
`VITE_ROMAX_AI_EVALUATION_ENABLED=true`.

1. Crear evaluación (piloto de 30 o evaluación de 300) sobre un rango de fechas pasado.
2. Preparar muestra.
3. Etiquetar: «¿Qué es este correo?» y «¿Debe crear una oportunidad nueva?».
4. Ejecutar la IA (solo devuelve contadores).
5. Ver resultados: solo cuando todo está etiquetado. La base de datos impide leer las
   predicciones antes, no solo la pantalla.
6. Revisar desacuerdos; cada corrección es una versión nueva. Cerrar.

## 5. Muestra

- Orden fijado por `SHA-256(semilla + conversación)`: misma semilla y mismos correos, misma muestra.
- Un mensaje por conversación. Una conversación, o un texto repetido, se usa una sola vez en toda
  la historia de la organización: piloto y evaluación no comparten ninguna.
- Cupos por grupo (oculto a quien etiqueta): solicitud probable 100, otro comercial 60, no
  comercial 100, casos difíciles 40. Piloto: 10, 6, 10, 4.

## 6. Ejemplos validados

Solo los ítems de un **piloto** ya revisado pueden guardarse como ejemplo; la base de datos rechaza
los de la evaluación. Cada corrección crea una versión y retira la anterior. En 03A se conservan;
todavía **no** se insertan en las instrucciones de la IA.

## 7. Métricas

Recall, precisión, falsos positivos y negativos de «solicitud de cotización», para la IA (etiqueta
final y etiqueta a ciegas) y para las reglas actuales; matriz de confusión, tokens, costo y latencia.

| Criterio | Exigido |
| --- | --- |
| Recall de solicitudes | ≥ 95 % |
| Precisión | ≥ 85 % |
| Solicitudes reales que se descartarían | 0 |
| Respuestas válidas | ≥ 98 % |
| Gasto total de evaluaciones | ≤ USD 2 (reservado en la base antes de cada llamada) |
| Cambios en oportunidades, alertas y cola | 0 (prueba de CI) |

El veredicto solo existe para una evaluación completa; un piloto es «no concluyente».

## 8. Protección de datos y retención

- Antes de llegar a Gemini, a la pantalla o a la base se ocultan correos, enlaces, teléfonos, RUC,
  DNI y cuentas. Las referencias `SC-`/`RMX-` y las fechas se conservan.
- No se guardan cuerpos ni asuntos; no se descargan adjuntos; no se escribe nada en logs.
- Extractos: se borran 30 días después de cerrar la evaluación (90 días como máximo).
  Texto de ejemplos: 1 año, o 30 días si fue reemplazado. El borrado se ejecuta al abrir la
  pantalla; no hay cron.

## 9. Límites conocidos

- Los criterios están **implementados, no medidos**: con datos sintéticos y una IA simulada no se
  puede saber si Gemini los cumple. Eso se mide en 03D y 03E.
- El enmascarado no detecta nombres de personas ni de empresas.
- La muestra es estratificada: la precisión medida no es la que se vería con la mezcla real.
- La verificación estricta enviará a revisión correos legítimos reenviados por listas o firmados
  por un subdominio. El piloto dirá cuántos (se reporta el conteo por estado).
- Si se borran correos del rango mientras se prepara la muestra, hay que crear otra evaluación.

## 10. Para activarlo (03C, requiere autorización)

1. Aplicar `20261211170904_romax_ai_shadow_evaluation.sql`.
2. Desplegar solo `romax-gmail-ai-shadow`, con verificación JWT.
3. Secreto `ROMAX_AI_SHADOW_ENABLED=true` en Supabase.
4. `VITE_ROMAX_AI_EVALUATION_ENABLED=true` en Vercel (requiere el frontend publicado).

Reversión: apagar el secreto. `supabase/qa/gmail-ia-03a/rollback.sql` elimina las tablas y se
niega si ya hay etiquetas humanas.

## 11. Consolidación con squash (opción A, preparada, NO ejecutada)

Estado verificado el 2026-12-11: la punta de la cadena se fusiona sin conflictos con
`productization/mvp` y con la rama de #167.

Orden: primero #167 → rama de #160 → `productization/mvp`. Después:

```bash
git fetch origin
git switch -c feature/romax-gmail-ia-consolidated origin/productization/mvp
git merge --squash origin/feature/romax-gmail-ia-03a
git status                      # sin conflictos
git commit -m "feat(romax): Gmail AI classification engine and shadow evaluation (GMAIL-IA-01 to 03A)"
git log -1 --format='%an <%ae>%n%B'   # debe mostrar solo la identidad noreply de GitHub
git push -u origin feature/romax-gmail-ia-consolidated
```

Luego: abrir un PR hacia `productization/mvp`, esperar la CI completa y, con autorización,
fusionarlo con **Squash and merge**, borrando del mensaje propuesto cualquier línea
`Co-authored-by` heredada. Cerrar #162–#172 como reemplazados. Sin force push.

Fusionar en `productization/mvp` probablemente publica en Vercel. El commit antiguo con metadatos
del servidor seguirá accesible por su SHA hasta que GitHub Support lo purgue.
