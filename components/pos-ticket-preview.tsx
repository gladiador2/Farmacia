'use client'

import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import type { Renglon } from '@/lib/comprobantes/ticket'

// En el papel va solo el ticket. Lo demás se quita con `display` (con `visibility` quedaba el hueco y salían hojas en
// blanco) y lo que lo contiene deja de ser una caja: el `backdrop-filter` de un diálogo corría al ticket fuera de la hoja.
// El tamaño del papel lo pone la impresora.
const IMPRESION = `@media print {
  body *:not(.ticket-preview, .ticket-preview *, :has(.ticket-preview)) { display: none !important }
  body *:has(.ticket-preview) { display: contents !important }
  .ticket-preview { box-shadow: none !important }
  @page { margin: 0 }
}`

/** Dibuja los renglones del ticket (lib/comprobantes/ticket.ts) en HTML de 58 u 80 mm, listo para imprimir desde el navegador. */
function Qr({ datos }: { datos: string }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    QRCode.toDataURL(datos, { margin: 0, width: 160, errorCorrectionLevel: 'M' }).then((u) => { if (vivo) setSrc(u) }).catch(() => setSrc(null))
    return () => { vivo = false }
  }, [datos])
  return src ? <img src={src} alt="Código QR de la factura electrónica" width={120} height={120} style={{ display: 'block', margin: '4px auto' }}/> : null
}

export default function PosTicketPreview({ renglones, anchoPapel }: { renglones: Renglon[]; anchoPapel: 58 | 80 }) {
  return <div className="ticket-preview" aria-label="Vista previa del ticket" style={{
    width: `${anchoPapel}mm`, padding: '3mm', background: '#fff', color: '#000', fontFamily: 'ui-monospace, Consolas, monospace',
    fontSize: anchoPapel === 58 ? '10px' : '11.5px', lineHeight: 1.35, boxShadow: '0 1px 6px rgba(0,0,0,.18)', overflowWrap: 'anywhere',
  }}>
    <style>{IMPRESION}</style>
    {renglones.map((r, i) => {
      switch (r.t) {
        case 'texto':
          return <div key={i} style={{ textAlign: r.alinear === 'centro' ? 'center' : r.alinear === 'der' ? 'right' : 'left', fontWeight: r.negrita ? 700 : 400, fontSize: r.grande ? '1.3em' : undefined, whiteSpace: 'pre-wrap' }}>{r.texto}</div>
        case 'par':
          return <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: r.negrita ? 700 : 400 }}><span>{r.izq}</span><span style={{ whiteSpace: 'nowrap' }}>{r.der}</span></div>
        case 'separador':
          return <hr key={i} style={{ border: 0, borderTop: '1px dashed #000', margin: '4px 0' }}/>
        case 'espacio':
          return <div key={i} style={{ height: `${(r.lineas ?? 1) * 1.35}em` }}/>
        case 'qr':
          return <Qr key={i} datos={r.datos}/>
        case 'logo':
          return <img key={i} src={`/api/comprobantes/logo/${r.sha256}`} alt="Logo" style={{ display: 'block', maxWidth: '70%', maxHeight: 80, margin: '0 auto 4px' }}/>
        case 'corte':
          return <div key={i} aria-hidden style={{ borderTop: '1px dotted #999', marginTop: 6, textAlign: 'center', fontSize: 9, color: '#888' }}>✂</div>
      }
    })}
  </div>
}
