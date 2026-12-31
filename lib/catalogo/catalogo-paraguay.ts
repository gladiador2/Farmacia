// Medicamentos que se venden en Paraguay, para empezar con el catálogo cargado: 10 principios activos comunes y 5 controlados.
//
// Salen de las consultas públicas de DINAVISA al 30/12/2026: nombre, laboratorio, contenido de la caja y precio, de la lista
// de precios (`idPrecio`); el registro sanitario vigente, de la consulta de registros (`registro`), y la condición de venta,
// de su listado de medicamentos. La concentración es la del nombre o, si no la dice, la del prospecto o la del Vademécum de
// Paraguay. Lo que no está en ninguna queda vacío, para que lo complete la farmacia: los códigos de barras, el máximo de
// unidades por receta y la concentración del gel.
//
// - El precio de la caja es el máximo de venta al público. El de la unidad suelta se calcula: su parte de la caja, para abajo
//   y en múltiplos de 50 Gs., así nunca pasa del máximo.
// - «Receta simple archivada» es `receta_archivada` en los antibióticos y psicotrópico en los psicotrópicos; «receta
//   cuadruplicada», estupefaciente. La lista es la de las convenciones de la ONU (1971 y 1961).
// - IVA 5 %: es la tasa de los medicamentos registrados (Ley 6380/19, art. 90).
import { consultar } from '../pos/db.ts'
import type { CondicionVenta } from '../pos-types.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { crearArticulo } from './articulos.ts'
import type { ArticuloEntrada } from './esquemas.ts'

/** Viene en caja y se puede vender suelto, o es un envase que se vende entero. */
type Contenido = { porCaja: number; porBlister?: number; envase?: never } | { envase: string; porCaja?: never; porBlister?: never }

export type Medicamento = Contenido & {
    sku: string
    nombre: string
    laboratorio: string
    concentracion: string | null
    /** En qué se cuenta el stock. */
    unidad: 'comprimido' | 'cápsula' | 'ampolla' | 'frasco' | 'frasco ampolla' | 'pomo'
    /** Precio oficial de la caja o del envase, en guaraníes. */
    precio: number
    /** Si no es la de su grupo. */
    condicion?: CondicionVenta
    idPrecio: number
    registro: string
}

export interface GrupoCatalogo {
    principio: string
    categoria: string
    color: string
    icono: string
    condicion: CondicionVenta
    lista?: string
    medicamentos: readonly Medicamento[]
}

