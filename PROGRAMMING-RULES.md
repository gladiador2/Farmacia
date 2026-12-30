# PROGRAMMING-RULES

Reglas que aplican a todo el código del proyecto Farmacia POS. Se aplican a cualquier archivo `.ts`, `.tsx`, `.sql` o `.yml` que se cree o modifique.

## 1. TypeScript

- TypeScript strict está activado (`tsconfig.json` → `"strict": true`). Toda variable y parámetro debe tener un tipo explícito cuando sea posible.
- Prohibido usar `any`. Si un valor llega de una fuente externa (API, JSON, SQL), definir una interfaz/union type y validar con type guards.
- Prohibido usar `@ts-ignore` y `@ts-expect-error` sin justificación por escrito.
- No usar `any[]` ni `unknown[]` como retorno implícito de funciones; definir tipos concretos.

## 2. Estructura del proyecto

- Tipos compartidos: `lib/pos-types.ts`.
- Datos demo: `lib/pos-data.ts`, `lib/billing-demo-data.ts`.
- Componentes React: `components/pos-*.tsx` (PascalCase dentro del archivo).
- Archivos de utilidades: `lib/utils.ts`.
- Estilos: Tailwind CSS utilities; módulos CSS (`*.module.css`) solo para estilos complejos o scoped.
- Nombres de archivos en kebab-case.

## 3. Código limpio

- Una función / componente con una sola responsabilidad.
- Nombres descriptivos, sin abreviaturas crones.
- No dejar código muerto ni variables sin usar.
- Manejo de errores explícito: capturar y manejar errores con mensajes claros en español; no dejar excepciones sin control.
- No usar valores mágicos; definir constantes con nombre.
- Comentarios breves y en español, solo donde aclaren algo no evidente.

## 4. UI

- No diseñar interfaces en este plan (lo delega otro modelo). Este contexto solo regula cómo se escribe el código existente y los nuevos archivos.
- Preferir Tailwind utilities sobre CSS personalizado.

## 5. Bases de datos y SQL

- El esquema SQL vive en archivos bajo `db/` (o donde se decida).
- Toda sentencia DDL/DML debe ser revisable y con comentarios cuando sea necesario.
- No ejecutar DDL/DML destructivo sin confirmación explícita del usuario.

## 6. Git y commits

- Commits con mensajes en español, imperative mood (p. ej., "Agregar esquema de base de datos").
- No commitear archivos con secretos (.env, credenciales).
