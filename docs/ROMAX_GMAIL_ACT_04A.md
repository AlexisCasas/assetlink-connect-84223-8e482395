# ACT-04A — Controles del piloto de creación automática

**Estado:** desarrollado, **sin aplicar en Cloud**. No enciende nada ni inicia ningún piloto.

## Reglas (en la base de datos, migración `20261214190000`)

| Regla | Comportamiento |
| --- | --- |
| Sin piloto vigente | Con `auto_actions_enabled` encendido no se crea ni se vincula: `pilot_not_started` |
| Máximo 3 creaciones por día (Lima) | `pilot_daily_limit`; los vínculos continúan |
| Máximo 10 creaciones en la fase | `pilot_total_limit`; los vínculos continúan |
| Vigencia de 5 días hábiles (configurable) | `pilot_expired`; se cierran creación y vínculo |
| Remitente descartado antes por una persona | `pilot_dismissed_sender`; creación y vínculo |
| Parada del operador | `pilot_stopped`, y apaga `auto_actions_enabled` |

Todo caso bloqueado queda en "Por evaluar" con su motivo y en `romax_gmail_ai_decisions`. Las comprobaciones
anteriores (evidencia, autenticidad, duplicados, alerta pendiente) se evalúan antes y conservan su motivo.
Los conteos se hacen con el mismo bloqueo por organización que crea la solicitud, así que dos ejecuciones
simultáneas no pueden superar el tope. Los correos de plataformas y listas no tienen regla propia: solo son
elegibles si pasan todos los controles.

La vigencia cuenta los días hábiles posteriores al día de inicio y termina a medianoche de Lima. Los feriados se
indican al iniciar.

## Operación (editor SQL, solo con autorización)

```sql
-- iniciar: 5 días hábiles, 3 por día, 10 en total, feriados
select public.romax_gmail_ai_pilot_start('<organización>',5,3,10,'{2026-12-25}');
update public.romax_gmail_ai_settings set auto_actions_enabled=true where organization_id='<organización>';
-- detener de inmediato
select public.romax_gmail_ai_pilot_stop('<organización>');
```

Volver a iniciar un piloto reinicia los conteos; el anterior queda registrado.

## Publicación

Aplicar la migración y publicar el frontend (rótulos de los motivos). No requiere redesplegar funciones.

## Rollback

`supabase/ops/act-04a/stop_all.sql`: apaga las acciones automáticas y cierra los pilotos. No borra nada. Sin un
piloto vigente el motor queda cerrado aunque alguien vuelva a encender el interruptor.
