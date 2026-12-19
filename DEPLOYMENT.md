# Despliegue en AWS Amplify

Preparación del proyecto NEXO POS para producción en **AWS Amplify** desde un repositorio Git, con **AWS AppSync (GraphQL)** como base de datos.

## 1. Prerrequisitos

- Node.js 20+ y pnpm (`corepack enable` o `npm i -g pnpm`).
- AWS CLI configurado (`aws configure`), con credenciales de una cuenta con permisos para AppSync y Amplify Hosting.
- CLI de AWS Amplify:
  - `npm install -g @aws-amplify/cli` (el binario se llama `amplify`), o
  - `brew install aws-amplify`, o
  - `corepack`/`npx ampx` (en pipelines).

## 2. Preparar el repositorio Git

```bash
git init
git add -A
git commit -m "Initial project"
git remote add origin <url-de-github>
git push -u origin main
```

> El proyecto no es un repo git todavía; crea el repo en GitHub y haz push desde aquí.

## 3. Inicializar el backend (AppSync)

El backend se define en `amplify/backend/api/nexopos/schema.graphql`.

Opciones:

a) **Por consola de AWS Amplify**: crear el proyecto desde Git, luego *Add backend* → *AppSync*, y subir el schema.

b) **Por CLI** (recomendado para versionado):

```bash
npx ampx init        # crea la carpeta amplify/ y configura el proyecto
npx ampx push       # despliega el backend (AppSync) usando el schema
```

Tras esto, obtener el endpoint y la API key:

- Endpoint: `https://<api-id>.appsync-api.<region>.amazonaws.com/graphql`
- API key: consola AppSync → *Settings* → *API keys* (o usa Cognito Identity Pool para IAM).

## 4. Variables de entorno

Crea un archivo `.env` (no se sube al repo) o configúralas en la consola de Amplify:

```
NEXT_PUBLIC_APPSYNC_ENDPOINT=https://xxxxxxxxx.appsync-api.us-east-1.amazonaws.com/graphql
NEXT_PUBLIC_APPSYNC_API_KEY=xxxxxxxxxxxxxxxxxxxxxxxxxxxx
NEXT_PUBLIC_AWS_REGION=us-east-1
```

El cliente de datos (`lib/db.ts`) lee `NEXT_PUBLIC_APPSYNC_ENDPOINT` y `NEXT_PUBLIC_APPSYNC_API_KEY`.

## 5. Conectar el frontend a Git

En la consola de AWS Amplify:

1. *Create app* → *Host* → *Git* → conecta el repo de GitHub.
2. Amplify detecta Next.js; como existe `amplify.yml`, usa la buildspec definida ahí (build con `npm run build`, artefactos en `.next`).
3. Configura las variables de entorno (paso 4).
4. Deploy.

El `amplify.yml` define:
- Fase `backend`: ejecuta `npm ci` y `npx ampx pipeline-deploy --branch $AWS_BRANCH --app-id $AWS_APP_ID` (despliega el backend Gen 2).
- Fase `frontend`: build con `npm run build` (Next.js), artefactos en `.next` (`baseDirectory: .next`).

## 6. Verificar

- La app debe cargar en la URL de Amplify Hosting.
- En la consola de AppSync, el schema debe estar creado y los datos de prueba cargados.

## 7. Siguientes pasos (conexión real de la UI)

El proyecto aún consume datos demo de `lib/pos-data.ts`. Para usar la base de datos:

- Reemplazar los imports de `@/lib/pos-data` por las funciones de `lib/db.ts` (`getProducts`, `getKardexEntries`, `getPurchaseEntries`, `getSifenDocuments`).
- Alinear los tipos de `lib/pos-types.ts` con el esquema GraphQL (`amplify/backend/api/nexopos/schema.graphql`).
- Al cerrar una venta, crear el documento SIFEN vía mutación (`createSifenDocument`) y actualizar stock/lotes.
