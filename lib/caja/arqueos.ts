// El arqueo: se abre la caja con un fondo, se anota todo lo que entra y sale, y al cerrarla se compara lo que tiene que haber
// con lo que se contó (el total de cada medio de pago, sin billetes ni monedas).
import type { PoolClient } from 'pg'
import { z } from 'zod'
import type { Listado } from '../catalogo/articulos.ts'
import { plantillaVigente } from '../comprobantes/plantillas.ts'
import type { ConfigTicket } from '../comprobantes/plantillas.ts'
import { gs, NOMBRE_PAGO } from '../comprobantes/ticket.ts'
import type { Renglon } from '../comprobantes/ticket.ts'
import { fechaHora } from '../format.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { diaDeFiltro } from '../pos/fechas.ts'
import { bloquearClave, hashDePedido } from '../pos/idempotencia.ts'
import { datosDelNegocio } from '../pos/negocio.ts'
import type { ArqueoDetalle, ArqueoResumen, CuentasArqueo, ImporteMedio, MedioCaja, OperacionCaja, TipoMovimientoCaja } from '../pos-types.ts'
import { enCual, exigirActual, exigirVisible, textoSoloMira } from '../sucursales/alcance.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { sucursalImpresa } from '../sucursales/sucursales.ts'
import { conciliarVentas } from '../ventas/conciliar.ts'
import { renglonesArqueo } from './arqueo-ticket.ts'
import { cuentasDelArqueo, diferenciaEn, diferenciasDe, MEDIOS_CAJA } from './cuentas.ts'
import type { GrupoCaja } from './cuentas.ts'
import { lanzar, validar } from './errores.ts'
import { cajaCerrada } from './movimientos.ts'

const MAXIMO = 1_000_000_000
const importe = (que: string) => z.number({ error: `${que}: falta el importe` }).int(`${que}: un número entero`).max(MAXIMO, `${que}: el número es demasiado grande`)
/** Un medio que no es efectivo puede quedar en negativo: hoy se le devolvió a la tarjeta una venta de otro día. */
const otroMedio = (medio: MedioCaja) => importe(NOMBRE_PAGO[medio]).min(-MAXIMO).optional()

export const esquemaApertura = z.strictObject({ fondoInicial: importe('Fondo inicial').min(0, 'Fondo inicial: no puede ser negativo') })

export const esquemaCierre = z.strictObject({
    contado: z.strictObject({
        efectivo: importe('Efectivo').min(0, 'Efectivo: no puede ser negativo'),
        tarjeta_debito: otroMedio('tarjeta_debito'),
        tarjeta_credito: otroMedio('tarjeta_credito'),
        transferencia: otroMedio('transferencia'),
        billetera: otroMedio('billetera'),
        pago_electronico: otroMedio('pago_electronico'),
        otro: otroMedio('otro'),
    }),
    observacion: z.string().trim().max(500, 'Observación: hasta 500 caracteres').optional(),
    /** El de cuando se empezó a contar (ArqueoDetalle): si entró otra operación después, lo contado ya no vale. */
    ultimoMovimientoId: z.number().int().min(0),
    /** Quien cierra ya vio que no coincide y lo cierra igual. */
    confirmar: z.boolean().optional(),
})

export const esquemaManual = z.strictObject({
    /** La genera la pantalla: repetir el pedido porque se cortó la respuesta no lo anota dos veces. */
    idempotencia: z.uuid('idempotencia debe ser un UUID'),
    tipo: z.enum(['ingreso', 'retiro'], { error: 'Indicá si es un ingreso o un retiro' }),
    monto: importe('Importe').min(1, 'Importe: mayor que cero'),
    motivo: z.string().trim().min(3, 'Motivo: de 3 a 200 caracteres').max(200, 'Motivo: de 3 a 200 caracteres'),
})

interface FilaArqueoBase {
    id: number; sucursal_id: number; sucursal: string; caja_id: number; caja: string; fondo_inicial: number; abierto_en: Date; abierto_por_id: number; abierto_por: string
    cerrado_en: Date | null; cerrado_por_id: number | null; cerrado_por: string | null; observacion: string | null
}

