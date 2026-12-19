# Adjuntos ROMAX — prueba conjunta

Flujo `.github/workflows/romax-attachment-joint-qa.yml`, guion `scripts/qa/romax_attachment_joint_e2e.py`. Solo archivos sintéticos, en una máquina desechable de GitHub Actions.

## Qué es real

Base de datos con todas las migraciones, Auth, API y Storage locales de Supabase; `clamd` con firmas oficiales; los cuatro contenedores lectores; la ruta `attachment_pipeline.process`. La cola usa la clave de servicio local, el emisor un usuario de base propio y la persona una sesión real.

## Qué se simula o se fuerza

- Gmail y la descarga del adjunto: el guion sube el archivo a Storage e inserta sus registros.
- El despachador: el guion llama a la ruta directamente.
- La pantalla: se usan las mismas funciones que llama la aplicación, sin navegador.
- Recibo vencido: se inserta envejecido, porque la base no permite crearlo.
- Firmas viejas: se adelanta el reloj que usa el cliente del antivirus.
- Límites: se ejecuta un programa hostil dentro de la imagen real, con las mismas opciones de contenedor.
- Cambios del archivo y revocaciones «durante la lectura»: se hacen cuando el contenedor ya respondió y antes de guardar.

## Limitaciones

- No prueba la red, los permisos ni las credenciales de un entorno alojado. Los tres accesos viven en un mismo proceso.
- No prueba concurrencia entre varios trabajadores en este recorrido.
- El historial de correcciones hechas en pantalla sigue pendiente.
- EICAR comprueba la detección, no la calidad del antivirus frente a amenazas reales.

## Falta para un entorno separado

Ver `ROMAX_ENTORNO_PRUEBAS_ADJUNTOS.md` (PR #221): adaptadores y despachador, emisor como proceso aparte, proyecto de pruebas, separación de variables del Preview, servidor, alertas y las decisiones de proveedor, tope de gasto y responsable.
