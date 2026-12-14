# ACT-04 — Piloto de creación automática de solicitudes

**Estado:** preparado, **no autorizado**. `auto_actions_enabled=false`. Este documento no enciende nada.
Completa la etapa ACT-04 de `ROMAX_GMAIL_IA_ACT.md` con la política `gmail-v2-p1` (`ROMAX_GMAIL_V2.md`).

## 1. Qué enciende el interruptor

`auto_actions_enabled` activa **dos** acciones: crear solicitudes nuevas y **vincular** mensajes a solicitudes
existentes. No reprocesa decisiones anteriores ni alertas ya abiertas. Un vínculo no cambia estado, fechas ni precios.

## 2. Condiciones previas

| # | Condición | Estado al 14/12/2026 |
| --- | --- | --- |
| P1 | ACT-02: 7 días de sincronización observada (≥ 99 % correctas) | Sin cumplir: primer día |
| P2 | ACT-03: mínimo 14 días y 10 propuestas de crear o vincular revisadas | Sin cumplir: primer día, 1 propuesta |
| P3 | Ninguna alerta pendiente en "Por evaluar" | Sin cumplir: 3 pendientes |
| P4 | Cola retenida reconciliada (0 retenidos) | Cumplida: 0 en cola |
| P5 | Conformidad escrita de ROMAX para crear sin confirmación | Pendiente |
| P6 | Tope de creaciones aplicado por la base de datos (sección 3) | Construido (`20261214190000`), sin aplicar en Cloud |
| P7 | Decisión sobre remitentes de plataforma, lista o descartados antes | Pendiente de confirmar para el piloto |

Acortar P1 o P2 es una decisión de ROMAX y debe quedar escrita, con el motivo. No se recomienda bajar de
5 días hábiles y 10 propuestas revisadas.

## 3. Límites propuestos

| Límite | Valor | Cómo se aplica |
| --- | --- | --- |
| Creaciones automáticas por día (hora de Lima) | 3 | Base de datos (P6) |
| Creaciones automáticas en la fase 1 | 10 | Base de datos (P6) |
| Vigencia de la fase 1 | 5 días hábiles; al vencer deja de crear | Base de datos (P6) |
| Gemini | USD 1 diario, USD 10 mensual (sin cambios) | Ya aplicado |
| Sincronización | cada 30 minutos (sin cambios) | Ya aplicado |

Los topes los aplica la base de datos; reglas, motivos y operación en `ROMAX_GMAIL_ACT_04A.md`. Sin un piloto
iniciado no se crea ni se vincula nada, aunque el interruptor esté encendido.

**Fase 2** (solo si la fase 1 pasa y con nueva autorización): hasta completar 14 días, mismo tope diario.

## 4. Métricas y umbrales

| Métrica | Umbral |
| --- | --- |
| Creaciones indebidas o duplicadas | 0 |
| Vínculos a la solicitud equivocada | 0 |
| Creaciones con evidencia del propio mensaje | 100 % |
| Creaciones revisadas por una persona el mismo día | 100 % |
| Solicitudes reales halladas en "Excluidos" sin explicar | 0 |
| Ejecuciones correctas | ≥ 99 % |
| Correos con error definitivo | 0 |
| Gasto de Gemini | < 80 % del límite |

Se informa además, sin umbral: propuestas totales, cuántas se crearon solas, cuántas fueron a una persona y por qué,
y cuántas se corrigieron.

## 5. Encendido (con autorización)

1. Registrar el recuento y la huella de `romax_opportunities` y `romax_gmail_ai_alerts`.
2. Iniciar el piloto y después encender el interruptor:
   `select public.romax_gmail_ai_pilot_start('<organización>',5,3,10,'{2026-12-25,2027-01-01}');`
   `update public.romax_gmail_ai_settings set auto_actions_enabled=true where organization_id='<organización>';`
3. Comprobar que "Bandeja Gmail" dice que la creación automática está activada.
4. Revisar la primera creación y el primer vínculo antes de dejar pasar otra ejecución sin mirar.

Revisión diaria:

```sql
select d.created_at, d.action, d.reason, d.intent, d.opportunity_id
from public.romax_gmail_ai_decisions d
where d.organization_id='<organización>' and d.action in ('create','link')
order by d.created_at desc limit 50;
```

## 6. Parada y rollback

**Parar** ante la primera creación indebida o duplicada, un vínculo equivocado, una solicitud real excluida, gasto
al 80 % del límite o si nadie puede revisar ese día.

```sql
update public.romax_gmail_ai_settings set auto_actions_enabled=false where organization_id='<organización>';
```

O `select public.romax_gmail_ai_pilot_stop('<organización>');`, que además cierra el piloto.
Tiene efecto en la siguiente ejecución: el sistema vuelve a proponer. No hay que redesplegar. Lo creado **no se borra**:
cada solicitud "Confirmada por IA" se confirma, corrige o descarta desde su detalle, con motivo y usuario registrados.
Una solicitud en análisis o cotizada no se puede descartar. Los vínculos erróneos se anotan y se revisan a mano.

## 7. Salud con ejecuciones cada 30 minutos

La consulta de `ROMAX_GMAIL_IA_ACT.md` §5 supone 5 minutos. Con la programación actual, usar 65 minutos sin
ejecuciones y 70 minutos de atraso de sincronización.