const SELECT_ARQUEO = `
    SELECT a.id, k.sucursal_id, z.nombre AS sucursal, a.caja_id, k.nombre AS caja, a.fondo_inicial::float8 AS fondo_inicial, a.abierto_en, a.abierto_por AS abierto_por_id, ua.nombre AS abierto_por,
           a.cerrado_en, a.cerrado_por AS cerrado_por_id, uc.nombre AS cerrado_por, a.observacion
    FROM pos.arqueos a JOIN pos.cajas k ON k.id = a.caja_id JOIN pos.sucursales z ON z.id = k.sucursal_id
    JOIN sifen.usuarios ua ON ua.id = a.abierto_por LEFT JOIN sifen.usuarios uc ON uc.id = a.cerrado_por`

const NO_EXISTE = 'No existe el arqueo'

async function filaArqueo(id: number, c: Ejecutor = pool): Promise<FilaArqueoBase> {
    const [a] = await consultar<FilaArqueoBase>(`${SELECT_ARQUEO} WHERE a.id = $1`, [id], c)
    if (!a) throw new ErrorPos('NO_ENCONTRADO', NO_EXISTE)
    return a
}

async function movimientosSumados(arqueoId: number, c: Ejecutor): Promise<{ grupos: GrupoCaja[]; ultimoMovimientoId: number }> {
    const grupos = await consultar<GrupoCaja>(
        // sucursal: los de un arqueo, que ya se comprobó
        `SELECT tipo, medio, count(DISTINCT coalesce(devolucion_id, venta_id, id))::int AS cantidad, sum(monto)::float8 AS monto
         FROM pos.movimientos_caja WHERE arqueo_id = $1 GROUP BY GROUPING SETS ((tipo, medio), (tipo))`,
        [arqueoId],
        c
    )
    // sucursal: los de un arqueo, que ya se comprobó
    const [{ ultimo }] = await consultar<{ ultimo: number }>('SELECT coalesce(max(id), 0)::int AS ultimo FROM pos.movimientos_caja WHERE arqueo_id = $1', [arqueoId], c)
    return { grupos, ultimoMovimientoId: ultimo }
}

const contadoDe = (arqueoId: number, c: Ejecutor = pool) => consultar<ImporteMedio>('SELECT medio, contado::float8 AS monto FROM pos.arqueo_medios WHERE arqueo_id = $1', [arqueoId], c)

/** Lo que SIFEN ya confirmó entra antes de mostrar o contar. Si no se puede ahora, lo trae después el conciliador. */
const ponerAlDia = () => conciliarVentas().catch((e: unknown) => console.error('[farmacia] no se pudo conciliar antes del arqueo:', e))

/** `caja.operar` abre, cuenta y cierra; `caja.ver` además ve las cuentas de todos. */
const veTodo = (s: ActorPos) => s.permisos.has('caja.ver')

/** Con `caja.operar` se opera la caja abierta (también si la abrió otro) y se ven los arqueos propios; con `caja.ver`, todos los de las sucursales que ve. */
function exigirAcceso(a: FilaArqueoBase, s: ActorPos): void {
    exigirVisible(s.alcance, a.sucursal_id, NO_EXISTE)
    const propio = a.cerrado_en === null || a.abierto_por_id === s.usuarioId || a.cerrado_por_id === s.usuarioId
    if (!veTodo(s) && !(s.permisos.has('caja.operar') && propio)) throw new ErrorPos('SIN_PERMISO', 'No tiene permiso para ver este arqueo')
}

