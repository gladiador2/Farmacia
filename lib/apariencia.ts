// Apariencia configurable del POS: tema, modo claro/oscuro, densidad, tamaño, bordes, tipografía y contraste.
// Los valores se escriben como atributos data-* en <html> y los lee el sistema de diseño de app/globals.css.
//
// Dónde se guarda:
//   · En cada terminal, en localStorage (vale también antes de entrar, en /login).
//   · En la base, como ajustes `apariencia.*`: es el valor con el que arranca una terminal nueva
//     (lo guarda quien tiene `ajustes.editar`, desde Configuración › Apariencia).

export type Tema = 'bosque' | 'oceano' | 'indigo' | 'violeta' | 'arcilla' | 'pizarra'
export type Modo = 'claro' | 'oscuro' | 'auto'
export type Densidad = 'compacta' | 'comoda' | 'amplia'
export type Escala = '90' | '100' | '110' | '125'
export type Bordes = 'redondeado' | 'suave' | 'recto'
export type Tipografia = 'sistema' | 'clasica' | 'legible'
export type Contraste = 'normal' | 'alto'

export interface Apariencia {
    tema: Tema
    modo: Modo
    densidad: Densidad
    escala: Escala
    bordes: Bordes
    tipografia: Tipografia
    contraste: Contraste
}

export const TEMAS: readonly Tema[] = ['bosque', 'oceano', 'indigo', 'violeta', 'arcilla', 'pizarra']
export const MODOS: readonly Modo[] = ['claro', 'oscuro', 'auto']
export const DENSIDADES: readonly Densidad[] = ['compacta', 'comoda', 'amplia']
export const ESCALAS: readonly Escala[] = ['90', '100', '110', '125']
export const BORDES: readonly Bordes[] = ['redondeado', 'suave', 'recto']
export const TIPOGRAFIAS: readonly Tipografia[] = ['sistema', 'clasica', 'legible']
export const CONTRASTES: readonly Contraste[] = ['normal', 'alto']

export const APARIENCIA_POR_DEFECTO: Apariencia = {
    tema: 'bosque',
    modo: 'claro',
    densidad: 'comoda',
    escala: '100',
    bordes: 'redondeado',
    tipografia: 'sistema',
    contraste: 'normal',
}

/** Clave de localStorage con la apariencia de esta terminal. */
export const CLAVE_APARIENCIA = 'farmacia.apariencia'

/** Ajustes de la base que guardan la apariencia por defecto de la farmacia. */
export const CLAVES_AJUSTE: Record<keyof Apariencia, string> = {
    tema: 'apariencia.tema',
    modo: 'apariencia.modo',
    densidad: 'apariencia.densidad',
    escala: 'apariencia.escala',
    bordes: 'apariencia.bordes',
    tipografia: 'apariencia.tipografia',
    contraste: 'apariencia.contraste',
}

function opcion<T extends string>(valor: unknown, validas: readonly T[], porDefecto: T): T {
    return typeof valor === 'string' && (validas as readonly string[]).includes(valor) ? (valor as T) : porDefecto
}

/** Acepta cualquier cosa (JSON de la base, localStorage, un pedido) y devuelve una apariencia completa y válida. */
export function normalizarApariencia(valor: unknown, base: Apariencia = APARIENCIA_POR_DEFECTO): Apariencia {
    const v = typeof valor === 'object' && valor !== null ? (valor as Record<string, unknown>) : {}
    return {
        tema: opcion(v.tema, TEMAS, base.tema),
        modo: opcion(v.modo, MODOS, base.modo),
        densidad: opcion(v.densidad, DENSIDADES, base.densidad),
        escala: opcion(v.escala, ESCALAS, base.escala),
        bordes: opcion(v.bordes, BORDES, base.bordes),
        tipografia: opcion(v.tipografia, TIPOGRAFIAS, base.tipografia),
        contraste: opcion(v.contraste, CONTRASTES, base.contraste),
    }
}

/** Arma la apariencia a partir de los ajustes `apariencia.*` de la base (los que falten, por defecto). */
export function aparienciaDeAjustes(ajustes: Record<string, unknown>, base: Apariencia = APARIENCIA_POR_DEFECTO): Apariencia {
    const crudo: Record<string, unknown> = {}
    for (const [campo, clave] of Object.entries(CLAVES_AJUSTE)) crudo[campo] = ajustes[clave]
    return normalizarApariencia(crudo, base)
}

