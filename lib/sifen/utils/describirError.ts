// Descripción de errores para la consola. Módulo puro: no importa configuración ni nada con efectos al cargarse.

type ErrorConCodigo = Error & { code?: string; errors?: unknown[] };

export function describir(e: unknown): string {
  if (e instanceof Error) {
    const x = e as ErrorConCodigo;
    return x.message || x.code || String(e);
  }
  return String(e);
}

/** Como `describir`, y agrega los errores internos (p. ej. el AggregateError de pg con ECONNREFUSED). */
export function describirCompleto(e: unknown): string {
  const base = describir(e);
  const internos = e instanceof Error ? (e as ErrorConCodigo).errors : undefined;
  if (!Array.isArray(internos) || internos.length === 0) return base;
  return `${base} [${internos.map(describir).join('; ')}]`;
}
