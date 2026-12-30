const enDesarrollo = process.env.NODE_ENV === 'development'

// Todo sale de este mismo servidor: ni scripts, ni estilos, ni pedidos, ni marcos de otro sitio. `unsafe-inline` lo piden
// los guiones que Next.js pone en la página y el que aplica la apariencia antes de pintar; `next dev` además usa eval y un
// WebSocket. Sin `upgrade-insecure-requests`: en la red de la farmacia el POS se abre por http.
const POLITICA_CONTENIDO = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${enDesarrollo ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  `connect-src 'self'${enDesarrollo ? ' ws:' : ''}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ')

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Las pruebas E2E (scripts/pos-e2e.mjs) compilan en otra carpeta para no pisar la de `next dev` / `next build`.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // «SAMEORIGIN» y no «DENY»: el KuDE se ve en un marco de la propia pantalla de venta.
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          // Los navegadores la ignoran por http: solo cuenta en un sitio con https.
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        ],
      },
      // Las respuestas de la API no: ahí van los PDF, y el visor del navegador necesita sus propios permisos.
      { source: '/((?!api/).*)', headers: [{ key: 'Content-Security-Policy', value: POLITICA_CONTENIDO }] },
    ]
  },
  // El motor SIFEN carga en ejecución, por una ruta que Next.js no sigue, el verificador de migraciones (con db/sifen) y
  // el de parches (lib/sifen/db/migraciones.ts, lib/sifen/sifen/parches.ts). Sin esto no van en la salida del build y,
  // en un hosting que solo publica esa salida (AWS Amplify), la cola de facturación no arranca.
  outputFileTracingIncludes: {
    '/**/*': ['./scripts/sifen-migrar.mjs', './scripts/parches-sifen-lib.mjs', './db/sifen/**/*.sql'],
  },
  // Facturación electrónica (lib/sifen): estas librerías se cargan desde node_modules en ejecución, sin empaquetar.
  // pdfkit lee sus fuentes (.afm) del disco y las facturacionelectronicapy-* llevan parches de pnpm (patches/).
  serverExternalPackages: [
    'facturacionelectronicapy-qrgen',
    'facturacionelectronicapy-setapi',
    'facturacionelectronicapy-xmlgen',
    'facturacionelectronicapy-xmlsign',
    'node-forge',
    'pdfkit',
    'qrcode',
    'resend',
    'winston',
    'xml2js',
  ],
}

export default nextConfig
