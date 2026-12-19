'use client'

import { useState } from 'react'
import { Check, ImagePlus, Palette, RotateCcw, Trash2 } from 'lucide-react'
import type { ChangeEvent } from 'react'
import styles from './pos-workspace.module.css'

type ThemeName = 'forest' | 'ocean' | 'clay' | 'slate'

type Props = {
  theme: ThemeName
  onThemeChange: (theme: ThemeName) => void
  businessName: string
  onBusinessNameChange: (name: string) => void
  ruc: string
  onRucChange: (ruc: string) => void
  logo: string | null
  onLogoChange: (logo: string | null) => void
  showLogo: boolean
  onShowLogoChange: (show: boolean) => void
}

const themes: { id: ThemeName; name: string; note: string; colors: [string, string, string] }[] = [
  { id: 'forest', name: 'Bosque', note: 'Verde sereno', colors: ['#087e69', '#e5f4ef', '#f4f6f5'] },
  { id: 'ocean', name: 'Océano', note: 'Azul confiable', colors: ['#3467a5', '#e9f1fb', '#f3f6fa'] },
  { id: 'clay', name: 'Arcilla', note: 'Cálido y cercano', colors: ['#a65c43', '#f8eee9', '#f7f4f1'] },
  { id: 'slate', name: 'Pizarra', note: 'Neutro y enfocado', colors: ['#566779', '#edf1f5', '#f4f6f8'] },
]

export function PosPersonalization({ theme, onThemeChange, businessName, onBusinessNameChange, ruc, onRucChange, logo, onLogoChange, showLogo, onShowLogoChange }: Props) {
  const [logoError, setLogoError] = useState('')

  const handleLogo = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setLogoError('Usa una imagen PNG, JPG o WebP.')
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      setLogoError('El logo debe pesar menos de 2 MB.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onLogoChange(reader.result)
        onShowLogoChange(true)
        setLogoError('')
      }
    }
    reader.onerror = () => setLogoError('No se pudo leer la imagen. Inténtalo de nuevo.')
    reader.readAsDataURL(file)
  }

  return <section className={styles.contentView} aria-labelledby="personalization-title">
    <div className={styles.sectionTitle}>
      <div><span className={styles.eyebrow}>TU ESPACIO DE TRABAJO</span><h1 id="personalization-title">Personalización</h1><p>Adapta los colores y la identidad del negocio a tu forma de trabajar.</p></div>
      <Palette size={22} aria-hidden="true" />
    </div>
    <section className={styles.personalizeSection} aria-labelledby="theme-heading">
      <div className={styles.personalizeHeading}><div><h2 id="theme-heading">Tema de color</h2><p>Elige una paleta cómoda para tu equipo. Puedes cambiarla cuando quieras.</p></div><button type="button" className={styles.themeReset} onClick={() => onThemeChange('forest')}><RotateCcw size={14}/> Restablecer</button></div>
      <div className={styles.themeGrid} role="group" aria-label="Seleccionar tema de color">
        {themes.map(item => <button key={item.id} type="button" className={`${styles.themeOption} ${theme === item.id ? styles.themeSelected : ''}`} data-theme-option={item.id} onClick={() => onThemeChange(item.id)} aria-pressed={theme === item.id}>
          <span className={styles.themeSwatches} aria-hidden="true">{item.colors.map(color => <i key={color} style={{ backgroundColor: color }}/>)}</span>
          <span className={styles.themeOptionText}><b>{item.name}</b><small>{item.note}</small></span>
          {theme === item.id && <Check size={17} className={styles.themeCheck} aria-label="Tema seleccionado"/>}
        </button>)}
      </div>
      <p className={styles.personalizeHint}>Los tonos suaves ayudan a mantener la lectura clara durante la jornada. La percepción del color cambia entre personas; elige el que te resulte más cómodo.</p>
    </section>
    <section className={styles.personalizeSection} aria-labelledby="brand-heading">
      <div className={styles.personalizeHeading}><div><h2 id="brand-heading">Identidad del negocio</h2><p>El nombre y el logo aparecen en el sistema y en la vista del comprobante.</p></div></div>
      <div className={styles.brandSettingsGrid}>
        <label className={styles.brandField}>Nombre comercial<input value={businessName} maxLength={60} onChange={event => onBusinessNameChange(event.target.value)} placeholder="Ej. Comercial San Miguel"/></label>
        <label className={styles.brandField}>RUC<input value={ruc} maxLength={20} onChange={event => onRucChange(event.target.value)} placeholder="Ej. 80012345-6"/></label>
      </div>
      <div className={styles.logoSettings}>
        <div className={styles.logoPreview} aria-label={logo ? 'Vista previa del logo' : 'Vista previa del icono del negocio'}>{logo ? <img src={logo} alt="Logo del negocio"/> : <ImagePlus size={22}/>}</div>
        <div className={styles.logoActions}><b>Logo de la empresa</b><small>PNG, JPG o WebP · máximo 2 MB</small><div className={styles.logoButtons}><label className={styles.logoUpload}><ImagePlus size={15}/>{logo ? 'Cambiar logo' : 'Subir logo'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleLogo}/></label>{logo && <button type="button" className={styles.logoRemove} onClick={() => { onLogoChange(null); setLogoError('') }}><Trash2 size={14}/> Quitar</button>}</div>{logoError && <span className={styles.logoError} role="alert">{logoError}</span>}</div>
      </div>
      <label className={styles.logoToggle}><input type="checkbox" checked={showLogo} disabled={!logo} onChange={event => onShowLogoChange(event.target.checked)}/><span>Mostrar logo en el sistema y los comprobantes</span></label>
    </section>
    <p className={styles.personalizeHint}>Los cambios se aplican al instante en esta sesión de vista previa.</p>
  </section>
}
