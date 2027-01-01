// Cliente de la API de facturación electrónica (/api/sifen) para los componentes del POS ('use client').
// Solo usa fetch con rutas relativas: es para el navegador. En el servidor (route handlers, server actions) conviene
// llamar directo a lib/sifen/servicios en lugar de hacer un pedido HTTP a sí mismo.
// Los tipos se importan con `import type`: no se empaqueta nada del servidor. Guía completa: docs/SIFEN.md.
import { revisarRespuesta } from './api-cliente.ts'
import { cabeceraSucursal } from './sucursales/navegador.ts'
import type {
  CodigoError,
  ConfiguracionCompleta,
  ElementoCatalogo,
  HuecosNumeracion,
  SemaforoSifen,
  DetalleError,
  DocumentoDetalle,
  DocumentoResumen,
  EstadoDocumento,
  Listado,
  ResultadoEmision,
  ResultadoEvento,
  SaludSistema,
} from '@/lib/sifen/domain/contratos'
import type { ClienteMinimo, DocumentoMinimo, NotaCreditoMinima } from '@/lib/sifen/domain/esquemas'
import type { FiltrosResumen, RenglonResumen } from '@/lib/sifen/repositorios/resumen'

export type { ClienteMinimo, DocumentoDetalle, DocumentoMinimo, DocumentoResumen, EstadoDocumento, NotaCreditoMinima, ResultadoEmision }

const PREFIJO = '/api/sifen'

/** Error de la API: `codigo` dice qué pasó (VALIDACION, CONFIGURACION_INCOMPLETA, SIFEN_NO_DISPONIBLE...). */
export class ErrorSifen extends Error {
  readonly codigo: CodigoError
  readonly estado: number
  readonly detalles: DetalleError[]

  constructor(codigo: CodigoError, mensaje: string, estado: number, detalles: DetalleError[]) {
    super(mensaje)
    this.name = 'ErrorSifen'
    this.codigo = codigo
    this.estado = estado
    this.detalles = detalles
  }
}

type RespuestaApi<T> =
  | { ok: true; data: T }
  | { ok: false; error: { codigo: CodigoError; mensaje: string; detalles: DetalleError[] } }

async function llamar<T>(metodo: 'GET' | 'POST' | 'PUT' | 'DELETE', ruta: string, cuerpo?: unknown): Promise<T> {
  const init: RequestInit = { method: metodo, headers: cabeceraSucursal() }
  if (cuerpo !== undefined) {
    init.headers = { ...cabeceraSucursal(), 'Content-Type': 'application/json' }
    init.body = JSON.stringify(cuerpo)
  }
  const respuesta = await fetch(`${PREFIJO}${ruta}`, init)
  revisarRespuesta(respuesta, `${PREFIJO}${ruta}`)
  let json: RespuestaApi<T>
  try {
    json = (await respuesta.json()) as RespuestaApi<T>
  } catch {
    throw new ErrorSifen('INTERNO', `Respuesta inesperada de la API de facturación (HTTP ${respuesta.status})`, respuesta.status, [])
  }
  if (!json.ok) throw new ErrorSifen(json.error.codigo, json.error.mensaje, respuesta.status, json.error.detalles)
  return json.data
}

function consulta(parametros: Record<string, string | number | undefined>): string {
  const p = new URLSearchParams()
  for (const [clave, valor] of Object.entries(parametros)) if (valor !== undefined) p.set(clave, String(valor))
  const texto = p.toString()
  return texto === '' ? '' : `?${texto}`
}

/**
 * Emite una factura electrónica (JSON mínimo: referencia, cliente opcional, pagos opcionales, items con precio IVA
 * incluido). `referencia` hace idempotente el pedido: repetirla devuelve el mismo documento (`yaExistia: true`).
 * Espera hasta `esperarSegundos` (0 a 60) el veredicto de SIFEN; si no llega, el documento queda `pendiente`/`en_lote`.
 */
export function emitirFactura(venta: DocumentoMinimo, esperarSegundos = 10): Promise<ResultadoEmision> {
  return llamar('POST', `/documentos${consulta({ esperarSegundos })}`, venta)
}

/** Nota de crédito sobre una factura aprobada (la factura no puede ser innominada: nominarla antes con nominarFactura). */
export function emitirNotaCredito(facturaId: number, nota: NotaCreditoMinima, esperarSegundos = 10): Promise<ResultadoEmision> {
  return llamar('POST', `/documentos/${facturaId}/notas-credito${consulta({ esperarSegundos })}`, nota)
}

