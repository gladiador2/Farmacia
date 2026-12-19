# CONTEXT — Farmacia POS (NEXO POS)

Este archivo consolida el contexto del proyecto (stack, estructura, estado real vs. maqueta, inconsistencias y próximos pasos). **No reemplaza a `CLAUDE.md`** (ese sigue siendo el archivo de instrucciones del proyecto y no fue modificado).

## 1. Qué es

Export de una plantilla **v0.app** ("my-project") para un **Sistema de Punto de Venta (POS)** de una farmacia, con facturación electrónica tipo SIFEN (contexto: Paraguay: CDC, KuDe, RUC, guaraníes).

- Stack: Next.js 16.4.6, React 19, TypeScript 5.7.3 (strict), Tailwind CSS 4.3.3, pnpm 12.3.4, shadcn / Base UI, `lucide-react`, `@vercel/analytics`.
- No es un repo git.
- No hay `app/api`, ni rutas de servidor, ni middleware, ni autenticación, ni base de datos.

## 2. Estructura del proyecto

```
app/                     # layout.tsx, page.tsx, globals.css
components/
  pos-workspace.tsx      # contenedor principal: TopBar, Sidebar, catálogo, carrito, pago, modal KuDe
  pos-modules.tsx        # ProductManager (CRUD + import/export JSON), ModuleSettingsView (toggles Farmacia/Bodega)
  pos-personalization.tsx # temas de color, nombre comercial, RUC, logo (PNG/JPG/WEBP ≤ 2MB)
  billing-dashboard.tsx  # resumen de facturación, SqlCoderPanel, vista "Consultas IA"
  ui/button.tsx, *.module.css
lib/
  pos-types.ts           # tipos: Product, ProductPresentation, BatchLot, CartItem, KardexEntry,
                         # PurchaseEntry, SifenDocument, PosMode, PosModules, VatRate, SifenState
  pos-data.ts            # datos demo: 8 productos, 2 documentos SIFEN
  billing-demo-data.ts   # datos demo: resumen, evolución 7 días, estado de documentos, IVA
public/                  # iconos y placeholders
```

## 3. Qué es "real" (lógica que funciona en cliente)

Toda la lógica vive en `useState` de React; no hay backend ni persistencia (se pierde al recargar).

- **Catálogo:** búsqueda por nombre/SKU/barcode, filtro por categoría, modo **Táctil / Clásico** (con foco automático en teclado), atajos `F2` buscar, `F4` cliente, `F8` cobrar, `ESC` limpiar.
- **Carrito:** cantidades por línea, **presentaciones** (`factor` a unidades base, precio por presentación), **lotes** con selección **FEFO** (vencimiento), validación de stock (producto y por lote), alerta de stock bajo mínimo.
- **Pago:** modal con medios (Efectivo, Débito, Crédito, Transferencia/QR), numerador, cambio por efectivo.
- **Cierre de venta:** genera un documento SIFEN "aprobado", decrementa stock y lotes, muestra la vista **KuDe** (representación gráfica).
- **Productos:** crear/editar/eliminar, import/export JSON con validación (`isProduct`/`isProductArray`: ids y SKUs únicos, formatos de presentaciones/lots).
- **Módulos:** toggles Farmacia / Bodega (activan/ocultan laboratorio, principio activo, lotes, presentaciones de cada rubro).
- **Personalización:** 4 temas (Bosque, Océano, Arcilla, Pizarra), nombre comercial, RUC, logo.

## 4. Qué es maqueta / demo (sin datos reales)

- Datos demo estáticos: `products`, `documents` (solo 2 comprobantes), `billingDemo*` (resumen, tendencia simulada, estado 21 aprobados / 2 contingencia / 1 rechazado).
- Vistas **Compras**, **Kardex** y **Alertas** muestran filas y métricas hardcodeadas.
- `SqlCoder` (Consultas IA) solo guarda la pregunta; dice que la BD no está conectada.
- SIFEN: el flujo descrito (emitir → transmitir → confirmar CDC → KuDe) existe en la UI, pero el CDC y las fechas son ficticios (p. ej. `finishSale` fabrica `CDC` y `date: '19 may · ahora'`).
- El nav "Comprobantes" muestra count `24`, pero solo hay 2 documentos reales.

Código que lo declara explícitamente: "No hay persistencia ni base de datos", "El catálogo vive en memoria durante esta sesión", "Datos de demostración", etc.

## 5. Inconsistencias / puntos a decidir

1. Count `24` en nav y en el filtro "Todos" de Comprobantes, pero solo hay 2 documentos.
2. `KardexEntry` y `PurchaseEntry` existen en tipos, pero no hay lógica de Kardex/compras (las vistas son estáticas).
3. `finishSale` fabrica CDC y fecha; la vista KuDe muestra fecha fija `19/05/2026`.
4. El documento creado al pagar no se agrega al array `documents` (historial no lo refleja).
5. Todas las métricas de Compras/Kardex/Alertas son estáticas.
6. No hay persistencia: recargar pierde productos, carrito, tema, logo, etc.

## 6. Próximos pasos recomendados

1. Definir la base de datos (Postgres/Supabase) y una capa de acceso (server actions o `app/api`).
2. Implementar Kardex y compras (usar los tipos `KardexEntry` / `PurchaseEntry`).
3. Conectar SQLCoder a la BD con consultas de solo lectura y límites de filas.
4. Integrar SIFEN real (transmisión de DE, recepción de CDC) en lugar de datos simulados.
5. Persistir productos, lotes, transacciones/documentos, tema, logo y datos de negocio.
6. Agregar tests y limpiar los datos ficticios.

## 7. Base de datos local (PostgreSQL)

- Servidor local: PostgreSQL 17.5 en `localhost:5432`.
- Credenciales de conexión: usuario `postgres`, contraseña `toor`.
- Base principal creada: `farmacia` (vacía).
- **Regla:** solo tocar la base principal `farmacia` y, para pruebas, bases copias temporales con `CREATE DATABASE <nombre>_test TEMPLATE farmacia;`. Eliminar la copia con `DROP DATABASE <nombre>_test;` cuando las pruebas terminen.
- No tocar las demás bases de datos (p. ej., `karu_db`, `backend`, etc.).
