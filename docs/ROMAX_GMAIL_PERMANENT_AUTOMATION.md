# ACT-05: automatización permanente de Gmail ROMAX

Sin vencimiento ni tope acumulado; con límite diario configurable. Publicar y activar requieren autorización expresa.
Los comandos se ejecutan en el editor SQL como operador. `:org` es el identificador de la organización.

## Publicación

Una sola migración: `20261214200000_romax_gmail_ai_permanent_automation.sql`. No cambia funciones Edge ni frontend y no
activa nada. Requiere la migración del piloto. Puede publicarse durante un piloto: el piloto sigue igual, salvo que las
creaciones del día se cuentan aunque el período se reinicie ese mismo día.

## Activación (tras aprobar el piloto)

Comprobar antes: criterios del piloto cumplidos, sin mensajes `dead` y las dos últimas ejecuciones correctas.

```sql
begin;
select public.romax_gmail_ai_automation_start(':org', 2);  -- límite diario, de 0 a 20
update public.romax_gmail_ai_settings set auto_actions_enabled = true where organization_id = ':org';
commit;
```

Hacerlo antes de que venza el piloto. Lo que llegue entre el vencimiento y la activación queda en Por evaluar y no se
reprocesa. Al activarlo, el período anterior se cierra.

Verificar (`expires_at` y `total_limit` vacíos, `stopped_at` vacío):

```sql
select daily_limit, total_limit, starts_at, expires_at, stopped_at
from public.romax_gmail_ai_pilots where organization_id = ':org' order by created_at desc limit 1;
```

Cambiar el límite diario: volver a ejecutar `automation_start` con el nuevo valor.

## Parada inmediata

```sql
select public.romax_gmail_ai_pilot_stop(':org');
```

Apaga el interruptor y cierra el período. Para reanudar, repetir la activación.

## Rollback

`supabase/ops/act-05/rollback.sql`: detiene la automatización permanente, conserva su historial y restaura las reglas
del piloto. Un piloto acotado vigente no se toca. No borra solicitudes ni decisiones.

## Controles que no cambian

Autenticación y confianza del remitente, duplicados, remitentes descartados a una persona, presupuesto diario y mensual
de la IA, registro de decisiones, uso y ejecuciones.

## Autorización OAuth de Gmail

La sincronización no necesita renovaciones mientras el token de actualización de Google siga válido. Deja de servir si
se revoca el acceso, se cambia la contraseña del buzón (incluye permisos de Gmail), un administrador restringe el
acceso, pasa seis meses sin usarse o se superan 100 tokens por cuenta y cliente. Una app externa en modo «Testing» recibe
tokens de 7 días ([documentación de Google](https://developers.google.com/identity/protocols/oauth2#expiration)).

Si ocurre, las ejecuciones fallan con `google_authorization` y hay que reconectar el buzón en Bandeja Gmail. No hay aviso
automático: conviene revisar «Última exitosa».

## Limitaciones

- Los textos de la aplicación siguen diciendo «piloto».
- Un mensaje `dead` (5 intentos) requiere intervención.
- Un remitente descartado no puede rehabilitarse desde la aplicación.
