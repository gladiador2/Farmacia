// Chequeo optimista (SPEC 7.3): solo mira si hay cookie de sesión. La validación real la hace cada ruta
// (lib/auth/guardas.ts) y app/page.tsx; la guía de Next 16 pide no depender solo del proxy.
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

const COOKIE_SESION = 'farmacia_sesion'

export function proxy(request: NextRequest) {
    if (request.cookies.get(COOKIE_SESION)?.value) return NextResponse.next()
    const { pathname, search } = request.nextUrl
    if (pathname.startsWith('/api/')) {
        return NextResponse.json({ ok: false, error: { codigo: 'NO_AUTENTICADO', mensaje: 'Inicie sesión' } }, { status: 401 })
    }
    const destino = new URL('/login', request.url)
    if (pathname !== '/') destino.searchParams.set('volver', `${pathname}${search}`)
    return NextResponse.redirect(destino)
}

export const config = {
    matcher: ['/((?!_next/static|_next/image|favicon.ico|icon|apple-icon|login|api/auth/|api/sifen/salud).*)'],
}