export const COMUNES: readonly GrupoCatalogo[] = [
    {
        principio: 'Paracetamol', categoria: 'Analgésicos', color: 'mint', icono: '◈', condicion: 'bajo_receta',
        medicamentos: [
            { sku: 'PARA-HEI-500', nombre: 'Paracetamol 500 mg Heisecke', laboratorio: 'Heisecke & Cía. S.A.C.I.', concentracion: '500 mg', unidad: 'comprimido', porCaja: 30, precio: 19000, condicion: 'venta_libre', idPrecio: 13816, registro: 'MS-6998-2' },
            { sku: 'ACETAMOL-1G', nombre: 'Acetamol 1 g', laboratorio: 'Scavone Hnos. S.A.', concentracion: '1 g', unidad: 'comprimido', porCaja: 10, precio: 8570, idPrecio: 127, registro: 'MS-8339-5' },
            { sku: 'EFERMOL-SOL', nombre: 'Efermol 200 mg/ml solución oral', laboratorio: 'Farmedis S.A.', concentracion: '200 mg/ml', unidad: 'frasco', envase: 'Frasco gotero 20 ml', precio: 22000, idPrecio: 6324, registro: 'MS-2844-3' },
            { sku: 'MAXIMOL-1G', nombre: 'Maximol 1 g inyectable', laboratorio: 'Dutriec S.A.', concentracion: '1 g', unidad: 'frasco ampolla', envase: 'Frasco ampolla 100 ml', precio: 92800, idPrecio: 11244, registro: 'MS-7889-2' },
        ],
    },
    {
        principio: 'Ibuprofeno', categoria: 'Antiinflamatorios', color: 'blue', icono: '◆', condicion: 'bajo_receta',
        medicamentos: [
            { sku: 'VANTRIL-400', nombre: 'Vantril 400 mg', laboratorio: 'Comfar S.A.E.C.A.', concentracion: '400 mg', unidad: 'comprimido', porCaja: 10, precio: 9750, condicion: 'venta_libre', idPrecio: 18227, registro: 'MS-4601-4' },
            { sku: 'ACTRON-600', nombre: 'Actron 600', laboratorio: 'Bayer S.A.', concentracion: '600 mg', unidad: 'cápsula', porCaja: 10, precio: 28890, idPrecio: 397, registro: 'MS-7458-4' },
            { sku: 'FABOGESIC-4', nombre: 'Fabogesic Niños 4 % suspensión', laboratorio: 'Savant Pharm Paraguay S.A.', concentracion: '4 %', unidad: 'frasco', envase: 'Frasco 100 ml', precio: 41806, idPrecio: 7133, registro: 'MS-8586-3' },
            { sku: 'BANES-GOTAS', nombre: 'Banes 40 mg/ml gotas', laboratorio: 'Indufar C.I.S.A.', concentracion: '40 mg/ml', unidad: 'frasco', envase: 'Frasco 30 ml', precio: 17000, idPrecio: 2183, registro: 'MS-4904-4' },
        ],
    },
    {
        principio: 'Diclofenac', categoria: 'Antiinflamatorios', color: 'blue', icono: '◆', condicion: 'bajo_receta',
        medicamentos: [
            { sku: 'DICLO-QUI-50', nombre: 'Diclofenac Sódico 50 mg Quimfa', laboratorio: 'Quimfa S.A.', concentracion: '50 mg (sódico)', unidad: 'comprimido', porCaja: 10, precio: 16500, idPrecio: 5459, registro: 'MS-4021-4' },
            { sku: 'DICLO-DUT-75', nombre: 'Diclofenac Sódico 75 mg/3 ml Dutriec', laboratorio: 'Dutriec S.A.', concentracion: '75 mg/3 ml (sódico)', unidad: 'ampolla', porCaja: 3, precio: 21429, idPrecio: 5461, registro: 'MS-4288-6' },
            { sku: 'VINIL-75', nombre: 'Vinil 75 mg', laboratorio: 'Indufar C.I.S.A.', concentracion: '75 mg (potásico)', unidad: 'comprimido', porCaja: 20, precio: 70000, idPrecio: 18504, registro: 'MS-7601-7' },
            // Es diclofenac dietilamina; la lista de precios no dice la concentración.
            { sku: 'ATOMO-GELDIC', nombre: 'Átomo Desinflamante Geldic gel', laboratorio: 'La Química Farmacéutica S.A.', concentracion: null, unidad: 'pomo', envase: 'Pomo 30 g', precio: 41350, condicion: 'venta_libre', idPrecio: 1911, registro: 'MS-4558-4' },
        ],
    },
    {
        principio: 'Dipirona', categoria: 'Analgésicos', color: 'mint', icono: '◈', condicion: 'bajo_receta',
        medicamentos: [
            { sku: 'DIPIDOL-500', nombre: 'Dipidol 500', laboratorio: 'Quimfa S.A.', concentracion: '500 mg', unidad: 'comprimido', porCaja: 100, porBlister: 10, precio: 72000, idPrecio: 5643, registro: 'MS-8052-2' },
            { sku: 'DIPIRONA-DUT', nombre: 'Dipirona 1 g Dutriec inyectable', laboratorio: 'Dutriec S.A.', concentracion: '1 g/2 ml', unidad: 'ampolla', porCaja: 5, precio: 47500, idPrecio: 5649, registro: 'MS-3959-6' },
            { sku: 'NOVALGINA-JBE', nombre: 'Novalgina jarabe', laboratorio: 'Sanofi-Aventis Paraguay S.A.', concentracion: '50 mg/ml', unidad: 'frasco', envase: 'Frasco 100 ml', precio: 48090, idPrecio: 12888, registro: 'MS-5690-7' },
            { sku: 'ALGYN-GOTAS', nombre: 'Algyn gotas', laboratorio: 'Laboratorios Almos S.A.', concentracion: '500 mg/ml', unidad: 'frasco', envase: 'Frasco gotero 10 ml', precio: 18813, idPrecio: 973, registro: 'MS-8650-7' },
        ],
    },
    {
        principio: 'Amoxicilina', categoria: 'Antibióticos', color: 'amber', icono: '●', condicion: 'receta_archivada',
        medicamentos: [
            { sku: 'ANAMOX-500', nombre: 'Anamox 500', laboratorio: 'Laboratorios Almos S.A.', concentracion: '500 mg', unidad: 'comprimido', porCaja: 12, precio: 44400, idPrecio: 1434, registro: 'MS-7617-7' },
            { sku: 'AMOXIPEN-875', nombre: 'Amoxipen 875', laboratorio: 'Quimfa S.A.', concentracion: '875 mg', unidad: 'comprimido', porCaja: 14, precio: 42000, idPrecio: 1324, registro: 'MS-7353-1' },
            { sku: 'AMOVAL-1G', nombre: 'Amoval 1 g', laboratorio: 'Disfar S.R.L.', concentracion: '1 g', unidad: 'comprimido', porCaja: 14, precio: 76000, idPrecio: 1211, registro: 'MS-3341-5' },
            { sku: 'PLAMODEX-500', nombre: 'Plamodex 500 suspensión', laboratorio: 'Vicente Scavone & Cía. S.A.E.', concentracion: '500 mg/5 ml', unidad: 'frasco', envase: 'Frasco 60 ml', precio: 32460, idPrecio: 14269, registro: 'MS-5816-7' },
        ],
    },
    {
        principio: 'Azitromicina', categoria: 'Antibióticos', color: 'amber', icono: '●', condicion: 'receta_archivada',
        medicamentos: [
            { sku: 'AZITRO-MIN-500', nombre: 'Azitromicina 500 mg Mintlab', laboratorio: 'Target S.A.', concentracion: '500 mg', unidad: 'comprimido', porCaja: 3, precio: 45150, idPrecio: 2113, registro: 'MS-4994-5' },
            { sku: 'AMIZIN-500', nombre: 'Amizin 500', laboratorio: 'Quimfa S.A.', concentracion: '500 mg', unidad: 'comprimido', porCaja: 6, precio: 73000, idPrecio: 1189, registro: 'MS-6012-5' },
            { sku: 'ETIMICIN-200', nombre: 'Etimicin 200 suspensión', laboratorio: 'Laboratorio de Productos Éticos C.E.I.S.A.', concentracion: '200 mg/5 ml', unidad: 'frasco', envase: 'Frasco 30 ml', precio: 82950, idPrecio: 6947, registro: 'MS-7725-7' },
            { sku: 'TREX-FORTE', nombre: 'Trex Forte suspensión', laboratorio: 'Disfar S.R.L.', concentracion: '400 mg/5 ml', unidad: 'frasco', envase: 'Frasco 30 ml', precio: 114500, idPrecio: 17641, registro: 'MS-3831-3' },
        ],
    },
    {
        principio: 'Omeprazol', categoria: 'Antiulcerosos', color: 'green', icono: '■', condicion: 'bajo_receta',
        medicamentos: [
            { sku: 'PRONEZOL-20', nombre: 'Pronezol', laboratorio: 'Comfar S.A.E.C.A.', concentracion: '20 mg', unidad: 'cápsula', porCaja: 10, precio: 29000, idPrecio: 14738, registro: 'MS-4600-4' },
            { sku: 'ULCOZOL-20', nombre: 'Ulcozol 20', laboratorio: 'Laboratorios Bagó del Paraguay S.A.', concentracion: '20 mg', unidad: 'comprimido', porCaja: 14, precio: 50000, idPrecio: 17883, registro: 'MS-3876-1' },
            { sku: 'CLANZOL-40', nombre: 'Clanzol 40', laboratorio: 'Vicente Scavone & Cía. S.A.E.', concentracion: '40 mg', unidad: 'cápsula', porCaja: 30, precio: 111325, idPrecio: 4088, registro: 'MS-5549-3' },
            { sku: 'OMEPRASEC-40', nombre: 'Omeprasec 40 inyectable', laboratorio: 'Quimfa S.A.', concentracion: '40 mg', unidad: 'frasco ampolla', envase: 'Frasco ampolla con solvente 10 ml', precio: 142000, idPrecio: 13272, registro: 'MS-8612-4' },
        ],
    },
    {
        principio: 'Losartán', categoria: 'Antihipertensivos', color: 'blue', icono: '▼', condicion: 'bajo_receta',
        medicamentos: [
            { sku: 'LATRAL-50', nombre: 'Latral 50', laboratorio: 'Dutriec S.A.', concentracion: '50 mg', unidad: 'comprimido', porCaja: 10, precio: 28000, idPrecio: 10327, registro: 'MS-4679-5' },
            { sku: 'RHYTMUS-50', nombre: 'Rhytmus 50', laboratorio: 'Index S.A.C.I.', concentracion: '50 mg', unidad: 'comprimido', porCaja: 30, precio: 50000, idPrecio: 15277, registro: 'MS-4545-3' },
            { sku: 'LOSACOR-100', nombre: 'Losacor 100', laboratorio: 'Laboratorios Almos S.A.', concentracion: '100 mg', unidad: 'comprimido', porCaja: 30, precio: 115000, idPrecio: 10956, registro: 'MS-7469-3' },
            { sku: 'PRISONIL-100', nombre: 'Lepetit Prisonil 100 mg', laboratorio: 'Lepetit Paraguay S.A.', concentracion: '100 mg', unidad: 'comprimido', porCaja: 60, precio: 182000, idPrecio: 10440, registro: 'MS-8717-2' },
        ],
    },
    {
        principio: 'Metformina', categoria: 'Antidiabéticos', color: 'cyan', icono: '◎', condicion: 'bajo_receta',
        medicamentos: [
            { sku: 'METIOGEN-500', nombre: 'Metiogen 500', laboratorio: 'Quimfa S.A.', concentracion: '500 mg', unidad: 'cápsula', porCaja: 30, precio: 32700, idPrecio: 11653, registro: '8259-5-MS' },
            { sku: 'HIPOGLUCIN-500', nombre: 'Hipoglucin 500 LP', laboratorio: 'Mather Company S.R.L.', concentracion: '500 mg', unidad: 'comprimido', porCaja: 30, precio: 115000, idPrecio: 9120, registro: 'MS-4790-3' },
            // Estos dos no están en el listado de donde sale la condición de venta: llevan la de todas las demás metforminas.
            { sku: 'NOGLUCET-850', nombre: 'Noglucet 850', laboratorio: 'Laboratorio de Productos Éticos C.E.I.S.A.', concentracion: '850 mg', unidad: 'comprimido', porCaja: 30, precio: 45000, idPrecio: 12805, registro: 'MS-4284-1' },
            { sku: 'DIAFORMINA-1000', nombre: 'Diaformina LP 1000', laboratorio: 'Megalabs Paraguay S.A.', concentracion: '1000 mg', unidad: 'comprimido', porCaja: 30, precio: 70200, idPrecio: 5344, registro: 'MS-6495-2' },
        ],
    },
    {
        principio: 'Cetirizina', categoria: 'Antialérgicos', color: 'pink', icono: '◇', condicion: 'bajo_receta',
        medicamentos: [
            { sku: 'CETRIZET-10', nombre: 'Cetrizet', laboratorio: 'Laboratorio de Productos Éticos C.E.I.S.A.', concentracion: '10 mg', unidad: 'cápsula', porCaja: 10, precio: 41050, idPrecio: 3792, registro: 'MS-8425-2' },
            { sku: 'CETIRI-VIV-10', nombre: 'Cetirizina 10 mg Vivele', laboratorio: 'DIMA S.A.', concentracion: '10 mg', unidad: 'comprimido', porCaja: 12, precio: 42000, idPrecio: 3786, registro: 'MS-8585-3' },
            { sku: 'ALERGINA-10', nombre: 'Alergina', laboratorio: 'Indufar C.I.S.A.', concentracion: '10 mg', unidad: 'comprimido', porCaja: 30, precio: 85800, idPrecio: 797, registro: 'MS-5224-7' },
            { sku: 'CERIZINA-SOL', nombre: 'Cerizina solución oral', laboratorio: 'Vicente Scavone & Cía. S.A.E.', concentracion: '5 mg/5 ml', unidad: 'frasco', envase: 'Frasco 100 ml', precio: 49500, idPrecio: 3747, registro: 'MS-4330-3' },
        ],
    },
]

