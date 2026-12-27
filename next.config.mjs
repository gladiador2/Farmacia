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
