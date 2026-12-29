'use client'

import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertCircle,
  ArrowRight,
  BookLock,
  Check,
  Clock,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
  Thermometer,
  Type,
  User,
} from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import { ESCALAS, type Escala } from '@/lib/apariencia'
import { useApariencia } from './pos-apariencia-provider'
import styles from './pos-login.module.css'

interface EstadoSesion {
  autenticado: boolean
  usuario: { usuario: string; debeCambiarClave: boolean } | null
}

const MENSAJES_MOTIVO: Record<string, string> = {
  expirada: 'Tu sesión terminó. Volvé a ingresar.',
}

/** Largo mínimo de la clave (lib/auth/claves.ts). */
const CLAVE_MINIMA = 10

const URL_DESARROLLADOR = 'https://sistemasparaguay.com.py'

function mensajeDeError(e: unknown): string {
  if (e instanceof ErrorApiPos) {
    if (e.codigo === 'CREDENCIALES_INVALIDAS') return 'Usuario o clave incorrectos.'
    return e.message
  }
  return 'No se pudo conectar con el servidor.'
}

/** Nivel de 0 a 4 para la barra de la clave nueva (orientativo, no es la validación). */
function nivelDeClave(clave: string, usuario: string): { nivel: number; texto: string; color: string } {
  if (clave.length === 0) return { nivel: 0, texto: 'Escribí una clave nueva.', color: 'var(--texto-tenue)' }
  let puntos = 0
  if (clave.length >= CLAVE_MINIMA) puntos++
  if (clave.length >= 14) puntos++
  if (/[a-z]/.test(clave) && /[A-Z]/.test(clave)) puntos++
  if (/\d/.test(clave)) puntos++
  if (/[^\w\s]/.test(clave)) puntos++
  if (usuario && clave.toLowerCase().includes(usuario.toLowerCase())) puntos = Math.min(puntos, 1)
  const nivel = Math.min(4, puntos)
  const textos = ['Muy débil', 'Débil', 'Aceptable', 'Buena', 'Muy buena']
  const colores = ['var(--peligro)', 'var(--peligro)', 'var(--aviso)', 'var(--exito)', 'var(--exito)']
  return { nivel, texto: textos[nivel], color: colores[nivel] }
}

function PanelMarca({ negocio }: { negocio: string | null }) {
  return (
    <aside className={styles.marca}>
      <div className={styles.trama} aria-hidden="true" />
      <div className={styles.identidad}>
        <div className={styles.sello}>
          <ShieldCheck size={24} aria-hidden="true" />
        </div>
        <div>
          <b>{negocio || 'Farmacia POS'}</b>
          <small>PUNTO DE VENTA · FARMACIA</small>
        </div>
      </div>

      <div>
        <h2 className={styles.lema}>El mostrador, ordenado de punta a punta.</h2>
        <p className={styles.bajada}>
          Venta con lotes y vencimientos, factura electrónica y libro de controlados, en una sola pantalla.
        </p>
        <ul className={styles.puntos}>
          <li>
            <span className={styles.puntoIcono} aria-hidden="true"><Thermometer size={16} /></span>
            <div>
              <b>Lotes y vencimientos</b>
              <span>El sistema elige el lote que vence primero (FEFO).</span>
            </div>
          </li>
          <li>
            <span className={styles.puntoIcono} aria-hidden="true"><ShieldCheck size={16} /></span>
            <div>
              <b>Factura electrónica SIFEN</b>
              <span>El comprobante sale con la venta, sin pasos extra.</span>
            </div>
          </li>
          <li>
            <span className={styles.puntoIcono} aria-hidden="true"><BookLock size={16} /></span>
            <div>
              <b>Controlados al día</b>
              <span>Recetas, autorizaciones y libro siempre listos.</span>
            </div>
          </li>
        </ul>
      </div>

      <div className={styles.piePanel}>
        <span>Farmacia POS</span>
        <span><Lock size={12} aria-hidden="true" /> Cada venta queda a nombre de quien ingresa</span>
      </div>
    </aside>
  )
}

