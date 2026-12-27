// NUEVO en farmacia (no existe en BackendApp).
// Next.js carga instrumentation.ts y las rutas en capas distintas, y cada capa tiene su propia copia de los módulos. Lo que
// debe ser único en el proceso (la cola de envío, los temporizadores, las cachés, el pool) se guarda en globalThis.

type Almacen = Record<string, unknown>;

const CLAVE_ALMACEN = '__sifenFarmacia';

function almacen(): Almacen {
  const g = globalThis as typeof globalThis & { [CLAVE_ALMACEN]?: Almacen };
  g[CLAVE_ALMACEN] ??= {};
  return g[CLAVE_ALMACEN];
}

/** El objeto de estado `clave` del proceso; lo crea con `crear` la primera vez. */
export function estadoGlobal<T extends object>(clave: string, crear: () => T): T {
  const a = almacen();
  if (!(clave in a)) a[clave] = crear();
  return a[clave] as T;
}
