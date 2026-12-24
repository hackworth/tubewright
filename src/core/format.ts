import type { Check } from './bending'
import type { Settings } from './project'

export type Units = Pick<Settings, 'units' | 'decimals'>

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)

/** Inches to the nearest 1/16, or finer, as `12 3/8`. */
function fraction(inches: number, parts = 16): string {
  const n = Math.round(Math.abs(inches) * parts)
  const whole = Math.floor(n / parts)
  const rest = n % parts
  const sign = inches < 0 && n ? '-' : ''
  if (!rest) return `${sign}${whole}`
  const g = gcd(rest, parts)
  return `${sign}${whole ? `${whole} ` : ''}${rest / g}/${parts / g}`
}
const onTape = (inches: number): boolean => Math.abs(inches * 16 - Math.round(inches * 16)) < 0.016
/** Rounded, without the zeros nobody needs: `6`, not `6.000`. */
const trim = (v: number, digits: number): string => {
  const s = v.toFixed(digits)
  const t = s.includes('.') ? s.replace(/\.?0+$/, '') : s
  return t === '-0' ? '0' : t
}
/** `1 3/4` when a size is a whole number of sixteenths, and `1.163` when it is not. */
export const inchName = (inches: number): string => (onTape(inches) ? fraction(inches) : trim(inches, 3))

/**
 * A length to measure or cut to, rounded to what can be read off a tape: 1/16 inch, or 1 mm. Anything that has to be
 * exact, like a template or a DXF, uses the number and not this.
 */
export function length(mm: number, u: Units): string {
  const inches = mm / 25.4
  const [text, least] =
    u.units === 'mm' ? [`${trim(mm, Math.abs(mm) < 9.95 ? 1 : 0)} mm`, '0.1 mm'] : u.decimals ? [`${trim(inches, 2)}"`, '0.01"'] : [`${fraction(inches)}"`, '1/16"']
  return Math.abs(mm) > 0.02 && /^0\D/.test(text) && !text.startsWith('0.') ? `under ${least}` : text
}

/** A distance round the outside of a tube. Finer than `length`, because 1/16 inch round a small tube is several degrees. */
export const girth = (mm: number, u: Units): string =>
  u.units === 'mm' ? `${trim(Math.round(mm * 2) / 2, 1)} mm` : `${u.decimals ? trim(mm / 25.4, 2) : fraction(mm / 25.4, 32)}"`

/** The name of a tube, die or hole saw size. Never rounded to something it is not. */
export const size = (mm: number, u: Units): string =>
  u.units === 'mm' ? `${trim(mm, 1)} mm` : `${u.decimals ? trim(mm / 25.4, 3) : inchName(mm / 25.4)}"`
/** Wall thickness, in thousandths because that is how tube is sold. */
export const wallSize = (mm: number, u: Units): string => (u.units === 'mm' ? `${trim(mm, 2)} mm` : `${(mm / 25.4).toFixed(3)}"`)
export const section = (od: number, wall: number | null, u: Units): string =>
  wall === null ? `${size(od, u)} solid` : `${size(od, u)} × ${wallSize(wall, u)}`
export const degrees = (d: number, digits = 1): string => `${trim(d, digits)}°`
export const weight = (kg: number, u: Units): string => {
  const w = u.units === 'mm' ? kg : kg * 2.20462
  return `${trim(w, w < 9.95 ? 1 : 0)} ${u.units === 'mm' ? 'kg' : 'lb'}`
}
/** `{0}` is a length, `{0:size}` a tube or die size and `{0:wall}` a wall thickness. */
export const checkText = (c: Check, u: Units): string =>
  c.text.replace(/\{(\d)(?::(size|wall))?\}/g, (_, i: string, kind?: string) => (kind === 'size' ? size : kind === 'wall' ? wallSize : length)(c.lengths?.[Number(i)] ?? 0, u))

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
