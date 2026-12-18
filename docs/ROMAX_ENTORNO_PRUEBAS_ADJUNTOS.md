# Adjuntos ROMAX — propuesta de entorno de pruebas

Fecha: 2026-12-18. **Propuesta: nada creado ni contratado.** Solo archivos sintéticos. No modifica producción, Gmail ni el piloto. Sustituye las cifras de alternativas de `ROMAX_ADJUNTOS_ENTORNO_Y_PLAN.md` (candidato #217), que venían en parte de fuentes secundarias.

## 1. Lo que ya existe

| Pieza | Estado | Reutilización |
|---|---|---|
| Ruta escanear → constancia → leer → guardar (#219) | probada en CI, sin adaptadores reales | sí |
| Solicitud, estados y revisión (#220) | apagada | sí |
| Lectores aislados y cliente ClamAV | contenedores probados en CI | sí, en una máquina con Docker |
| Base de prueba desechable en CI (Supabase local) | migraciones completas desde cero | sí, para la etapa 0 |
| Vercel (plan Pro) | un proyecto | sí, con variables propias para Preview |
| Supabase | una organización en plan gratuito con un proyecto (producción, `us-west-2`) | admite un segundo proyecto activo |
| Servidor propio ya contratado | ejecuta otras aplicaciones | **no se recomienda**: un lector de archivos no confiables no debe compartir máquina con otros sistemas |

No existen: adaptadores de cola, emisor y Storage; despachador; credencial del emisor; carga de archivos sintéticos en una base alojada.

## 2. Diseño

```
Preview de Vercel (rama de pruebas) ──► Supabase de pruebas (base, Auth, Storage)
                                             ▲                 ▲
                                    credencial worker   credencial emisor
                                             │                 │
                        Servidor de pruebas: despachador/worker ─► emisor ─► ClamAV
                                             └─► contenedor lector (sin red, 256 MB, 60 s)
```

El servidor no publica ningún puerto; solo sale hacia Supabase de pruebas y el servidor de firmas. Se crea para una sesión y se elimina al terminar.

### Que el Preview no use producción

Hoy `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` tienen los mismos valores para producción y Preview. Orden propuesto:

1. Desactivar Preview en las ramas de adjuntos con `git.deploymentEnabled` en `vercel.json` ([documentación](https://vercel.com/docs/project-configuration/git-configuration)) hasta terminar.
2. Crear el proyecto de pruebas.
3. Antes de editar las variables, tener a mano los valores actuales de producción: son «sensibles» y Vercel no los muestra. Quitarles el destino Preview y crear valores Preview con los de pruebas.
4. Añadir al build una guarda (por desarrollar): falla si un Preview apunta a producción, o producción a pruebas.
5. Eliminar o proteger los Preview antiguos: llevan la configuración de producción incorporada.
6. Las banderas de adjuntos, solo como variables Preview de la rama de pruebas.
7. Comprobar en el navegador que las peticiones van al proyecto de pruebas, antes de iniciar sesión.

No se despliegan funciones de Gmail ni se cargan credenciales de Google en pruebas.

## 3. Proveedores y precios

Precios de lista consultados el 2026-12-18, sin impuestos. «No verificado» significa que la página oficial leída no lo mostraba.

### Base y almacenamiento

| Opción | Costo | Notas ([Supabase](https://supabase.com/pricing)) |
|---|---|---|
| Segundo proyecto gratuito | USD 0 | 500 MB de base, 1 GB de archivos, 5 GB de salida; se pausa tras 1 semana sin uso; sin copias automáticas |
| Plan Pro + segundo proyecto | ≈ USD 35/mes | 25 del plan + 10 del cómputo adicional; afecta a toda la organización |
| Rama de base | USD 0,01344/hora (≈ 9,81 si queda todo el mes) | plan requerido: no verificado; no copia datos por defecto |

### Máquina para antivirus y lector

[ClamAV](https://docs.clamav.net/#recommended-system-requirements) exige 3 GiB o más.

| Opción | 4 GB | 8 GB | Región y condiciones |
|---|---|---|---|
| [DigitalOcean](https://www.digitalocean.com/pricing/droplets) | USD 24/mes o 0,03571/h | USD 48/mes o 0,07143/h | por segundo; IPv4 incluida; la página no distingue región |
| [Hostinger VPS nuevo](https://www.hostinger.com/vps-hosting) | USD 6,49 (renueva 11,99) | USD 8,99 (renueva 14,99) | **pago adelantado de 24 meses** para ese precio; región no verificada |
| [AWS Lightsail](https://aws.amazon.com/lightsail/pricing/) | USD 24/mes | USD 44/mes | precio por hora no verificado |
| [Hetzner](https://www.hetzner.com/cloud/regular-performance/) | EUR 16,99 (Helsinki); 32,49 (EE. UU.) | EUR 30,49; 62,99 | la página marcaba los planes como no disponibles |
| [Cloud Run Jobs](https://cloud.google.com/run/pricing) | por uso | por uso | nivel gratuito probablemente suficiente; no ejecuta Docker dentro: hay que rediseñar. Precio de São Paulo no verificado |
| [Vercel Sandbox](https://vercel.com/docs/sandbox/pricing) | por uso | por uso | USD 0,128/h de CPU activa y 0,0212/GB-h (región `iad1`); consume el crédito de USD 20 de Pro, compartido; requiere adaptar |

### Estimación mensual de la opción recomendada

Supuestos: hasta 500 documentos de prueba de 2 minutos (≈17 h de proceso), 40 horas de servidor encendido, base < 500 MB.

| Concepto | Tipo | USD/mes |
|---|---|---|
| Supabase de pruebas | fijo | 0 |
| Servidor 8 GB, 40 h | variable | ≈ 2,86 |
| Vercel | ya contratado; cada build consume uso | sin cuota nueva |
| GitHub Actions (repositorio público, ejecutores estándar) | [gratuito](https://docs.github.com/en/billing/concepts/product-billing/github-actions) | 0 |
| **Total** | | **≈ 3, más impuestos** |

Posibles cargos adicionales: impuestos (tasa no verificada); servidor olvidado (hasta 48/mes por cada uno); imagen guardada para recrearlo (snapshot USD 0,06/GB-mes, ≈ 0,60 por 10 GB); copias (20–30 % del servidor, no necesarias); transferencia excedente (precio no verificado; el plan incluye 4–5 TB). Apagado no equivale a sin cobro: **eliminar** el servidor.

## 4. Instalación y prueba

### Etapa 0 — prueba conjunta en CI (sin crear nada, USD 0)

Un trabajo que levante la base desechable, el ClamAV real y el contenedor lector **a la vez** y recorra la ruta, incluido EICAR. Hoy se prueban por parejas.

### Etapa 1 — entorno alojado

1. Desarrollar: adaptadores, despachador, separación del emisor, script de carga sintética y guarda del Preview.
2. Crear el proyecto de pruebas en `us-west-2` (igual que producción).
3. Instalar migraciones desde la rama candidata, **solo en pruebas**: enlazar con el identificador de pruebas, abortar si coincide con producción, revisar `supabase db push --dry-run` y aplicar. La regla de no usar `db push` en producción no cambia. Las migraciones crean tareas programadas internas; no se hallaron llamadas a producción.
4. Crear datos inventados: organización ROMAX de prueba (con el mismo identificador que espera la pantalla), organización ajena, y usuarios con correos `.invalid`. Las contraseñas las pone una persona.
5. Crear el usuario de base del emisor y guardar las credenciales en el servidor.
6. Crear el servidor, instalar Docker, ClamAV y firmas; fijar imágenes por digest.
7. Encender `reading_switch` y las banderas Preview, solo en pruebas.
8. Cargar los archivos sintéticos con su huella en la lista permitida y ejecutar la tabla.
9. Apagar los interruptores, borrar archivos y eliminar el servidor.

| Caso | Cómo | Resultado esperado |
|---|---|---|
| Limpio | TXT inventado | pendiente → listo; se revisa y agrega al borrador |
| Virus de prueba | archivo EICAR generado al momento, sin guardarlo en el repositorio | rechazado; nada guardado |
| Modificado antes del escaneo | reemplazar el objeto en Storage | sigue pendiente; nada leído |
| Modificado después de la constancia | reemplazar antes de leer | rechazado, «Original no coincide» |
| Sin escáner o firmas vencidas | detener ClamAV | sigue pendiente; nada leído |
| Otra organización | usuario ajeno consulta y solicita | acceso denegado en pantalla y por API |
| Miembro no propietario | solicita lectura | denegado |
| Función apagada | sin interruptor | solicitud rechazada |
| Constancia revocada | revocar durante la lectura | nada guardado |

## 5. Credenciales, operación y gasto

| Identidad | Puede | Dónde vive |
|---|---|---|
| Emisor (usuario de base miembro de `romax_scanner`) | saber qué archivo toca, certificar y revocar | usuario de sistema propio en el servidor |
| Worker (clave de servicio **de pruebas**) | tomar, verificar y guardar | otro usuario de sistema |
| Propietario de la base | migraciones e interruptor | solo la persona responsable; nunca en el servidor |
| Navegador | clave pública de pruebas | Vercel Preview |

La ruta actual recibe los tres accesos en un mismo proceso. Para separar de verdad, el emisor debe ser un proceso aparte que reciba el contenido, compruebe que su huella coincide con la que da la base y solo entonces lo escanee; así no necesita clave de Storage. Quien administre el servidor seguirá pudiendo leer ambas credenciales.

**Responsable propuesto:** quien administra hoy las cuentas de Vercel y Supabase, con un suplente. Actualiza el servidor, rota credenciales al cerrar cada ciclo y revisa la factura.

**Límites de gasto:** un solo servidor a la vez; eliminarlo al final de cada sesión con lista de comprobación y revisión diaria automática; alerta de facturación del proveedor y gestión de gasto de Vercel (disponibilidad y topes duros: verificar antes de crear); mantener Supabase en plan gratuito.

**Registros y alertas** (sin contenido de documentos; 30 días): trabajo, huella, veredicto, versión de firmas y duración; alerta si hay detección, firmas de más de 24 h (se bloquea a las 48), trabajo en cola más de 15 minutos, fallos repetidos, disco lleno, acceso al servidor o servidor encendido más de 8 horas.

## 6. Limitaciones pendientes

- **Correcciones en pantalla sin historial:** plazos y recursos corregidos no guardan autor ni valor original. Antes de usar documentos reales: tabla de decisiones (ejecución, evidencia, original, corregido, persona, fecha) escrita por una función con los mismos permisos que la revisión actual.
- **Antivirus, base y contenedor no se han probado juntos:** lo resuelve la etapa 0.
- Sin adaptadores, despachador ni separación real de procesos.
- La base confía en la constancia: no puede comprobar que se escaneó.
- Imágenes sin analizar; contenedor y antivirus no son barreras absolutas. Sin OCR.
- El entorno de pruebas no autoriza documentos reales.

## 7. Recomendación y decisiones

**Recomendado:** etapa 0 ahora; después segundo proyecto Supabase gratuito + servidor de 8 GB por horas (DigitalOcean) creado y eliminado por sesión + Preview de una rama de pruebas. Cuesta poco, no obliga a permanencia y reutiliza los contenedores sin rediseño.

Decidir antes de crear:

1. ¿Proveedor y región del servidor, y quién abre la cuenta y registra el medio de pago?
2. ¿Tope mensual? Propuesta: USD 15.
3. ¿Quién es responsable y quién suplente?
4. ¿Se acepta que el proyecto gratuito se pause y no tenga copias?
5. ¿Se autoriza cambiar las variables de Vercel para separar Preview, con los valores de producción a mano?
6. ¿Se autoriza aplicar migraciones al proyecto de pruebas?
