// NUEVO en farmacia (no existe en BackendApp).
// Las librerías facturacionelectronicapy-* son CommonJS con `exports.default = new Clase()`. Node (ESM, como en
// BackendApp y en las pruebas) entrega module.exports como export por defecto, y la instancia queda en `.default`;
// el empaquetador de Next.js entrega directamente exports.default. Estas funciones devuelven la instancia en los dos casos.

function tieneClave(valor: unknown, clave: string, deFuncion: boolean): boolean {
  if ((typeof valor !== 'object' && typeof valor !== 'function') || valor === null || !(clave in valor)) return false;
  return !deFuncion || typeof (valor as Record<string, unknown>)[clave] === 'function';
}

function resolver<T>(modulo: unknown, clave: string, deFuncion: boolean): T {
  if (tieneClave(modulo, clave, deFuncion)) return modulo as T;
  const interna = (modulo as { default?: unknown } | null)?.default;
  if (tieneClave(interna, clave, deFuncion)) return interna as T;
  throw new Error(`La librería no exporta por defecto un objeto con «${clave}»`);
}

/** La instancia exportada por defecto de una librería CommonJS; `metodo` es uno que la instancia debe tener. */
export function instanciaPorDefecto<T>(modulo: unknown, metodo: string): T {
  return resolver<T>(modulo, metodo, true);
}

/** Igual que `instanciaPorDefecto`, para un objeto de datos: `propiedad` es una de sus claves. */
export function objetoPorDefecto<T>(modulo: unknown, propiedad: string): T {
  return resolver<T>(modulo, propiedad, false);
}
