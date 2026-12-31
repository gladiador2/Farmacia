// NUEVO en farmacia: cuántos comprobantes hay y cuánto suman por día o por mes. Los agrupa la base, para contarlos a
// todos: la pantalla «Facturación» hacía las cuentas con los últimos cien de la lista.
import type { Ambiente, EstadoDocumento } from '../domain/contratos.ts';
import { consultar } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';

export interface RenglonResumen {
  /** El día (AAAA-MM-DD) o el mes (AAAA-MM) de la emisión, en hora de Paraguay. */
  periodo: string;
  tipoDocumento: number;
  estado: EstadoDocumento;
  cantidad: number;
  total: number;
}

export interface FiltrosResumen {
  ambiente: Ambiente;
  /** Solo los de estos establecimientos; null = todos. */
  establecimientos: readonly string[] | null;
  /** Los dos días van incluidos. */
  desde: string;
  hasta: string;
  por: 'dia' | 'mes';
}

const FORMATO = { dia: 'YYYY-MM-DD', mes: 'YYYY-MM' } as const;

/** Un día (o un mes) sin comprobantes no trae ningún renglón. */
export async function resumirDocumentos(c: Ejecutor, f: FiltrosResumen): Promise<RenglonResumen[]> {
  const filas = await consultar<{ periodo: string; tipo_documento: number; estado: EstadoDocumento; cantidad: number; total: string }>(
    `SELECT to_char(fecha_emision, $4) AS periodo, tipo_documento, estado, count(*)::int AS cantidad, sum(total) AS total
     FROM documentos
     WHERE ambiente = $1 AND fecha_emision >= $2::date AND fecha_emision < $3::date + 1
       AND ($5::text[] IS NULL OR establecimiento = ANY($5))
     GROUP BY 1, 2, 3
     ORDER BY 1, 2, 3`,
    [f.ambiente, f.desde, f.hasta, FORMATO[f.por], f.establecimientos],
    c,
  );
  return filas.map((r) => ({ periodo: r.periodo, tipoDocumento: r.tipo_documento, estado: r.estado, cantidad: r.cantidad, total: Number(r.total) }));
}
