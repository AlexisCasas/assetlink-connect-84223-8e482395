# Adjuntos ROMAX — dos procesos separados

Candidato de repositorio. Nada instalado. Apagado por defecto y solo para archivos sintéticos en un entorno de pruebas.

## Quién tiene qué

| | Escáner (`scanner_service.py`) | Lectura (`worker_service.py`) |
|---|---|---|
| Hace | comprueba los bytes, escanea y registra la constancia | toma trabajos, lee en contenedor y guarda |
| Usuario de base | miembro solo de `romax_scanner` | miembro solo de `romax_worker` |
| Puede llamar | origen, registrar y revocar constancia, marca | pendientes, tomar, verificar, guardar, marca |
| Clave de Storage | no | sí |
| ClamAV | sí | no |
| Docker | no | sí |

La lectura entrega los bytes al escáner por un socket local. El escáner consulta con su propio acceso qué bytes deben ser, rechaza cualquier otro y registra la constancia él mismo.

## Cómo se ejecuta

Cada proceso es un servicio con su usuario de Linux y su archivo de entorno (propietario root, modo 600, cargado por el supervisor):

    python3 scanner_service.py      # usuario romax-scan
    python3 worker_service.py       # usuario romax-work

Comunes: `ROMAX_ATTACHMENTS_ENABLED=true`, `ROMAX_ENVIRONMENT=test`, `ROMAX_TEST_PROJECT_REF`, `ROMAX_DB_HOST`, `ROMAX_DB_PORT`, `ROMAX_DB_NAME`, `ROMAX_DB_SSLROOTCERT` (fuera de local), `ROMAX_ALLOWED_HASHES_FILE`, `ROMAX_SCANNER_SOCKET`.

Escáner: `ROMAX_SCANNER_DB_USER`, `ROMAX_SCANNER_DB_PASSWORD`, `ROMAX_CLAMD_SOCKET`, `ROMAX_CLAMD_UID`, `ROMAX_WORKER_UID`.

Lectura: `ROMAX_WORKER_DB_USER`, `ROMAX_WORKER_DB_PASSWORD`, `ROMAX_STORAGE_URL`, `ROMAX_STORAGE_KEY`, `ROMAX_SCANNER_UID`, `ROMAX_READER_IMAGE_TXT|DOCX|PDF|XLSX` (identificadores `sha256:`).

Salida 78: configuración rechazada. 69: base no disponible.

## Protección contra producción

1. La referencia de producción en cualquier ajuste (o dentro de la clave) detiene el arranque.
2. Base y Storage deben pertenecer a la referencia de pruebas declarada, con TLS verificado.
3. La base debe tener la marca de pruebas. Ninguna migración la crea.
4. El usuario de base debe tener solo su rol, sin privilegios de administración.

Un túnel local hacia otra base pasaría el punto 2; lo detienen la marca y las credenciales propias.

## Base de pruebas (lo ejecuta la persona responsable)

```sql
INSERT INTO romax_runtime_private.test_marker(project_ref) VALUES ('<referencia de pruebas>');
CREATE ROLE romax_issuer_login LOGIN PASSWORD '<generada>'; GRANT romax_scanner TO romax_issuer_login;
CREATE ROLE romax_worker_login LOGIN PASSWORD '<generada>'; GRANT romax_worker TO romax_worker_login;
INSERT INTO romax_extract_private.reading_switch VALUES ('<organización de prueba>', true);
```

## Permisos que siguen siendo amplios

- **Clave de Storage:** es la clave de servicio; da acceso total a la base y a todos los archivos del proyecto, no solo a la cuarentena. La tiene el proceso que abre archivos no confiables (no el contenedor). Alternativas: credencial propia con política de solo lectura sobre la cuarentena, o enlaces firmados de un solo objeto emitidos por otro componente.
- **Docker:** pertenecer al grupo `docker` equivale a administrar la máquina, incluidas las credenciales del escáner. Usar Docker sin privilegios (rootless) para `romax-work`.
- **Escáner y ClamAV:** el cliente exige un socket privado; el proceso debe correr con el mismo usuario que `clamd`. Usar una instancia de `clamd` propia de `romax-scan`.
- **Funciones públicas:** la prueba lista en el registro (`REPORT`) las funciones `SECURITY DEFINER` de `public` que cualquier usuario de base puede ejecutar.

## Falta para un servidor aislado

Unidades de servicio y sus archivos de entorno; `clamd` y `freshclam` propios; Docker rootless e imágenes fijadas por digest; salida de red limitada a la base, Storage y firmas; rotación y revisión de registros; alertas (firmas viejas, cola detenida, errores); proyecto de pruebas, variables del Preview y las decisiones de proveedor, gasto y responsable (ver PR #221). Un trabajador muerto puede dejar un contenedor; se elimina en el siguiente arranque si tiene más de 3 minutos.