export async function obtenerArqueo(id: number, s: ActorPos): Promise<ArqueoDetalle> {
    const a = await filaArqueo(id)
    exigirAcceso(a, s)
    const { grupos, ultimoMovimientoId } = await movimientosSumados(id, pool)
    const cerrado = a.cerrado_en !== null
    const [porConfirmar] = cerrado
        ? [{ anulaciones: 0, devoluciones: 0 }]
        : await consultar<ArqueoDetalle['porConfirmar']>(
              // sucursal: lo que espera en esa caja
              `SELECT (SELECT count(*)::int FROM pos.ventas WHERE estado = 'anulacion_pendiente' AND anulacion_caja_id = $1) AS anulaciones,
                      (SELECT count(*)::int FROM pos.devoluciones WHERE estado = 'borrador' AND caja_id = $1) AS devoluciones`,
              [a.caja_id]
          )
    return {
        id, sucursal: { id: a.sucursal_id, nombre: a.sucursal }, cajaId: a.caja_id, caja: a.caja, abiertoEn: a.abierto_en.toISOString(), abiertoPor: a.abierto_por,
        cerradoEn: a.cerrado_en?.toISOString() ?? null, cerradoPor: a.cerrado_por, fondoInicial: a.fondo_inicial, observacion: a.observacion,
        cuentas: cerrado || veTodo(s) ? cuentasDelArqueo(a.fondo_inicial, grupos, cerrado ? await contadoDe(id) : null) : null,
        ultimoMovimientoId, porConfirmar,
    }
}

/** El arqueo en curso o cerrado, con lo último que confirmó SIFEN. */
export async function verArqueo(id: number, s: ActorPos): Promise<ArqueoDetalle> {
    await ponerAlDia()
    return obtenerArqueo(id, s)
}

interface CajaTrabada {
    id: number
    sucursal_id: number
    nombre: string
    activa: boolean
}

/** Traba la caja, que tiene que ser de la sucursal de quien la pide: espera a que termine lo que se está cobrando y nadie más la abre, la cierra ni cobra hasta terminar. */
async function trabarCaja(c: PoolClient, cajaId: number, s: ActorPos): Promise<CajaTrabada> {
    const [caja] = await consultar<CajaTrabada>('SELECT id, sucursal_id, nombre, activa FROM pos.cajas WHERE id = $1 FOR UPDATE', [cajaId], c)
    if (!caja) throw new ErrorPos('NO_ENCONTRADO', 'No existe la caja')
    exigirActual(s.alcance, caja.sucursal_id, 'No existe la caja')
    return caja
}

const arqueoAbiertoDe = async (c: PoolClient, cajaId: number): Promise<FilaArqueoBase | undefined> => (await consultar<FilaArqueoBase>(`${SELECT_ARQUEO} WHERE a.caja_id = $1 AND a.cerrado_en IS NULL`, [cajaId], c))[0]

export async function abrirCaja(cajaId: number, datos: unknown, s: ActorPos): Promise<ArqueoDetalle> {
    const { fondoInicial } = validar(esquemaApertura, datos)
    const id = await enTransaccion(async (c) => {
        const caja = await trabarCaja(c, cajaId, s)
        // Se lee con la caja trabada: el alcance es de cuando empezó el pedido, y mientras tanto pueden haber cerrado la sucursal.
        const [sucursal] = await consultar<{ nombre: string; activa: boolean }>('SELECT nombre, activa FROM pos.sucursales WHERE id = $1', [caja.sucursal_id], c)
        if (!sucursal.activa) throw new ErrorPos('SIN_PERMISO', textoSoloMira(sucursal))
        if (!caja.activa) throw new ErrorPos('ESTADO_NO_PERMITE', `«${caja.nombre}» está desactivada`)
        const abierto = await arqueoAbiertoDe(c, cajaId)
        if (abierto) throw new ErrorPos('CONFLICTO', `«${caja.nombre}» ya está abierta: la abrió ${abierto.abierto_por} el ${fechaHora(abierto.abierto_en.toISOString())}`, [{ arqueoId: abierto.id }])
        // sucursal: la de su caja
        const [nuevo] = await consultar<{ id: number }>('INSERT INTO pos.arqueos (caja_id, fondo_inicial, abierto_por) VALUES ($1, $2, $3) RETURNING id', [cajaId, fondoInicial, s.usuarioId], c)
        // sucursal: los de esa caja
        const esperaban = await consultar('UPDATE pos.movimientos_caja SET arqueo_id = $1 WHERE caja_id = $2 AND arqueo_id IS NULL RETURNING id', [nuevo.id, cajaId], c)
        await registrarBitacora(c, { accion: 'caja.abrir', exito: true, sucursalId: caja.sucursal_id, usuarioId: s.usuarioId, entidad: 'arqueo', entidadId: String(nuevo.id), detalle: { caja: caja.nombre, fondoInicial, ...(esperaban.length > 0 ? { movimientosEnEspera: esperaban.length } : {}) } })
        return nuevo.id
    }).catch(lanzar)
    return obtenerArqueo(id, s)
}

