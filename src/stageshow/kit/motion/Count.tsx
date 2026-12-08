import { useLayoutEffect, useEffect, useRef, useState, type HTMLAttributes } from 'react'
import { useReducedMotion } from '../reduced-motion'
import './Count.css'

export interface CountProps extends HTMLAttributes<HTMLSpanElement> {
  value: number
  duration?: number
  stagger?: number
}

const STRIP = '012345678901234567890123456789'.split('')
const MIDDLE = 10

const digitsFromRight = (text: string) => {
  const out: number[] = []
  for (let i = text.length - 1; i >= 0; i--) {
    const c = text[i]
    if (c >= '0' && c <= '9') out.push(Number(c))
  }
  return out
}

export function Count({ value, duration = 700, stagger = 45, className, style, ...rest }: CountProps) {
  const reduced = useReducedMotion()
  const el = useRef<HTMLSpanElement>(null)
  const text = Math.round(value).toLocaleString('en-US')
  const chars = text.split('')
  const digits = digitsFromRight(text)
  const [idx, setIdx] = useState<number[]>(() => digits.map((d) => MIDDLE + d))
  const shown = useRef({ text, value, idx })
  shown.current.idx = idx
  const homing = useRef(false)

  useLayoutEffect(() => {
    const node = el.current
    if (!node) return
    const prev = shown.current
    if (prev.text === text) return
    const instant = reduced || duration <= 0
    const before = digitsFromRight(prev.text)
    const up = value >= prev.value
    const next = digits.map((d, c) => {
      const was = before[c]
      const at = prev.idx[c]
      if (was === undefined || at === undefined || instant) return MIDDLE + d
      if (was === d) return at
      return up ? at + ((d - was + 10) % 10) : at - ((was - d + 10) % 10)
    })
    node.toggleAttribute('data-snap', instant)
    if (!instant) {
      for (const strip of Array.from(node.querySelectorAll<HTMLElement>('.ss-count__strip'))) void getComputedStyle(strip).transform
      node.setAttribute('data-rolling', '')
    }
    shown.current = { text, value, idx: next }
    setIdx(next)
  }, [text, value, reduced, duration]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const node = el.current
    if (!node || !node.hasAttribute('data-rolling')) return
    const id = window.setTimeout(() => {
      node.setAttribute('data-snap', '')
      homing.current = true
      const home = digits.map((d) => MIDDLE + d)
      shown.current.idx = home
      setIdx(home)
      node.removeAttribute('data-rolling')
    }, duration + stagger * digits.length + 60)
    return () => window.clearTimeout(id)
  }, [idx]) // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const node = el.current
    if (!node || !homing.current) return
    homing.current = false
    for (const strip of Array.from(node.querySelectorAll<HTMLElement>('.ss-count__strip'))) void getComputedStyle(strip).transform
    node.removeAttribute('data-snap')
  }, [idx])

  let fromRight = digits.length
  return (
    <span {...rest} ref={el} className={`ss-count${className ? ` ${className}` : ''}`} style={style} aria-label={text}>
      {chars.map((c, i) => {
        if (c < '0' || c > '9') return <span key={`s${i}-${c}`} className="ss-count__char" aria-hidden>{c}</span>
        const column = --fromRight
        const at = idx[column] ?? MIDDLE + Number(c)
        return (
          <span key={`d${column}`} className="ss-count__digit" data-crop aria-hidden>
            <span
              className="ss-count__strip"
              style={{ transform: `translateY(${-at}em)`, transitionDuration: `${duration}ms`, transitionDelay: `${column * stagger}ms` }}
            >
              {STRIP.map((n, k) => <span key={k}>{n}</span>)}
            </span>
          </span>
        )
      })}
    </span>
  )
}
