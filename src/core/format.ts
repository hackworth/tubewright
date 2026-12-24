import type { Check } from './bending'
import type { Settings } from './project'

export type Units = Pick<Settings, 'units' | 'fractions'>

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)

/** Inches to the nearest 1/16, as `12 3/8`. */
function fraction(inches: number): string {
  const n = Math.round(Math.abs(inches) * 16)
  const whole = Math.floor(n / 16)
  const rest = n % 16
  const sign = inches < 0 && n ? '-' : ''
  if (!rest) return `${sign}${whole}`
  const g = gcd(rest, 16)
  return `${sign}${whole ? `${whole} ` : ''}${rest / g}/${16 / g}`
}

/** A length for people to read, with its unit. */
export function length(mm: number, u: Units, digits?: number): string {
  if (u.units === 'mm') return `${clean(mm.toFixed(digits ?? 1))} mm`
  const inches = mm / 25.4
  return u.fractions && digits === undefined ? `${fraction(inches)}"` : `${clean(inches.toFixed(digits ?? 3))}"`
}
const clean = (s: string): string => (/^-0\.?0*$/.test(s) ? s.slice(1) : s)

/** Wall thicknesses and other sizes that fractions would spoil. */
export const size = (mm: number, u: Units): string => {
  const s = u.units === 'mm' ? mm.toFixed(2) : (mm / 25.4).toFixed(3)
  return s.replace(/\.?0+$/, '') + (u.units === 'mm' ? ' mm' : '"')
}
export const section = (od: number, wall: number | null, u: Units): string =>
  wall === null ? `${size(od, u)} solid` : `${size(od, u)} × ${u.units === 'mm' ? size(wall, u) : length(wall, u, 3)}`
export const degrees = (d: number, digits = 1): string => `${clean(d.toFixed(digits))}°`
export const weight = (kg: number, u: Units): string => (u.units === 'mm' ? `${kg.toFixed(1)} kg` : `${(kg * 2.20462).toFixed(1)} lb`)
export const checkText = (c: Check, u: Units): string => c.text.replace(/\{(\d)\}/g, (_, i: string) => length(c.lengths?.[Number(i)] ?? 0, u))

export const toUnit = (mm: number, u: Units): number => (u.units === 'mm' ? mm : mm / 25.4)
export const fromUnit = (v: number, u: Units): number => (u.units === 'mm' ? v : v * 25.4)

/** Read a length typed by a person: `1.75`, `1 3/4`, `3/4"`, `44.5mm`, `2 in`. Bare numbers are in the display units. */
export function parseLength(text: string, u: Units): number | undefined {
  const m = /^\s*(-?)\s*(?:(\d+(?:\.\d*)?|\.\d+)(?:[\s-]+(\d+)\s*\/\s*(\d+))?|(\d+)\s*\/\s*(\d+))\s*(mm|cm|in|inch|inches|")?\s*$/i.exec(text)
  if (!m) return undefined
  const whole = Number(m[2] ?? 0)
  const top = Number(m[3] ?? m[5] ?? 0)
  const bottom = Number(m[4] ?? m[6] ?? 1)
  if (!bottom) return undefined
  const v = (whole + top / bottom) * (m[1] ? -1 : 1)
  const unit = m[7]?.toLowerCase()
  if (unit === 'mm') return v
  if (unit === 'cm') return v * 10
  return unit ? v * 25.4 : fromUnit(v, u)
}
