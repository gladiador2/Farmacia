import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import { atributosApariencia, guionApariencia } from '@/lib/apariencia'
import { aparienciaDeLaFarmacia } from '@/lib/pos/apariencia-servidor'
import './globals.css'

export const metadata: Metadata = {
  title: 'Nexo POS — Punto de venta',
  description: 'Sistema de punto de venta híbrido con facturación electrónica SIFEN para Paraguay.',
  generator: 'Next.js',
  icons: {
    icon: [
      {
        url: '/icon-light-32x32.png',
        media: '(prefers-color-scheme: light)',
      },
      {
        url: '/icon-dark-32x32.png',
        media: '(prefers-color-scheme: dark)',
      },
      {
        url: '/icon.svg',
        type: 'image/svg+xml',
      },
    ],
    apple: '/apple-icon.png',
  },
}

export const viewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4f6f5' },
    { media: '(prefers-color-scheme: dark)', color: '#121a18' },
  ],
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  // El servidor pinta con la apariencia de la farmacia; el guion la reemplaza por la de esta terminal
  // (localStorage) antes del primer pintado, así nunca se ve un tema que cambia a mitad de carga.
  const porDefecto = await aparienciaDeLaFarmacia()
  return (
    <html lang="es" {...atributosApariencia(porDefecto)} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: guionApariencia(porDefecto) }} />
      </head>
      <body suppressHydrationWarning>
        {children}
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