/** Controles rápidos de apariencia: valen también antes de entrar y quedan guardados en esta terminal. */
function ControlesApariencia() {
  const { apariencia, oscuro, cambiar } = useApariencia()
  const siguienteEscala = (): Escala => {
    const i = ESCALAS.indexOf(apariencia.escala)
    return ESCALAS[(i + 1) % ESCALAS.length] ?? '100'
  }
  return (
    <div className={styles.controles}>
      <button
        type="button"
        className={styles.controlBoton}
        onClick={() => cambiar({ modo: oscuro ? 'claro' : 'oscuro' })}
        aria-pressed={oscuro}
      >
        {oscuro ? <Sun size={13} aria-hidden="true" /> : <Moon size={13} aria-hidden="true" />}
        {oscuro ? 'Modo claro' : 'Modo oscuro'}
      </button>
      <button
        type="button"
        className={styles.controlBoton}
        onClick={() => cambiar({ escala: siguienteEscala() })}
        title="Agranda o achica todo el sistema"
      >
        <Type size={13} aria-hidden="true" />
        Tamaño {apariencia.escala}%
      </button>
    </div>
  )
}

export default function PosLoginForm({
  volver,
  motivo,
  cambiarClave,
  usuario,
  negocio = null,
}: {
  volver: string
  motivo: string | null
  cambiarClave: boolean
  usuario: string | null
  negocio?: string | null
}) {
  const router = useRouter()
  const [paso, setPaso] = useState<'entrar' | 'cambiar'>(cambiarClave ? 'cambiar' : 'entrar')
  const [nombre, setNombre] = useState(usuario ?? '')
  const [clave, setClave] = useState('')
  const [claveNueva, setClaveNueva] = useState('')
  const [confirmacion, setConfirmacion] = useState('')
  const [verClave, setVerClave] = useState(false)
  const [mayusculas, setMayusculas] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [verAyuda, setVerAyuda] = useState(false)

  // El usuario de esta terminal se recuerda para no tipearlo en cada turno.
  useEffect(() => {
    if (usuario) return
    try {
      const guardado = localStorage.getItem('farmacia.ultimoUsuario')
      if (guardado) setNombre(guardado)
    } catch {
      // Sin localStorage se escribe el usuario a mano.
    }
  }, [usuario])

  const fuerza = useMemo(() => nivelDeClave(claveNueva, nombre), [claveNueva, nombre])
  const requisitos = useMemo(
    () => [
      { ok: claveNueva.length >= CLAVE_MINIMA, texto: `Al menos ${CLAVE_MINIMA} caracteres` },
      { ok: claveNueva.length > 0 && claveNueva.toLowerCase() !== nombre.toLowerCase(), texto: 'Distinta del nombre de usuario' },
      { ok: confirmacion.length > 0 && claveNueva === confirmacion, texto: 'Las dos escrituras coinciden' },
    ],
    [claveNueva, confirmacion, nombre]
  )

  function revisarMayusculas(e: KeyboardEvent<HTMLInputElement>) {
    setMayusculas(e.getModifierState('CapsLock'))
  }

  async function entrar(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setEnviando(true)
    try {
      const estado = await llamarApi<EstadoSesion>('POST', '/api/auth/login', { usuario: nombre, clave })
      try {
        localStorage.setItem('farmacia.ultimoUsuario', nombre)
      } catch {
        // No poder recordar el usuario no impide entrar.
      }
      if (estado.usuario?.debeCambiarClave) {
        setPaso('cambiar')
        setVerClave(false)
      } else {
        router.replace(volver)
        router.refresh()
      }
    } catch (err) {
      setError(mensajeDeError(err))
    } finally {
      setEnviando(false)
    }
  }

  async function cambiar(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (claveNueva !== confirmacion) {
      setError('La confirmación no coincide con la clave nueva.')
      return
    }
    setEnviando(true)
    try {
      await llamarApi<EstadoSesion>('POST', '/api/auth/cambiar-clave', { claveActual: clave, claveNueva })
      router.replace(volver)
      router.refresh()
    } catch (err) {
      setError(mensajeDeError(err))
    } finally {
      setEnviando(false)
    }
  }

  const avisoMotivo = motivo && MENSAJES_MOTIVO[motivo]

  return (
    <main className={styles.pagina}>
      <PanelMarca negocio={negocio} />

      <section className={styles.panel} aria-labelledby="titulo-login">
        <div className={styles.marcaChica}>
          <div className={styles.selloChico}><ShieldCheck size={19} aria-hidden="true" /></div>
          <div>
            <b>{negocio || 'Farmacia POS'}</b>
            <small>PUNTO DE VENTA</small>
          </div>
        </div>

        <div className={styles.tarjeta}>
          {paso === 'entrar' ? (
            <>
              <div className={styles.encabezado}>
                <h1 id="titulo-login">Ingresar</h1>
                <p>Entrá con tu usuario del sistema para abrir el mostrador.</p>
              </div>

              {avisoMotivo && (
                <p className={styles.aviso} role="status">
                  <Clock size={15} aria-hidden="true" />
                  {avisoMotivo}
                </p>
              )}

              {error && (
                <p className={styles.alerta} role="alert">
                  <AlertCircle size={15} aria-hidden="true" />
                  {error}
                </p>
              )}

              <form className={styles.formulario} onSubmit={entrar} noValidate>
                <div className={styles.campo}>
                  <label htmlFor="campo-usuario">Usuario</label>
                  <div className={styles.caja}>
                    <User size={16} aria-hidden="true" />
                    <input
                      id="campo-usuario"
                      name="usuario"
                      autoComplete="username"
                      autoFocus
                      required
                      placeholder="tu.usuario"
                      value={nombre}
                      onChange={(e) => setNombre(e.target.value)}
                    />
                  </div>
                </div>

                <div className={styles.campo}>
                  <label htmlFor="campo-clave">Clave</label>
                  <div className={`${styles.caja} ${error ? styles.conError : ''}`}>
                    <Lock size={16} aria-hidden="true" />
                    <input
                      id="campo-clave"
                      name="clave"
                      type={verClave ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={clave}
                      onChange={(e) => setClave(e.target.value)}
                      onKeyUp={revisarMayusculas}
                      onKeyDown={revisarMayusculas}
                    />
                    <button
                      type="button"
                      className={styles.verClave}
                      onClick={() => setVerClave((v) => !v)}
                      aria-label={verClave ? 'Ocultar la contraseña' : 'Mostrar la contraseña'}
                      title={verClave ? 'Ocultar la contraseña' : 'Mostrar la contraseña'}
                    >
                      {verClave ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  {mayusculas && (
                    <p className={styles.pista} role="status">
                      <AlertCircle size={13} aria-hidden="true" /> Bloq Mayús está activado.
                    </p>
                  )}
                </div>

                <button className={styles.boton} type="submit" disabled={enviando}>
                  {enviando ? <span className={styles.giro} aria-hidden="true" /> : <ArrowRight size={17} aria-hidden="true" />}
                  {enviando ? 'Ingresando…' : 'Ingresar'}
                </button>
              </form>

              <button type="button" className={styles.ayudaClave} onClick={() => setVerAyuda((v) => !v)} aria-expanded={verAyuda}>
                ¿Olvidaste tu clave?
              </button>
              {verAyuda && (
                <p className={styles.ayudaTexto}>
                  Pedile al administrador del sistema que te genere una clave temporal desde <b>Usuarios</b>. Al ingresar con
                  ella, el sistema te va a pedir una clave nueva.
                </p>
              )}
            </>
          ) : (
            <>
              <div className={styles.encabezado}>
                <h1 id="titulo-login">Cambiar la clave</h1>
                <p>{nombre ? `Hola, ${nombre}. ` : ''}Antes de entrar elegí una clave nueva, solo tuya.</p>
              </div>

              <p className={styles.explicacion}>
                <Info size={14} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 6 }} />
                Tu clave actual es temporal: la generó el administrador y sirve una sola vez.
              </p>

              {error && (
                <p className={styles.alerta} role="alert">
                  <AlertCircle size={15} aria-hidden="true" />
                  {error}
                </p>
              )}

              <form className={styles.formulario} onSubmit={cambiar} noValidate>
                <div className={styles.campo}>
                  <label htmlFor="campo-clave-actual">Clave actual (temporal)</label>
                  <div className={styles.caja}>
                    <KeyRound size={16} aria-hidden="true" />
                    <input
                      id="campo-clave-actual"
                      name="claveActual"
                      type="password"
                      autoComplete="current-password"
                      required
                      value={clave}
                      onChange={(e) => setClave(e.target.value)}
                    />
                  </div>
                </div>

                <div className={styles.campo}>
                  <label htmlFor="campo-clave-nueva">Clave nueva</label>
                  <div className={styles.caja}>
                    <Lock size={16} aria-hidden="true" />
                    <input
                      id="campo-clave-nueva"
                      name="claveNueva"
                      type={verClave ? 'text' : 'password'}
                      autoComplete="new-password"
                      minLength={CLAVE_MINIMA}
                      maxLength={128}
                      required
                      value={claveNueva}
                      onChange={(e) => setClaveNueva(e.target.value)}
                      onKeyUp={revisarMayusculas}
                    />
                    <button
                      type="button"
                      className={styles.verClave}
                      onClick={() => setVerClave((v) => !v)}
                      aria-label={verClave ? 'Ocultar la contraseña' : 'Mostrar la contraseña'}
                    >
                      {verClave ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  <div className={styles.fuerza} aria-hidden="true">
                    {[0, 1, 2, 3].map((i) => (
                      <i key={i} data-activo={i < fuerza.nivel} style={{ ['--nivel' as string]: fuerza.color }} />
                    ))}
                  </div>
                  <p className={styles.fuerzaTexto}>Seguridad de la clave: {fuerza.texto}</p>
                </div>

                <div className={styles.campo}>
                  <label htmlFor="campo-confirmacion">Repetir la clave nueva</label>
                  <div className={`${styles.caja} ${confirmacion.length > 0 && confirmacion !== claveNueva ? styles.conError : ''}`}>
                    <Lock size={16} aria-hidden="true" />
                    <input
                      id="campo-confirmacion"
                      name="confirmacion"
                      type={verClave ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      value={confirmacion}
                      onChange={(e) => setConfirmacion(e.target.value)}
                    />
                  </div>
                </div>

                <ul className={styles.requisitos}>
                  {requisitos.map((r) => (
                    <li key={r.texto} className={r.ok ? styles.cumplido : ''}>
                      {r.ok ? <Check size={13} aria-hidden="true" /> : <span aria-hidden="true">•</span>}
                      {r.texto}
                    </li>
                  ))}
                </ul>

                {mayusculas && (
                  <p className={styles.pista} role="status">
                    <AlertCircle size={13} aria-hidden="true" /> Bloq Mayús está activado.
                  </p>
                )}

                <button className={styles.boton} type="submit" disabled={enviando}>
                  {enviando ? <span className={styles.giro} aria-hidden="true" /> : <Check size={17} aria-hidden="true" />}
                  {enviando ? 'Guardando…' : 'Guardar y continuar'}
                </button>
              </form>
            </>
          )}
        </div>

        <div className={styles.pie}>
          <span>Farmacia POS · punto de venta</span>
          <ControlesApariencia />
          <p className={styles.credito}>
            Desarrollado por{' '}
            <a href={URL_DESARROLLADOR} target="_blank" rel="noopener noreferrer">Sistemas Paraguay</a>
          </p>
        </div>
      </section>
    </main>
  )
}