const PSICOTROPICO = { categoria: 'Psicotrópicos', color: 'violet', icono: '◉', condicion: 'controlado_psicotropico' } as const

export const CONTROLADOS: readonly GrupoCatalogo[] = [
    {
        principio: 'Clonazepam', ...PSICOTROPICO, lista: 'Lista IV',
        medicamentos: [{ sku: 'CLONA-HEI-GOTAS', nombre: 'Clonazepam 2,5 mg/ml Heisecke gotas', laboratorio: 'Heisecke & Cía. S.A.C.I.', concentracion: '2,5 mg/ml', unidad: 'frasco', envase: 'Frasco gotero 15 ml', precio: 50000, idPrecio: 4261, registro: 'MS-6655-3' }],
    },
    {
        principio: 'Alprazolam', ...PSICOTROPICO, lista: 'Lista IV',
        medicamentos: [{ sku: 'ALPLAX-0.5', nombre: 'Alplax 0,5 mg', laboratorio: 'Gador Paraguay S.A.', concentracion: '0,5 mg', unidad: 'comprimido', porCaja: 30, precio: 25500, idPrecio: 1040, registro: 'MS-5092-6' }],
    },
    {
        principio: 'Diazepam', ...PSICOTROPICO, lista: 'Lista IV',
        medicamentos: [{ sku: 'ANEUROL-10', nombre: 'Aneurol 10', laboratorio: 'Dallas S.A.', concentracion: '10 mg', unidad: 'comprimido', porCaja: 20, precio: 32000, idPrecio: 1500, registro: 'MS-8272-5' }],
    },
    {
        principio: 'Metilfenidato', ...PSICOTROPICO, lista: 'Lista II',
        medicamentos: [{ sku: 'CONSIV-18', nombre: 'Consiv 18', laboratorio: 'Farmacéutica Paraguaya S.A.', concentracion: '18 mg', unidad: 'comprimido', porCaja: 30, precio: 283120, idPrecio: 4617, registro: 'MS-7306-2' }],
    },
    {
        principio: 'Morfina', categoria: 'Estupefacientes', color: 'violet', icono: '◉', condicion: 'controlado_estupefaciente', lista: 'Lista I',
        medicamentos: [{ sku: 'MORFINA-DAL-10', nombre: 'Morfina 10 mg Dallas', laboratorio: 'Dallas S.A.', concentracion: '10 mg', unidad: 'comprimido', porCaja: 10, precio: 86000, idPrecio: 12102, registro: 'MS-7955-2' }],
    },
]