type Contado = z.output<typeof esquemaCierre>['contado']
const importesDe = (contado: Contado): ImporteMedio[] => MEDIOS_CAJA.flatMap((medio) => (contado[medio] ? [{ medio, monto: contado[medio] }] : []))

/** Quien no puede ver las cuentas se entera de en qué medio no coincide, no de cuánto tiene que haber. */
function noCoincide(cuentas: CuentasArqueo, s: ActorPos): ErrorPos {
    const diferencias = diferenciasDe(cuentas.medios)
    const mensaje = veTodo(s)
        ? `No coincide. ${diferencias.map(diferenciaEn).join('. ')}.`
        : `Lo que contaste no coincide con lo registrado en: ${diferencias.map((d) => NOMBRE_PAGO[d.medio]).join(', ')}.`
    return new ErrorPos('REQUIERE_CONFIRMACION', `${mensaje} Contá de nuevo; si está bien, cerrá igual.`, diferencias.map((d) => (veTodo(s) ? d : { medio: d.medio })))
}

/** El mismo cierre otra vez (se cortó la respuesta) no es un error. */
async function yaCerrado(c: PoolClient, a: FilaArqueoBase, contado: readonly ImporteMedio[], s: ActorPos): Promise<void> {
    const guardado = (await contadoDe(a.id, c)).filter((g) => g.monto !== 0)
    const igual = a.cerrado_por_id === s.usuarioId && guardado.length === contado.length && contado.every((i) => guardado.some((g) => g.medio === i.medio && g.monto === i.monto))
    if (!igual) throw new ErrorPos('ESTADO_NO_PERMITE', `El arqueo ya está cerrado: lo cerró ${a.cerrado_por} el ${fechaHora(a.cerrado_en?.toISOString() ?? '')}`)
}

export async function cerrarArqueo(id: number, datos: unknown, s: ActorPos): Promise<ArqueoDetalle> {
    const d = validar(esquemaCierre, datos)
    const contado = importesDe(d.contado)
    const { caja_id: cajaId, sucursal_id: sucursalId } = await filaArqueo(id)
    exigirActual(s.alcance, sucursalId, NO_EXISTE)
    await ponerAlDia()
    const bitacora = { accion: 'caja.cerrar', sucursalId, usuarioId: s.usuarioId, entidad: 'arqueo', entidadId: String(id) }
    try {
        await enTransaccion(async (c) => {
            await trabarCaja(c, cajaId, s)
            const a = await filaArqueo(id, c)
            if (a.cerrado_en !== null) return yaCerrado(c, a, contado, s)
            const { grupos, ultimoMovimientoId } = await movimientosSumados(id, c)
            if (ultimoMovimientoId > d.ultimoMovimientoId) {
                throw new ErrorPos('CONFLICTO', 'Entró otra operación en la caja mientras contabas: contá de nuevo y volvé a cerrar', [{ ultimoMovimientoId }])
            }
            const cuentas = cuentasDelArqueo(a.fondo_inicial, grupos, contado)
            const diferencias = diferenciasDe(cuentas.medios)
            if (diferencias.length > 0 && !d.confirmar) throw noCoincide(cuentas, s)
            for (const m of cuentas.medios.filter((x) => x.medio === 'efectivo' || x.esperado !== 0 || x.contado !== 0)) {
                await consultar('INSERT INTO pos.arqueo_medios (arqueo_id, medio, esperado, contado) VALUES ($1, $2, $3, $4)', [id, m.medio, m.esperado, m.contado], c)
            }
            // sucursal: por id, y ya se comprobó que es de la actual
            await consultar('UPDATE pos.arqueos SET cerrado_en = now(), cerrado_por = $2, observacion = $3 WHERE id = $1', [id, s.usuarioId, d.observacion || null], c)
            await registrarBitacora(c, { ...bitacora, exito: true, detalle: { caja: a.caja, esperado: cuentas.esperado, contado: cuentas.contado, ...(diferencias.length > 0 ? { diferencias } : {}) } })
        })
    } catch (e) {
        // Un intento que no coincidió no cierra nada, pero queda escrito lo que se declaró.
        if (e instanceof ErrorPos && e.codigo === 'REQUIERE_CONFIRMACION') await registrarBitacora(pool, { ...bitacora, exito: false, detalle: { contado: d.contado } })
        lanzar(e)
    }
    return obtenerArqueo(id, s)
}