/** Evento de nominación: agrega el cliente a una factura emitida «sin nombre» (requisito para una nota de crédito). */
export function nominarFactura(id: number, cliente: ClienteMinimo, motivo: string): Promise<ResultadoEvento> {
  return llamar('POST', `/documentos/${id}/nominar`, { cliente, motivo })
}

export function obtenerDocumento(id: number): Promise<DocumentoDetalle> {
  return llamar('GET', `/documentos/${id}`)
}

/** Documento de una venta por su referencia (tipo 1: factura; 5: nota de crédito). */
export function buscarPorReferencia(referencia: string, tipo: 1 | 5 = 1): Promise<DocumentoResumen> {
  return llamar('GET', `/documentos/por-referencia/${encodeURIComponent(referencia)}${consulta({ tipo })}`)
}

/** De qué establecimiento es una lista: un código («002») o «todos» los que uno ve. Sin decirlo, el de la sucursal actual. */
export interface DeEstablecimiento {
  establecimiento?: string
}

export interface FiltrosDocumentos extends DeEstablecimiento {
  ambiente?: 'test' | 'prod'
  /** AAAA-MM-DD */
  desde?: string
  /** AAAA-MM-DD */
  hasta?: string
  estado?: EstadoDocumento[]
  tipo?: 1 | 5
  /** Busca en número, CDC, referencia y receptor. */
  q?: string
  pagina?: number
  /** 10 a 100 */
  porPagina?: number
  orden?: 'fecha_desc' | 'fecha_asc' | 'total_desc'
}

export function listarDocumentos(f: FiltrosDocumentos = {}): Promise<Listado<DocumentoResumen>> {
  return llamar('GET', `/documentos${consulta({ ...f, estado: f.estado?.join(',') })}`)
}

/** Cuántos comprobantes hay y cuánto suman por día o por mes, según su tipo y su estado. Los dos días van incluidos. */
export function resumirDocumentos(f: Omit<FiltrosResumen, 'ambiente' | 'establecimientos'> & DeEstablecimiento): Promise<RenglonResumen[]> {
  return llamar('GET', `/documentos/resumen${consulta({ ...f })}`)
}

/** Cancelación ante SIFEN: factura hasta 48 h después de aprobada, nota de crédito hasta 168 h. */
export function cancelarDocumento(id: number, motivo: string): Promise<ResultadoEvento> {
  return llamar('POST', `/documentos/${id}/cancelar`, { motivo })
}

/** URL del KuDE en PDF, para abrir en otra pestaña o en un iframe de impresión. */
export function urlKude(id: number, formato: 'A4' | 'Ticket' = 'Ticket', descarga = false): string {
  return `${PREFIJO}/documentos/${id}/kude${consulta({ formato, descarga: descarga ? '1' : undefined })}`
}

export function obtenerConfiguracion(f: DeEstablecimiento = {}): Promise<ConfiguracionCompleta> {
  return llamar('GET', `/configuracion${consulta({ ...f })}`)
}

export function saludSifen(): Promise<SaludSistema> {
  return llamar('GET', '/sistema/salud')
}

// --- Configuración (fase 9, SPEC 8.8). Cada cambio responde con la configuración completa. Cuerpos: docs/SIFEN.md §3. ---

export type { ConfiguracionCompleta, ElementoCatalogo, HuecosNumeracion, SemaforoSifen, SaludSistema }
export type AmbienteSifen = 'test' | 'prod'

export interface DatosEmisorSifen {
  ruc: string; razonSocial: string; nombreFantasia: string | null; tipoContribuyente: 1 | 2; tipoRegimen: number | null
  actividades: Array<{ codigo: string; descripcion: string }>
}
export interface DatosEstablecimientoSifen {
  denominacion: string | null; direccion: string; numeroCasa: number; ciudad: number; telefono: string; email: string
  complementoDireccion1?: string | null; complementoDireccion2?: string | null
}
export interface AjusteEmisionSifen {
  establecimientoPorDefecto: string; puntoPorDefecto: string; tipoTransaccion: number; presencia: number
  unidadMedidaPorDefecto: number; redondeoSedeco: boolean; plazoCreditoPorDefecto: string; esperaMaximaSegundos: number
}

