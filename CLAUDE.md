# Farmacia POS - Contexto del Proyecto

## 📋 Descripción General

Aplicación web de **Sistema de Punto de Venta (POS)** para farmacia. Desarrollada como template de v0.app con Next.js, React y Tailwind CSS.

**Estado:** Plantilla inicial sin lógica de negocio implementada.

## 🛠️ Stack Tecnológico

- **Framework:** Next.js 16.4.6
- **Runtime:** React 19 + TypeScript 5.7.3
- **Styling:** Tailwind CSS 4.3.3 + Tailwind Merge
- **UI Components:** shadcn, Base UI (lucide-react para iconos)
- **Package Manager:** pnpm 12.3.4
- **Analytics:** Vercel Analytics

## 📁 Estructura del Proyecto

```
farmacia/
├── app/                           # App directory de Next.js
│   ├── layout.tsx                 # Layout raíz
│   ├── page.tsx                   # Página principal (PosWorkspace)
│   └── globals.css                # Estilos globales
├── components/                    # Componentes React
│   ├── pos-*.tsx                  # Componentes POS (workspace, modules, etc)
│   ├── ui/                        # Componentes reutilizables
│   └── *.module.css               # Estilos modulares por componente
├── lib/                           # Utilidades y lógica
│   ├── pos-data.ts                # Datos demo del POS
│   ├── pos-types.ts               # Types/Interfaces del POS
│   ├── billing-demo-data.ts       # Datos demo de facturación
│   └── utils.ts                   # Funciones auxiliares
├── public/                        # Assets estáticos
│   ├── placeholder-*.{png,jpg,svg} # Imágenes placeholder
│   └── icon-*.png                 # Iconos de favicon
├── package.json                   # Dependencias
├── tsconfig.json                  # Configuración TypeScript
├── next.config.mjs                # Configuración Next.js
└── components.json                # Configuración shadcn

```

## 🎯 Componentes Principales

- **PosWorkspace:** Componente principal que agrupa toda la interfaz
- **PosModules:** Módulos/secciones del sistema
- **PosPersonalization:** Personalización del workspace
- **BillingDashboard:** Dashboard de facturación
- **UI Components:** Botones y componentes reutilizables

## 📝 Características Iniciales (Plantilla)

✅ Interfaz UI responsive  
✅ Componentes POS básicos  
✅ Dashboard de facturación demo  
✅ Datos de ejemplo integrados  
✅ Sistema de tipos TypeScript  
❌ Backend/API (no implementado)  
❌ Autenticación (no implementada)  
❌ Base de datos (no implementada)  
❌ Lógica de negocio real (no implementada)  

## 🚀 Comandos Disponibles

```bash
pnpm dev      # Iniciar servidor de desarrollo (localhost:3000)
pnpm build    # Compilar para producción
pnpm start    # Iniciar servidor de producción
```

## 💡 Pautas de Desarrollo

### Principios Generales
- Mantener la plantilla modular y escalable
- Componentes pequeños y reutilizables
- Types definidos en `lib/pos-types.ts`
- Datos demo en `lib/pos-data.ts` y `lib/billing-demo-data.ts`

### Estilo de Código
- TypeScript strict (tipos explícitos)
- Tailwind CSS para estilos (preferir utilidades a CSS personalizado)
- Nombres en kebab-case para archivos componentes
- Nombres en PascalCase para componentes React

### Testing/Validación
- No hay tests configurados actualmente (agregable cuando sea necesario)
- Validar cambios en `localhost:3000` durante desarrollo
- Revisar tipos con TypeScript antes de compilar

### CSS y Styling
- Usar Tailwind CSS utilities
- Módulos CSS solo para estilos complejos o scoped
- Mantener variables CSS en globals.css si es necesario

## 🔄 Modelo de Datos

### Tipos Principales (en `lib/pos-types.ts`)
- Product: Productos farmacéuticos
- Transaction: Transacciones/Ventas
- Billing: Información de facturación

### Datos Demo
- Ubicados en `lib/pos-data.ts`
- Usados para populación de UI
- Preparados para ser reemplazados por datos reales

## 📌 Consideraciones Importantes

1. **Modelo Gratuito:** Se usará para desarrollo, posible limitación en capacidades avanzadas
2. **Sin Base de Datos:** Actualmente usa datos hardcoded (demo)
3. **Sin Backend:** Será necesario agregar API/servidor cuando se requiera persistencia
4. **Sin Autenticación:** Implementar después de definir requisitos de seguridad
5. **Responsive First:** Diseñado con mobile-first approach

## 🎨 Convenciones de Nomenclatura

- Componentes POS: `pos-*.tsx`
- Componentes UI: `ui/*.tsx`
- Archivos de datos: `*-data.ts`
- Archivos de tipos: `*-types.ts`
- Módulos de CSS: `*.module.css`

## 🔗 Próximos Pasos Recomendados

1. Definir modelos de datos finales
2. Crear tipos TypeScript completos
3. Implementar lógica de negocio básica
4. Agregar componentes interactivos faltantes
5. Integrar con backend/API (cuando esté listo)
6. Implementar autenticación y autorización
7. Agregar persistencia de datos

---

**Última actualización:** 2026-12-18  
**Versión del Stack:** Next.js 16.4.6, React 19, TypeScript 5.7.3
