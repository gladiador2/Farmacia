// Numeración, huecos y eventos por la API (§7.4, §10.5).
// ADAPTADO para farmacia: la lista de eventos filtra por establecimiento (el de cada sucursal).
import { consultar, pool } from '../db/pool.ts';
import type { Ambiente, EventoResumen, HuecosNumeracion, Listado, NumeracionEstado } from '../domain/contratos.ts';
import { nombreTipoDocumento } from '../domain/estados.ts';
import { ahoraParaguay } from '../domain/fechas.ts';
import { listarEventos } from '../repositorios/eventos.ts';
import type { EstadoEvento, TipoEvento } from '../repositorios/eventos.ts';
import { aEventoResumen } from './documentos.ts';

const MAX_HUECOS = 1000;

interface FilaNumeracion {
  id: number; timbrado_id: number; timbrado_numero: string; ambiente: Ambiente; tipo_documento: number;
  establecimiento: string; punto: string; ultimo_numero: number; activo: boolean; vigente: boolean;
}

function aNumeracionEstado(f: FilaNumeracion): NumeracionEstado {
  return {
    id: f.id,
    timbradoId: f.timbrado_id,
    timbradoNumero: f.timbrado_numero,
    ambiente: f.ambiente,
    tipoDocumento: f.tipo_documento,
    tipoDocumentoNombre: nombreTipoDocumento(f.tipo_documento),
    establecimiento: f.establecimiento,
    punto: f.punto,
    ultimoNumero: f.ultimo_numero,
    proximoNumero: `${f.establecimiento}-${f.punto}-${String(f.ultimo_numero + 1).padStart(7, '0')}`,
    activo: f.activo,
    vigente: f.vigente,
  };
}

/** Numeraciones del ambiente. `vigente` = timbrado activo y hoy (Paraguay) dentro de sus fechas; no mira `numeraciones.activo`. */
export async function listarNumeraciones(ambiente: Ambiente): Promise<NumeracionEstado[]> {
  const filas = await consultar<FilaNumeracion>(
    `SELECT n.id, n.timbrado_id, t.numero AS timbrado_numero, t.ambiente, n.tipo_documento, n.establecimiento, n.punto,
            n.ultimo_numero, n.activo,
            (t.activo AND t.fecha_inicio <= $2::date AND (t.fecha_fin IS NULL OR t.fecha_fin >= $2::date)) AS vigente
     FROM numeraciones n
     JOIN timbrados t ON t.id = n.timbrado_id
     WHERE t.ambiente = $1
     ORDER BY t.ambiente, n.tipo_documento, n.establecimiento, n.punto, n.id`,
    [ambiente, ahoraParaguay().slice(0, 10)],
    pool,
  );
  return filas.map(aNumeracionEstado);
}

/** §7.4: números sin documento ni inutilización registrada entre el primero usado y `ultimo_numero`, y los documentos rechazados. */
export async function calcularHuecos(ambiente: Ambiente): Promise<HuecosNumeracion[]> {
  const resultado: HuecosNumeracion[] = [];
  for (const numeracion of (await listarNumeraciones(ambiente)).filter((n) => n.ultimoNumero > 0)) {
    const [uso] = await consultar<{ minimo: number | null }>(
      `SELECT LEAST(
          (SELECT min(numero) FROM documentos WHERE numeracion_id = $1),
          (SELECT min(numero_desde) FROM eventos WHERE tipo = 'inutilizacion' AND estado = 'registrado' AND numeracion_id = $1)
        ) AS minimo`,
      [numeracion.id],
      pool,
    );
    const minimo = uso?.minimo ?? null;
    let sinDocumento: number[] = [];
    if (minimo !== null) {
      const filas = await consultar<{ n: number }>(
        `SELECT g.n FROM generate_series($2::int, $3::int) g(n)
         WHERE NOT EXISTS (SELECT 1 FROM documentos d WHERE d.numeracion_id = $1 AND d.numero = g.n)
           AND NOT EXISTS (SELECT 1 FROM eventos e WHERE e.tipo = 'inutilizacion' AND e.estado = 'registrado'
                           AND e.numeracion_id = $1 AND g.n BETWEEN e.numero_desde AND e.numero_hasta)
         ORDER BY g.n LIMIT ${MAX_HUECOS + 1}`,
        [numeracion.id, minimo, numeracion.ultimoNumero],
        pool,
      );
      sinDocumento = filas.map((f) => f.n);
    }
    const truncado = sinDocumento.length > MAX_HUECOS;
    const rechazados = await consultar<{ numero: number; id: number; fecha_emision: string }>(
      `SELECT numero, id, fecha_emision FROM documentos WHERE numeracion_id = $1 AND estado = 'rechazado' ORDER BY numero`,
      [numeracion.id],
      pool,
    );
    resultado.push({
      numeracion,
      sinDocumento: truncado ? sinDocumento.slice(0, MAX_HUECOS) : sinDocumento,
      truncado,
      rechazados: rechazados.map((d) => ({ numero: d.numero, documentoId: d.id, fechaEmision: d.fecha_emision.replace(' ', 'T') })),
    });
  }
  return resultado;
}

export async function listarEventosApi(f: {
  establecimientos: readonly string[] | null;
  tipo?: TipoEvento | undefined;
  estado?: EstadoEvento | undefined;
  desde?: string | undefined;
  hasta?: string | undefined;
  pagina: number;
  porPagina: number;
}): Promise<Listado<EventoResumen>> {
  const { filas, total } = await listarEventos(pool, f);
  return { items: filas.map(aEventoResumen), total, pagina: f.pagina, porPagina: f.porPagina };
}