export const cambiarEmisor = (d: DatosEmisorSifen) => llamar<ConfiguracionCompleta>('PUT', '/configuracion/emisor', d)
export const crearEstablecimiento = (d: DatosEstablecimientoSifen & { codigo: string }) => llamar<ConfiguracionCompleta>('POST', '/configuracion/establecimientos', d)
/** Reemplaza todos los datos: el que no se manda queda vacío. */
export const editarEstablecimiento = (codigo: string, d: Required<DatosEstablecimientoSifen> & { activo: boolean }) =>
  llamar<ConfiguracionCompleta>('PUT', `/configuracion/establecimientos/${encodeURIComponent(codigo)}`, d)
export const crearPunto = (establecimiento: string, d: { codigo: string; descripcion: string | null }) =>
  llamar<ConfiguracionCompleta>('POST', `/configuracion/establecimientos/${encodeURIComponent(establecimiento)}/puntos`, d)
export const editarPunto = (establecimiento: string, punto: string, d: { descripcion: string | null; activo: boolean }) =>
  llamar<ConfiguracionCompleta>('PUT', `/configuracion/establecimientos/${encodeURIComponent(establecimiento)}/puntos/${encodeURIComponent(punto)}`, d)
export const crearTimbrado = (d: { numero: string; fechaInicio: string; fechaFin: string | null; ambiente: AmbienteSifen; observacion: string | null }) =>
  llamar<ConfiguracionCompleta>('POST', '/configuracion/timbrados', d)
export const editarTimbrado = (id: number, d: { fechaInicio: string; fechaFin: string | null; activo: boolean; observacion: string | null }) =>
  llamar<ConfiguracionCompleta>('PUT', `/configuracion/timbrados/${id}`, d)
export const cambiarCscTimbrado = (id: number, d: { idCsc: string; csc: string }) => llamar<ConfiguracionCompleta>('PUT', `/configuracion/timbrados/${id}/csc`, d)
export const cambiarCsc = (ambiente: AmbienteSifen, d: { idCsc: string; csc: string }) => llamar<ConfiguracionCompleta>('PUT', `/configuracion/csc/${ambiente}`, d)
export const crearNumeracion = (d: { timbradoId: number; tipoDocumento: 1 | 5; establecimiento: string; punto: string; ultimoNumero?: number }) =>
  llamar<ConfiguracionCompleta>('POST', '/configuracion/numeraciones', d)
export const editarNumeracion = (id: number, d: { activo?: boolean; ultimoNumero?: number }) => llamar<ConfiguracionCompleta>('PUT', `/configuracion/numeraciones/${id}`, d)
export const cargarCertificado = (d: { nombreArchivo: string; archivoBase64: string; clave: string; activar: boolean }) =>
  llamar<ConfiguracionCompleta>('POST', '/configuracion/certificados', d)
export const activarCertificado = (id: number) => llamar<ConfiguracionCompleta>('POST', `/configuracion/certificados/${id}/activar`)
export const cambiarAjusteSifen = (d: { ambiente: AmbienteSifen; modoEnvio: 'sincrono' | 'lote'; confirmarProduccion?: true }) =>
  llamar<ConfiguracionCompleta>('PUT', '/configuracion/sifen', d)
export const cambiarAjusteEmision = (d: AjusteEmisionSifen) => llamar<ConfiguracionCompleta>('PUT', '/configuracion/emision', d)
export interface AjusteSeguridadSifen { sesionHoras: number; maxIntentosLogin: number; bloqueoMinutos: number }
export const cambiarSeguridad = (d: AjusteSeguridadSifen) => llamar<ConfiguracionCompleta>('PUT', '/configuracion/seguridad', d)
export const huecosNumeracion = (f: DeEstablecimiento & { ambiente?: AmbienteSifen } = {}) => llamar<HuecosNumeracion[]>('GET', `/numeracion/huecos${consulta({ ...f })}`)
export const semaforoSifen = () => llamar<SemaforoSifen>('GET', '/sifen/semaforo')

/** Texto de cada código de `ConfiguracionCompleta.faltantes` (lib/sifen/servicios/configuracion.ts). */
const TEXTO_FALTANTE: Record<string, string> = {
  emisor: 'los datos de la empresa', actividades: 'la actividad económica', establecimiento: 'un establecimiento con punto de expedición activo',
  timbrado: 'un timbrado vigente', numeracion: 'la numeración de facturas', csc: 'el CSC de producción', certificado: 'un certificado vigente',
}
export const textoFaltante = (codigo: string): string => TEXTO_FALTANTE[codigo] ?? codigo
export const catalogoSifen = (nombre: string, q?: string) => llamar<ElementoCatalogo[]>('GET', `/catalogos/${encodeURIComponent(nombre)}${consulta({ q })}`)
