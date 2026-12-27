// Modo simulado (§13.3): un setapi falso que devuelve `crudo` con la misma forma que la librería real,
// de modo que el cliente y los analizadores son los mismos. Nunca abre una conexión.
import { env } from '../config/env.ts';
import { estadoGlobal } from '../utils/global.ts';
import { extraerCdc } from '../utils/xml.ts';
import { ErrorComunicacionSifen } from './cliente.ts';
import type { SetapiMinimo } from './cliente.ts';

export type ResultadoSimulado = 'aprobado' | 'rechazado' | 'error_red' | 'lote_en_proceso' | 'duplicado';

// ADAPTADO para farmacia: estado en globalThis (utils/global.ts); Next.js puede cargar este módulo dos veces.
// `lotes`: lotes recibidos por este proceso, número de lote -> CDC de sus documentos.
const estado = estadoGlobal('simulador', (): { forzado: ResultadoSimulado | null; lotes: Map<string, string[]> } => ({
  forzado: null,
  lotes: new Map<string, string[]>(),
}));
const lotes = estado.lotes;

/** Cambia el resultado en memoria, solo para pruebas. `null` vuelve al de SIFEN_SIMULADO_RESULTADO. */
export function fijarResultadoSimulado(r: ResultadoSimulado | null): void {
  estado.forzado = r;
}

function resultadoActual(): ResultadoSimulado {
  return estado.forzado ?? env.sifenSimuladoResultado;
}

const SUFIJO = ' (simulado)';

function errorDeRed(): ErrorComunicacionSifen {
  return new ErrorComunicacionSifen(`ECONNRESET${SUFIJO}`, true);
}

function procesos(codigo: string, mensaje: string): Record<string, string> {
  return { 'ns2:dCodRes': codigo, 'ns2:dMsgRes': `${mensaje}${SUFIJO}` };
}

/** Código, estado y mensaje de un documento procesado según el resultado vigente. */
function veredicto(r: ResultadoSimulado): { estado: string; codigo: string; mensaje: string } {
  if (r === 'rechazado') return { estado: 'Rechazado', codigo: '0160', mensaje: 'XML mal formado' };
  if (r === 'duplicado') return { estado: 'Rechazado', codigo: '1001', mensaje: 'CDC duplicado' };
  return { estado: 'Aprobado', codigo: '0260', mensaje: 'Autorización del DE satisfactoria' };
}

export function crearSetapiSimulado(): SetapiMinimo {
  return {
    async recibe(_id, xml) {
      const r = resultadoActual();
      if (r === 'error_red') throw errorDeRed();
      const v = veredicto(r);
      return {
        'ns2:rRetEnviDe': {
          'ns2:rProtDe': {
            'ns2:id': extraerCdc(xml),
            'ns2:dEstRes': v.estado,
            'ns2:gResProc': procesos(v.codigo, v.mensaje),
          },
        },
      };
    },

    async recibeLote(id, xmls) {
      if (resultadoActual() === 'error_red') throw errorDeRed();
      const numero = `9${id}`;
      lotes.set(numero, xmls.map((x) => extraerCdc(x)));
      return {
        'ns2:rResEnviLoteDe': {
          'ns2:dCodRes': '0300',
          'ns2:dMsgRes': `Lote recibido con éxito${SUFIJO}`,
          'ns2:dProtConsLote': numero,
        },
      };
    },

    async consultaLote(_id, numeroLote) {
      const r = resultadoActual();
      if (r === 'error_red') throw errorDeRed();
      const cdcs = lotes.get(String(numeroLote));
      if (cdcs === undefined) {
        return {
          'ns2:rResEnviConsLoteDe': {
            'ns2:dCodResLot': '0360',
            'ns2:dMsgResLot': `Lote inexistente${SUFIJO}`,
          },
        };
      }
      if (r === 'lote_en_proceso') {
        return {
          'ns2:rResEnviConsLoteDe': {
            'ns2:dCodResLot': '0361',
            'ns2:dMsgResLot': `Lote en procesamiento${SUFIJO}`,
          },
        };
      }
      const v = veredicto(r);
      return {
        'ns2:rResEnviConsLoteDe': {
          'ns2:dCodResLot': '0362',
          'ns2:dMsgResLot': `Procesamiento de lote concluido${SUFIJO}`,
          'ns2:gResProcLote': cdcs.map((cdc) => ({
            'ns2:id': cdc,
            'ns2:dEstRes': v.estado,
            'ns2:gResProc': procesos(v.codigo, v.mensaje),
          })),
        },
      };
    },

    async consulta() {
      const r = resultadoActual();
      if (r === 'error_red') throw errorDeRed();
      if (r === 'rechazado' || r === 'lote_en_proceso') {
        return { 'ns2:rEnviConsDeResponse': procesos('0420', 'CDC inexistente') };
      }
      return {
        'ns2:rEnviConsDeResponse': { ...procesos('0422', 'CDC encontrado'), 'ns2:dEstRes': 'Aprobado' },
      };
    },

    async consultaRUC(_id, ruc) {
      if (resultadoActual() === 'error_red') throw errorDeRed();
      return {
        'ns2:rResEnviConsRUC': {
          ...procesos('0502', 'RUC encontrado'),
          'ns2:xContRUC': {
            'ns2:dRUCCons': ruc,
            'ns2:dRazCons': 'CONTRIBUYENTE SIMULADO',
            'ns2:dCodEstCons': 'ACT',
          },
        },
      };
    },

    async evento() {
      const r = resultadoActual();
      if (r === 'error_red') throw errorDeRed();
      const rechazado = r === 'rechazado';
      return {
        'ns2:rRetEnviEventoDe': {
          'ns2:gResProcEVe': {
            'ns2:dEstRes': rechazado ? 'Rechazado' : 'Aprobado',
            'ns2:gResProc': rechazado
              ? procesos('4000', 'Evento rechazado')
              : procesos('0600', 'Evento registrado correctamente'),
          },
        },
      };
    },
  };
}
