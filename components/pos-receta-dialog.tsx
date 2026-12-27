'use client'

import { useState, type FormEvent } from 'react'
import { FileText, X } from 'lucide-react'
import { REGLAS_RECETA, validarReceta } from '@/lib/farmacia/recetas'
import type { DocumentoTipoPaciente, RecetaEntrada, TipoReceta } from '@/lib/farmacia/recetas'
import type { ArticuloCatalogo, CondicionVenta } from '@/lib/pos-types'
import type { RecetaPedido } from '@/lib/ventas/esquemas'
import styles from './pos-workspace.module.css'

// De la condición menos a la más exigente: la receta tiene que servir para la más exigente del carrito.
const ORDEN: CondicionVenta[] = ['venta_libre', 'bajo_receta', 'receta_archivada', 'controlado_psicotropico', 'controlado_estupefaciente']
const TIPOS: { valor: TipoReceta; texto: string }[] = [
  { valor: 'simple', texto: 'Simple' }, { valor: 'archivada', texto: 'Archivada (retenida)' }, { valor: 'oficial', texto: 'Oficial (formulario especial)' },
]
const DOCUMENTOS: { valor: DocumentoTipoPaciente; texto: string }[] = [
  { valor: 1, texto: 'Cédula de identidad' }, { valor: 2, texto: 'Pasaporte' }, { valor: 3, texto: 'Cédula extranjera' }, { valor: 4, texto: 'Carnet de residencia' }, { valor: 9, texto: 'Otro' },
]

/**
 * Datos de la receta (SPEC 6.3) para los artículos del carrito que la piden. Una receta cubre todas esas líneas.
 * Los datos del paciente quedan solo en memoria hasta cobrar (no se guardan en el navegador).
 */