const MULTIPLO = 50

function presentacionesDe(m: Medicamento): ArticuloEntrada['presentaciones'] {
    const codigoUnidad = `${m.sku}-UN`
    if (m.porCaja === undefined) return [{ nombre: m.envase, factor: 1, precio: m.precio, codigoItem: codigoUnidad, esBase: true }]
    const caja = m.porCaja
    const parte = (unidades: number) => Math.floor((m.precio * unidades) / caja / MULTIPLO) * MULTIPLO
    return [
        { nombre: `Caja x ${caja}`, factor: caja, precio: m.precio, codigoItem: `${m.sku}-CJ${caja}` },
        ...(m.porBlister ? [{ nombre: `Blíster x ${m.porBlister}`, factor: m.porBlister, precio: parte(m.porBlister), codigoItem: `${m.sku}-BL${m.porBlister}` }] : []),
        { nombre: `${m.unidad.slice(0, 1).toUpperCase()}${m.unidad.slice(1)}`, factor: 1, precio: parte(1), codigoItem: codigoUnidad, esBase: true },
    ]
}

/** El catálogo como lo recibe el alta de artículos (POST /api/articulos). */
export function articulosDelCatalogo(): ArticuloEntrada[] {
    return [...COMUNES, ...CONTROLADOS].flatMap((g) => g.medicamentos.map((m): ArticuloEntrada => ({
        sku: m.sku,
        nombreComercial: m.nombre,
        categoria: g.categoria,
        laboratorio: m.laboratorio,
        unidadBase: m.unidad,
        controlaLote: true,
        condicionVenta: m.condicion ?? g.condicion,
        listaControl: g.lista,
        ivaTipo: 1,
        ivaTasa: 5,
        color: g.color,
        icono: g.icono,
        principios: [{ nombre: g.principio, concentracion: m.concentracion }],
        presentaciones: presentacionesDe(m),
    })))
}

/** Da de alta los que faltan, sin stock. Lo que ya está cargado (mismo SKU) no se toca: puede tener los precios de la farmacia. */
export async function cargarCatalogoParaguay(actor: ActorPos): Promise<{ creados: string[]; existentes: string[] }> {
    const articulos = articulosDelCatalogo()
    const filas = await consultar<{ sku: string }>('SELECT sku FROM pos.articulos WHERE sku = ANY($1)', [articulos.map((a) => a.sku)])
    const cargados = new Set(filas.map((f) => f.sku))
    const faltan = articulos.filter((a) => !cargados.has(a.sku))
    for (const a of faltan) await crearArticulo(a, actor)
    return { creados: faltan.map((a) => a.sku), existentes: articulos.filter((a) => cargados.has(a.sku)).map((a) => a.sku) }
}
