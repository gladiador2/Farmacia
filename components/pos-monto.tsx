'use client'

import { useLayoutEffect, useRef, type ComponentProps } from 'react'
import { cursorDeImporte, escribirImporte } from '@/lib/importe'

/** Campo de un importe en guaraníes. Los puntos de miles se ponen solos y el cursor queda en su lugar al corregir un dígito. */
export default function PosMonto({ valor, onValor, conSigno = false, ...campo }: {
  valor: string
  onValor: (texto: string) => void
  /** También puede ser negativo. */
  conSigno?: boolean
} & Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type' | 'inputMode'>) {
  const entrada = useRef<HTMLInputElement>(null)
  const digitosDetras = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (digitosDetras.current === null) return
    const lugar = cursorDeImporte(valor, digitosDetras.current)
    entrada.current?.setSelectionRange(lugar, lugar)
    digitosDetras.current = null
  })
  return <input {...campo} ref={entrada} inputMode="numeric" autoComplete="off" value={valor} onChange={(e) => {
    const { value, selectionEnd } = e.target
    digitosDetras.current = value.slice(selectionEnd ?? value.length).replace(/\D/g, '').length
    onValor(escribirImporte(value, conSigno))
  }}/>
}