export default function PosRecetaDialog({ articulos, hoy, validezDias, inicial, onGuardar, onCancelar }: {
  articulos: ArticuloCatalogo[]
  hoy: string
  validezDias: number
  inicial: RecetaPedido | null
  onGuardar: (r: RecetaPedido) => void
  onCancelar: () => void
}) {
  const condicion = articulos.map((a) => a.condicionVenta).sort((a, b) => ORDEN.indexOf(b) - ORDEN.indexOf(a))[0] ?? 'bajo_receta'
  const regla = REGLAS_RECETA[condicion]
  const [tipo, setTipo] = useState<TipoReceta>(inicial?.tipo ?? regla.tipos[0] ?? 'simple')
  const [numero, setNumero] = useState(inicial?.numero ?? '')
  const [fecha, setFecha] = useState(inicial?.fechaEmision ?? hoy)
  const [prescriptor, setPrescriptor] = useState(inicial?.prescriptor.nombre ?? '')
  const [registro, setRegistro] = useState(inicial?.prescriptor.registro ?? '')
  const [paciente, setPaciente] = useState(inicial?.paciente?.nombre ?? '')
  const [docTipo, setDocTipo] = useState<DocumentoTipoPaciente>(inicial?.paciente?.documentoTipo ?? 1)
  const [documento, setDocumento] = useState(inicial?.paciente?.documento ?? '')
  const [domicilio, setDomicilio] = useState(inicial?.paciente?.domicilio ?? '')
  const [retenida, setRetenida] = useState(inicial?.retenida ?? regla.retenida)
  const [errores, setErrores] = useState<string[]>([])

  function armar(): RecetaPedido {
    const conPaciente = paciente.trim() !== '' && documento.trim() !== ''
    return {
      ref: 'r1', tipo, numero: numero.trim(), fechaEmision: fecha,
      prescriptor: { nombre: prescriptor.trim(), ...(registro.trim() ? { registro: registro.trim() } : {}) },
      ...(conPaciente ? { paciente: { nombre: paciente.trim(), documentoTipo: docTipo, documento: documento.trim(), ...(domicilio.trim() ? { domicilio: domicilio.trim() } : {}) } } : {}),
      retenida,
    }
  }

  function guardar(e: FormEvent) {
    e.preventDefault()
    const r = armar()
    const entrada: RecetaEntrada = { ...r, prescriptor: { nombre: r.prescriptor.nombre, registro: r.prescriptor.registro ?? null }, paciente: r.paciente ?? null }
    const problemas = articulos.flatMap((a) => validarReceta(a.condicionVenta, entrada, hoy, validezDias).map((x) => `${a.nombreComercial}: ${x.mensaje}`))
    setErrores([...new Set(problemas)])
    if (problemas.length === 0) onGuardar(r)
  }

  return <div className={styles.modalBackdrop} role="presentation">
    <form className={styles.productModal} role="dialog" aria-modal="true" aria-labelledby="receta-titulo" onSubmit={guardar}>
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>VENTA BAJO RECETA</span><h2 id="receta-titulo">Datos de la receta</h2></div><button type="button" onClick={onCancelar} aria-label="Cerrar"><X size={19}/></button></div>
      <p className={styles.paymentNote}>Para: {articulos.map((a) => a.nombreComercial).join(', ')}</p>
      <div className={styles.formGrid}>
        <label className={styles.cardSelectLabel}><span>Tipo</span><select value={tipo} onChange={(e) => setTipo(e.target.value as TipoReceta)}>{TIPOS.filter((t) => regla.tipos.includes(t.valor)).map((t) => <option key={t.valor} value={t.valor}>{t.texto}</option>)}</select></label>
        <label className={styles.cardSelectLabel}><span>Número</span><input value={numero} onChange={(e) => setNumero(e.target.value)} maxLength={40} required/></label>
        <label className={styles.cardSelectLabel}><span>Fecha de emisión</span><input type="date" value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value)} required/></label>
        <label className={styles.cardSelectLabel}><span>Prescriptor</span><input value={prescriptor} onChange={(e) => setPrescriptor(e.target.value)} maxLength={120} required/></label>
        <label className={styles.cardSelectLabel}><span>Registro (matrícula){regla.registroPrescriptor ? ' *' : ''}</span><input value={registro} onChange={(e) => setRegistro(e.target.value)} maxLength={40} required={regla.registroPrescriptor}/></label>
        {(regla.documentoPaciente || paciente || documento) && <>
          <label className={styles.cardSelectLabel}><span>Paciente{regla.documentoPaciente ? ' *' : ''}</span><input value={paciente} onChange={(e) => setPaciente(e.target.value)} maxLength={120} required={regla.documentoPaciente}/></label>
          <label className={styles.cardSelectLabel}><span>Documento</span><select value={docTipo} onChange={(e) => setDocTipo(Number(e.target.value) as DocumentoTipoPaciente)}>{DOCUMENTOS.map((d) => <option key={d.valor} value={d.valor}>{d.texto}</option>)}</select></label>
          <label className={styles.cardSelectLabel}><span>Número de documento{regla.documentoPaciente ? ' *' : ''}</span><input value={documento} onChange={(e) => setDocumento(e.target.value)} maxLength={20} required={regla.documentoPaciente}/></label>
          <label className={styles.cardSelectLabel}><span>Domicilio</span><input value={domicilio} onChange={(e) => setDomicilio(e.target.value)} maxLength={200}/></label>
        </>}
        <label className={styles.switchLabel}><input type="checkbox" checked={retenida} onChange={(e) => setRetenida(e.target.checked)}/> La receta queda retenida en la farmacia{regla.retenida ? ' (obligatorio)' : ''}</label>
      </div>
      {errores.length > 0 && <div role="alert">{errores.map((x) => <p key={x} className={styles.logoError}>{x}</p>)}</div>}
      <div className={styles.modalActions}><button type="button" className={styles.secondaryButton} onClick={onCancelar}>Cancelar</button><button type="submit" className={styles.primarySmall}><FileText size={15}/> Guardar receta</button></div>
    </form>
  </div>
}
