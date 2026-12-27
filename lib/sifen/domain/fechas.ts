// Paraguay usa UTC-3 todo el año desde octubre de 2024. Desplazamiento fijo: sin Intl ni zonas horarias del sistema.
export const DESPLAZAMIENTO_PARAGUAY = '-03:00';
const MS_DESPLAZAMIENTO = 3 * 3600 * 1000;

const p2 = (n: number): string => String(n).padStart(2, '0');

export function ahoraParaguay(ahora: Date = new Date()): string {
  const d = new Date(ahora.getTime() - MS_DESPLAZAMIENTO);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`
    + `T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
}

export function fechaParaguayAUtc(fecha: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})$/.exec(fecha);
  if (!m) throw new Error(`Fecha inválida: se esperaba YYYY-MM-DDTHH:mm:ss y llegó "${fecha}"`);
  const [anio, mes, dia, hora, min, seg] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  const utc = new Date(Date.UTC(anio, mes - 1, dia, hora, min, seg) + MS_DESPLAZAMIENTO);
  const local = new Date(utc.getTime() - MS_DESPLAZAMIENTO);
  if (
    local.getUTCFullYear() !== anio || local.getUTCMonth() !== mes - 1 || local.getUTCDate() !== dia
    || local.getUTCHours() !== hora || local.getUTCMinutes() !== min || local.getUTCSeconds() !== seg
  ) {
    throw new Error(`Fecha inválida: "${fecha}" no existe`);
  }
  return utc;
}

export function horasDesde(desde: Date, ahora: Date = new Date()): number {
  return (ahora.getTime() - desde.getTime()) / 3600000;
}

export function horasDesdeEmision(fechaEmision: string, ahora: Date = new Date()): number {
  return horasDesde(fechaParaguayAUtc(fechaEmision), ahora);
}

export function aIsoUtc(d: Date): string {
  return d.toISOString();
}