/** Un ingreso o un retiro de efectivo que no es una venta: cambio, un pago, plata que va al banco. */
export async function anotarManual(cajaId: number, datos: unknown, s: ActorPos): Promise<{ arqueoId: number; yaExistia: boolean }> {
    const { idempotencia, ...d } = validar(esquemaManual, datos)
    const hash = hashDePedido({ cajaId, ...d })
    return enTransaccion(async (c) => {
        await bloquearClave(c, idempotencia)
        const caja = await trabarCaja(c, cajaId, s)
        // La clave es una sola en toda la empresa.
        const [previo] = await consultar<{ arqueo_id: number; hash_pedido: string; sucursal_id: number }>('SELECT arqueo_id, hash_pedido, sucursal_id FROM pos.movimientos_caja WHERE idempotencia = $1', [idempotencia], c)
        if (previo) {
            if (previo.sucursal_id !== caja.sucursal_id) throw new ErrorPos('CONFLICTO', `Ya quedó anotado ${enCual(s.alcance, previo.sucursal_id)}: acá no se anotó nada`)
            if (previo.hash_pedido !== hash) throw new ErrorPos('CONFLICTO', 'Ya quedó anotado, de antes de los últimos cambios: revisalo en la caja', [{ arqueoId: previo.arqueo_id }])
            return { arqueoId: previo.arqueo_id, yaExistia: true }
        }
        const a = await arqueoAbiertoDe(c, cajaId)
        if (!a) throw cajaCerrada(caja)
        if (d.tipo === 'retiro') {
            // sucursal: los del arqueo de esa caja
            const [{ efectivo }] = await consultar<{ efectivo: number }>("SELECT coalesce(sum(monto), 0)::float8 AS efectivo FROM pos.movimientos_caja WHERE arqueo_id = $1 AND medio = 'efectivo'", [a.id], c)
            const hay = a.fondo_inicial + efectivo
            if (d.monto > hay) throw new ErrorPos('ESTADO_NO_PERMITE', veTodo(s) ? `En la caja tiene que haber ${gs(hay)} en efectivo: no puede salir más` : 'No puede salir más efectivo del que tiene que haber en la caja')
        }
        await consultar(
            "INSERT INTO pos.movimientos_caja (sucursal_id, caja_id, arqueo_id, tipo, medio, monto, motivo, usuario_id, idempotencia, hash_pedido) VALUES ($1, $2, $3, $4, 'efectivo', $5, $6, $7, $8, $9)",
            [caja.sucursal_id, cajaId, a.id, d.tipo, d.tipo === 'ingreso' ? d.monto : -d.monto, d.motivo, s.usuarioId, idempotencia, hash],
            c
        )
        await registrarBitacora(c, { accion: 'caja.movimiento', exito: true, sucursalId: caja.sucursal_id, usuarioId: s.usuarioId, entidad: 'arqueo', entidadId: String(a.id), detalle: { caja: caja.nombre, ...d } })
        return { arqueoId: a.id, yaExistia: false }
    }).catch(lanzar)
}

// ---------- Historial ----------