/** Los ajustes `apariencia.*` que hay que guardar para que esta apariencia sea la predeterminada. */
export function ajustesDeApariencia(a: Apariencia): Record<string, string> {
    const cambios: Record<string, string> = {}
    for (const [campo, clave] of Object.entries(CLAVES_AJUSTE)) cambios[clave] = a[campo as keyof Apariencia]
    return cambios
}

/** `auto` sigue al sistema operativo; en el servidor, sin forma de preguntar, queda claro. */
export function modoResuelto(modo: Modo, prefiereOscuro: boolean): 'claro' | 'oscuro' {
    if (modo === 'auto') return prefiereOscuro ? 'oscuro' : 'claro'
    return modo
}

/** Atributos data-* que describen una apariencia (los lee app/globals.css). */
export function atributosApariencia(a: Apariencia, prefiereOscuro = false): Record<string, string> {
    return {
        'data-tema': a.tema,
        'data-apariencia': modoResuelto(a.modo, prefiereOscuro),
        'data-modo': a.modo,
        'data-densidad': a.densidad,
        'data-escala': a.escala,
        'data-bordes': a.bordes,
        'data-tipografia': a.tipografia,
        'data-contraste': a.contraste,
    }
}

/** Aplica la apariencia al documento (solo en el navegador). */
export function aplicarApariencia(raiz: { setAttribute(nombre: string, valor: string): void }, a: Apariencia, prefiereOscuro: boolean): void {
    for (const [nombre, valor] of Object.entries(atributosApariencia(a, prefiereOscuro))) raiz.setAttribute(nombre, valor)
}

export function leerAparienciaLocal(base: Apariencia = APARIENCIA_POR_DEFECTO): Apariencia {
    if (typeof localStorage === 'undefined') return base
    try {
        const crudo = localStorage.getItem(CLAVE_APARIENCIA)
        if (!crudo) return base
        return normalizarApariencia(JSON.parse(crudo) as unknown, base)
    } catch {
        return base
    }
}

export function guardarAparienciaLocal(a: Apariencia): void {
    if (typeof localStorage === 'undefined') return
    try {
        localStorage.setItem(CLAVE_APARIENCIA, JSON.stringify(a))
    } catch {
        // Sin localStorage (modo privado o cuota llena) la apariencia vale solo para esta pestaña.
    }
}

export function hayAparienciaLocal(): boolean {
    if (typeof localStorage === 'undefined') return false
    try {
        return localStorage.getItem(CLAVE_APARIENCIA) !== null
    } catch {
        return false
    }
}

export function olvidarAparienciaLocal(): void {
    if (typeof localStorage === 'undefined') return
    try {
        localStorage.removeItem(CLAVE_APARIENCIA)
    } catch {
        // Nada que olvidar.
    }
}

/**
 * Script que corre antes de pintar: toma la apariencia de esta terminal (o la de la farmacia, que el servidor
 * deja en el HTML) y la aplica a <html>. Evita el parpadeo de un tema o un modo que cambia después de cargar.
 */
export function guionApariencia(porDefecto: Apariencia): string {
    return `(function(){try{
var d=document.documentElement;var base=${JSON.stringify(porDefecto)};var a=Object.assign({},base);
try{var g=localStorage.getItem(${JSON.stringify(CLAVE_APARIENCIA)});if(g){var p=JSON.parse(g);for(var k in base){if(typeof p[k]==='string'&&p[k]){a[k]=p[k]}}}}catch(e){}
var oscuro=a.modo==='oscuro'||(a.modo==='auto'&&window.matchMedia('(prefers-color-scheme: dark)').matches);
d.setAttribute('data-tema',a.tema);d.setAttribute('data-apariencia',oscuro?'oscuro':'claro');d.setAttribute('data-modo',a.modo);
d.setAttribute('data-densidad',a.densidad);d.setAttribute('data-escala',a.escala);d.setAttribute('data-bordes',a.bordes);
d.setAttribute('data-tipografia',a.tipografia);d.setAttribute('data-contraste',a.contraste);
}catch(e){}})()`
}
