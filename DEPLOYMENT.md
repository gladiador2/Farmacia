# Despliegue en AWS Amplify con base de datos en Neon

El POS se publica en **AWS Amplify Hosting** (Next.js con SSR) desde el repositorio de GitHub, y usa **PostgreSQL en
Neon**. El build lo define `amplify.yml` (pnpm con Node 22). No hay backend de Amplify: la base es la de Neon.

## Limitaciones de Amplify (leer antes)

- **Servidor sin proceso permanente.** Amplify ejecuta el servidor en funciones (Lambda) que se congelan entre pedidos.
  La cola de envío a SIFEN y el conciliador de anulaciones (`instrumentation.ts`) solo avanzan mientras hay pedidos:
  un documento puede quedar pendiente hasta el próximo uso del POS. Para la operación real con SIFEN de producción
  (`PLAN.md` fase 12) conviene un servidor con `next start` permanente (EC2, Lightsail o una PC de la farmacia).
- **Disco de solo lectura** salvo `/tmp`: por eso `SIFEN_DATA_DIR` y `SIFEN_LOG_DIR` van en `/tmp` (se pierden en cada
  arranque; el certificado se vuelve a materializar desde la base).
- **SIFEN simulado:** mientras no esté hecha la fase 12, `SIFEN_SIMULADO=true` también en Amplify.
- **Hora de la firma:** el servidor de Amplify está en UTC y la firma de los documentos figura tres horas adelantada. En
  una PC de la farmacia, con la hora y la zona de Paraguay, sale bien (`docs/SIFEN.md` §9).

## 1. Base de datos en Neon

1. Crear un proyecto en <https://console.neon.tech> (región cercana a la de Amplify, p. ej. AWS `sa-east-1` o
   `us-east-1`), con PostgreSQL 17. Neon crea la base `neondb`.
2. En *Connect*, desactivar **Connection pooling** y copiar la cadena **directa** (el host no lleva `-pooler`):
   `postgresql://usuario:clave@ep-xxxx.region.aws.neon.tech/neondb?sslmode=require`.
   El pooler de Neon (PgBouncer) no acepta el parámetro de arranque `search_path` que usa `lib/sifen/db/pool.ts`.
3. Crear los esquemas desde esta PC, con la cadena de Neon solo para estos comandos (no cambiar `.env`):

   ```powershell
   $env:DATABASE_URL = 'postgresql://…neon.tech/neondb?sslmode=require'
   corepack pnpm sifen:migrar
   corepack pnpm pos:migrar
   corepack pnpm pos:crear-admin --usuario admin --nombre "Administrador"
   Remove-Item Env:DATABASE_URL
   ```

   `pos:crear-admin` muestra una clave temporal; se cambia al primer ingreso. Para una base de demostración, en lugar
   de crear solo el administrador se puede correr `corepack pnpm pos:datos-prueba` (exige `SIFEN_SIMULADO=true` y la
   misma `SIFEN_CLAVE_CIFRADO` que se cargue en Amplify).

## 2. App en Amplify

1. Consola de AWS Amplify → *Create new app* → **GitHub** → autorizar y elegir el repositorio `Farmacia`, rama `main`.
2. Amplify detecta Next.js y usa `amplify.yml`. En *Advanced settings* cargar las variables de entorno:

   | Variable | Valor |
   | --- | --- |
   | `DATABASE_URL` | cadena directa de Neon (paso 1.2) |
   | `SIFEN_CLAVE_CIFRADO` | `corepack pnpm sifen:generar-clave` (guardarla: sin ella hay que recargar certificado y CSC) |
   | `SIFEN_SIMULADO` | `true` |
   | `SIFEN_DATA_DIR` | `/tmp/sifen` |
   | `SIFEN_LOG_DIR` | `/tmp/sifen/logs` |
   | `SIFEN_HOSTS_PERMITIDOS` | el dominio de la app, p. ej. `main.d1234abcd.amplifyapp.com` (sin `https://`) |
   | `SIFEN_PROXIES_CONFIABLES` | `1` o `2`: cuál es se ve en la Bitácora (§3) |

3. *Save and deploy*. Cada `git push` a `main` vuelve a publicar. Si la versión trae migraciones nuevas (`db/pos` o
   `db/sifen`), aplicarlas en Neon **antes** del push, con los comandos del paso 1.3 (`sifen:migrar` y `pos:migrar`): el
   build no las corre, y el código nuevo falla con la base vieja.
4. `SIFEN_HOSTS_PERMITIDOS` se conoce después de crear la app: cargarlo y hacer *Redeploy this version*. Sin él, toda
   la API `/api` responde «solo acepta pedidos locales».

Si el servidor falla con «Cannot find module» (`logform`, `pg-types`, `xmlbuilder`…), el `node_modules` no quedó
plano: `pnpm-workspace.yaml` fija `nodeLinker: hoisted`, y en *Hosting* → *Build settings* tiene que usarse el
`amplify.yml` del repositorio, no una especificación guardada en la consola.

`amplify.yml` copia a `.env.production`, durante el build, las variables `DATABASE_URL`, `SIFEN_*` y `RESEND_*`: en
Amplify las variables de la consola no llegan solas al servidor en ejecución.

## 3. Verificar

- `https://<dominio>/api/sifen/salud` tiene que dar `"estado":"ok"`. Con `"migracionesAlDia":false` (y las migraciones
  aplicadas) faltan en el build los archivos de `outputFileTracingIncludes` de `next.config.mjs`, y la cola de
  facturación no arranca: las ventas quedan con la factura pendiente.
- `curl -sI https://<dominio>/login` tiene que mostrar `content-security-policy`, `strict-transport-security` y
  `x-frame-options` (salen de `next.config.mjs`). Si no están, cargarlas en *Hosting* → *Custom headers* y volver a
  publicar.
- Entrar a la URL de Amplify con el usuario `admin` y la clave temporal; cambiarla.
- En «Bitácora», la columna IP de tu ingreso tiene que ser la dirección pública de tu conexión. Si es otra (la de un
  servidor de Amazon), subir `SIFEN_PROXIES_CONFIABLES` de `1` a `2` y volver a publicar. Dejar el número más bajo que la
  muestre bien.
- Configurar la empresa en «Factura electrónica» (simulado) y hacer una venta de prueba.
- Logs del servidor: consola de Amplify → *Hosting* → *Monitoring* → *Logs* (CloudWatch).