export interface FiltroArqueos {
    /** De qué sucursales: las que pidió quien pregunta, que tiene que verlas. */
    sucursales: readonly number[]
    cajaId?: number | null
    /** Días de Asunción en que se cerró (AAAA-MM-DD). */
    desde?: string | null
    hasta?: string | null
    /** Solo los que no coincidieron en algún medio. */
    conDiferencia?: boolean
    pagina?: number
    porPagina?: number
}

const paginado = (f: { pagina?: number; porPagina?: number }) => ({ porPagina: Math.min(100, Math.max(1, f.porPagina ?? 50)), pagina: Math.max(1, f.pagina ?? 1) })

/** Los arqueos cerrados, del último al primero. Sin `caja.ver`, solo los que abrió o cerró quien pregunta. */
export async function listarArqueos(f: FiltroArqueos, s: ActorPos): Promise<Listado<ArqueoResumen>> {
    if (!veTodo(s) && !s.permisos.has('caja.operar')) throw new ErrorPos('SIN_PERMISO', 'No tiene permiso para ver los arqueos')
    const { porPagina, pagina } = paginado(f)
    const donde = `
        WHERE a.cerrado_en IS NOT NULL
          AND ($1::int IS NULL OR a.caja_id = $1)
          AND ($2::date IS NULL OR a.cerrado_en >= ($2::date::timestamp AT TIME ZONE 'America/Asuncion'))
          AND ($3::date IS NULL OR a.cerrado_en < (($3::date + 1)::timestamp AT TIME ZONE 'America/Asuncion'))
          AND (NOT $4::boolean OR EXISTS (SELECT 1 FROM pos.arqueo_medios m WHERE m.arqueo_id = a.id AND m.contado <> m.esperado))
          AND ($5::int IS NULL OR $5 IN (a.abierto_por, a.cerrado_por))
          AND k.sucursal_id = ANY($6::int[])`
    const params = [f.cajaId ?? null, diaDeFiltro('desde', f.desde), diaDeFiltro('hasta', f.hasta), f.conDiferencia === true, veTodo(s) ? null : s.usuarioId, f.sucursales]
    // sucursal: la filtra `donde`
    const [{ total }] = await consultar<{ total: number }>(`SELECT count(*)::int AS total FROM pos.arqueos a JOIN pos.cajas k ON k.id = a.caja_id ${donde}`, params)
    const filas = await consultar<FilaArqueoBase>(`${SELECT_ARQUEO} ${donde} ORDER BY a.cerrado_en DESC, a.id DESC LIMIT $7 OFFSET $8`, [...params, porPagina, (pagina - 1) * porPagina])
    const medios = await consultar<{ arqueo_id: number; medio: MedioCaja; esperado: number; contado: number }>(
        'SELECT arqueo_id, medio, esperado::float8 AS esperado, contado::float8 AS contado FROM pos.arqueo_medios WHERE arqueo_id = ANY($1::int[])',
        [filas.map((x) => x.id)]
    )
    const items = filas.map((a): ArqueoResumen => {
        const suyos = medios.filter((m) => m.arqueo_id === a.id)
        return {
            id: a.id, sucursal: { id: a.sucursal_id, nombre: a.sucursal }, cajaId: a.caja_id, caja: a.caja, abiertoEn: a.abierto_en.toISOString(), abiertoPor: a.abierto_por,
            cerradoEn: a.cerrado_en?.toISOString() ?? null, cerradoPor: a.cerrado_por,
            esperado: suyos.reduce((t, m) => t + m.esperado, 0), contado: suyos.reduce((t, m) => t + m.contado, 0),
            diferencias: MEDIOS_CAJA.flatMap((medio) => suyos.filter((m) => m.medio === medio && m.contado !== m.esperado).map((m) => ({ medio, monto: m.contado - m.esperado }))),
        }
    })
    return { items, total, pagina, porPagina }
}

export interface FiltroOperaciones {
    tipo?: TipoMovimientoCaja | null
    pagina?: number
    porPagina?: number
}

