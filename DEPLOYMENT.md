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

3. *Save and deploy*. Cada `git push` a `main` vuelve a publicar. Si la versión trae migraciones nuevas (`db/pos` o
   `db/sifen`), aplicarlas en Neon **antes** del push, con los comandos del paso 1.3 (`sifen:migrar` y `pos:migrar`): el
   build no las corre, y el código nuevo falla con la base vieja. La de varias sucursales pide más cuidado (§5).
4. `SIFEN_HOSTS_PERMITIDOS` se conoce después de crear la app: cargarlo y hacer *Redeploy this version*. Sin él, toda
   la API `/api` responde «solo acepta pedidos locales».

Si el servidor falla con «Cannot find module» (`logform`, `pg-types`, `xmlbuilder`…), el `node_modules` no quedó
plano: `pnpm-workspace.yaml` fija `nodeLinker: hoisted`, y en *Hosting* → *Build settings* tiene que usarse el
`amplify.yml` del repositorio, no una especificación guardada en la consola.

`amplify.yml` copia a `.env.production`, durante el build, las variables `DATABASE_URL`, `SIFEN_*` y `RESEND_*`: en
Amplify las variables de la consola no llegan solas al servidor en ejecución. También pone `SIFEN_PROXIES_CONFIABLES=1`
(delante del servidor está CloudFront): no hace falta cargarla.

## 3. Verificar

- `https://<dominio>/api/sifen/salud` tiene que dar `"estado":"ok"`. Con `"migracionesAlDia":false` (y las migraciones
  aplicadas) faltan en el build los archivos de `outputFileTracingIncludes` de `next.config.mjs`, y la cola de
  facturación no arranca: las ventas quedan con la factura pendiente.
- `curl -sI https://<dominio>/login` tiene que mostrar `content-security-policy`, `strict-transport-security` y
  `x-frame-options` (salen de `next.config.mjs`). Si no están, cargarlas en *Hosting* → *Custom headers* y volver a
  publicar.
- Entrar a la URL de Amplify con el usuario `admin` y la clave temporal; cambiarla.
- En «Bitácora», la columna IP de tu ingreso tiene que ser la dirección pública de tu conexión. Si es la de un servidor de
  Amazon, hay más proxies que CloudFront (por ejemplo, un dominio propio detrás de otro servicio): cargar cuántos son en
  `SIFEN_PROXIES_CONFIABLES`, en la consola, y volver a publicar.
- Configurar la empresa en «Factura electrónica» (simulado) y hacer una venta de prueba: al cobrar, pide abrir la caja.
- Logs del servidor: consola de Amplify → *Hosting* → *Monitoring* → *Logs* (CloudWatch).

## 4. El servidor de una farmacia con varias sucursales

Para operar, Amplify no sirve (ver «Limitaciones»): hace falta **un** servidor para todas las sucursales, siempre encendido, con
`next start` como servicio. Puede ser la PC del local principal o uno alquilado. Si está en un local y ahí se corta internet, las
demás no venden.

1. **Conexión segura.** Por ella van las claves y la sesión: no abrir el puerto del POS a internet sin cifrar. Hay dos formas:
   - una **VPN** entre los locales, y cada PC entra por la dirección que el servidor tiene en ella;
   - un **dominio con HTTPS**, con un proxy (Caddy, nginx) delante de `next start`. El proxy tiene que pasar la cabecera `Host` como
     llegó y `X-Forwarded-Proto`. Caddy lo hace solo; en nginx van `proxy_set_header Host $host;` y
     `proxy_set_header X-Forwarded-Proto $scheme;`.
2. **`SIFEN_HOSTS_PERMITIDOS`** en `.env`, con esa dirección, sin `https://` ni puerto. Sin eso, la API les contesta a las otras
   sucursales «solo acepta pedidos locales». `SIFEN_PROXIES_CONFIABLES` hace falta solo si el proxy está en otra máquina.
3. **Respaldo diario** con `pg_dump`, guardado en otro lugar junto con `SIFEN_CLAVE_CIFRADO`. Perder ese servidor es perder los datos de
   todas las sucursales.
4. Desde la otra sucursal, entrar y ver en «Bitácora» que la IP del ingreso sea la suya y no la del proxy.

Cómo se abre cada una está en [docs/FARMACIA.md](./docs/FARMACIA.md) §13.

## 5. Pasar una base que ya se usa a la versión con sucursales

Las migraciones `0012` y `0013` de `db/pos` no borran ningún dato: lo cargado queda en la primera sucursal. Con `0013` aplicada, la
versión anterior del programa no puede vender, así que se hace con la farmacia cerrada y la cadena de la base en `$env:DATABASE_URL`, como
en el paso 1.3:

1. Parar el servidor, traer el código nuevo, `corepack pnpm install` y `corepack pnpm build`. Si algo falla, se vuelve al código
   anterior y se sigue vendiendo: la base todavía no cambió. En Amplify no hay nada que parar, y compila con el push del paso 5.
2. Respaldo: `New-Item -ItemType Directory -Force datos/respaldos` y `pg_dump -Fc -f datos/respaldos/farmacia.dump $env:DATABASE_URL`,
   con un `pg_dump` de la versión del servidor o más nuevo. Lleva los datos de los clientes y el certificado: `datos/` no se sube al
   repositorio, y no hay que dejarlo en otra carpeta del proyecto.
3. Si la base tiene años de movimientos, medir antes la migración en una copia restaurada de ese respaldo: lee las tablas enteras. En una
   inventada con 550.000 ventas y 1.160.000 movimientos, las dos juntas tardaron 4 segundos.
4. `corepack pnpm sifen:migrar` y `corepack pnpm pos:migrar`.
5. Arrancar el servidor. En Amplify, el push: hasta que termina de compilar no se puede vender.
6. Comprobar una venta con su factura, **antes** de crear la segunda sucursal.

Mientras haya una sola se puede volver atrás: `psql -1 -v ON_ERROR_STOP=1 -f db/pos/pendientes/deshacer_0013.sql $env:DATABASE_URL` y la
versión anterior del programa, que trabaja con `0012`. Con dos, el guion se niega: hace falta el respaldo.