interface FilaOperacion {
    id: number; creado_en: Date; tipo: TipoMovimientoCaja; medio: MedioCaja; monto: number; venta_id: number | null; devolucion_id: number | null
    factura: string | null; nota_credito: string | null; cliente: string | null; usuario: string; motivo: string | null
}

// sucursal: las de un arqueo, que ya se comprobó
const SELECT_OPERACION = `
    SELECT m.id, m.creado_en, m.tipo, m.medio, m.monto, m.venta_id, m.devolucion_id, d.numero_completo AS factura, nc.numero_completo AS nota_credito,
           v.cliente ->> 'nombre' AS cliente, u.nombre AS usuario,
           CASE m.tipo WHEN 'anulacion' THEN v.motivo_anulacion WHEN 'devolucion' THEN dv.motivo ELSE m.motivo END AS motivo
    FROM pos.movimientos_caja m
    JOIN sifen.usuarios u ON u.id = m.usuario_id
    LEFT JOIN pos.ventas v ON v.id = m.venta_id
    LEFT JOIN sifen.documentos d ON d.id = v.documento_id
    LEFT JOIN pos.devoluciones dv ON dv.id = m.devolucion_id
    LEFT JOIN sifen.documentos nc ON nc.id = dv.documento_nc_id`

const aOperacion = (f: FilaOperacion): OperacionCaja => ({
    id: f.id, fecha: f.creado_en.toISOString(), tipo: f.tipo, medio: f.medio, monto: f.monto, ventaId: f.venta_id, devolucionId: f.devolucion_id,
    factura: f.factura, notaCredito: f.nota_credito, cliente: f.cliente, usuario: f.usuario, motivo: f.motivo,
})

/** Las operaciones del arqueo, de la última a la primera. Mientras la caja está abierta, quien cuenta sin ver las cuentas ve solo los ingresos y los retiros. */
export async function operacionesDelArqueo(id: number, f: FiltroOperaciones, s: ActorPos): Promise<Listado<OperacionCaja>> {
    const a = await filaArqueo(id)
    exigirAcceso(a, s)
    const { porPagina, pagina } = paginado(f)
    const donde = "WHERE m.arqueo_id = $1 AND ($2::text IS NULL OR m.tipo = $2) AND ($3::boolean OR m.tipo IN ('ingreso', 'retiro'))"
    const params = [id, f.tipo ?? null, a.cerrado_en !== null || veTodo(s)]
    // sucursal: las de un arqueo, que ya se comprobó
    const [{ total }] = await consultar<{ total: number }>(`SELECT count(*)::int AS total FROM pos.movimientos_caja m ${donde}`, params)
    const filas = await consultar<FilaOperacion>(`${SELECT_OPERACION} ${donde} ORDER BY m.id DESC LIMIT $4 OFFSET $5`, [...params, porPagina, (pagina - 1) * porPagina])
    return { items: filas.map(aOperacion), total, pagina, porPagina }
}

/** El arqueo cerrado, para imprimir en el papel del ticket. Con detalle, todas sus operaciones en orden. */
export async function ticketDeArqueo(id: number, conDetalle: boolean, s: ActorPos): Promise<{ renglones: Renglon[]; config: ConfigTicket }> {
    const a = await obtenerArqueo(id, s)
    if (a.cerradoEn === null) throw new ErrorPos('ESTADO_NO_PERMITE', 'La caja sigue abierta: el arqueo se imprime después de cerrarla')
    // Las filas de una operación tienen la misma hora (la de su transacción): así salen juntas.
    const filas = conDetalle ? await consultar<FilaOperacion>(`${SELECT_OPERACION} WHERE m.arqueo_id = $1 ORDER BY m.creado_en, m.tipo, coalesce(m.devolucion_id, m.venta_id, m.id), m.id`, [id]) : null
    const { hayVarias } = await sucursalImpresa(a.sucursal.id)
    return { renglones: renglonesArqueo(a, filas?.map(aOperacion) ?? null, await datosDelNegocio(), hayVarias), config: (await plantillaVigente()).config }
}
