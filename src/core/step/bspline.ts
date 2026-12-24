import type { V3 } from '../vec'

/** A knot vector with repeated knots written out. */
export function expandKnots(knots: number[], mults: number[]): number[] {
  const out: number[] = []
  knots.forEach((k, i) => {
    for (let j = 0; j < (mults[i] ?? 1); j++) out.push(k)
  })
  return out
}

function findSpan(n: number, p: number, u: number, U: number[]): number {
  if (u >= U[n + 1]!) return n
  if (u <= U[p]!) return p
  let lo = p
  let hi = n + 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (u < U[mid]!) hi = mid
    else lo = mid
  }
  return lo
}

function basis(span: number, u: number, p: number, U: number[]): number[] {
  const N = [1]
  const left: number[] = [0]
  const right: number[] = [0]
  for (let j = 1; j <= p; j++) {
    left[j] = u - U[span + 1 - j]!
    right[j] = U[span + j]! - u
    let saved = 0
    for (let r = 0; r < j; r++) {
      const d = right[r + 1]! + left[j - r]!
      const t = d === 0 ? 0 : N[r]! / d
      N[r] = saved + right[r + 1]! * t
      saved = left[j - r]! * t
    }
    N[j] = saved
  }
  return N
}

export interface BCurve {
  degree: number
  cps: V3[]
  weights?: number[]
  knots: number[]
}

export function curvePoint(c: BCurve, u: number): V3 {
  const span = findSpan(c.cps.length - 1, c.degree, u, c.knots)
  const N = basis(span, u, c.degree, c.knots)
  let x = 0
  let y = 0
  let z = 0
  let w = 0
  for (let i = 0; i <= c.degree; i++) {
    const k = span - c.degree + i
    const p = c.cps[k]!
    const b = N[i]! * (c.weights?.[k] ?? 1)
    x += p[0] * b
    y += p[1] * b
    z += p[2] * b
    w += b
  }
  return [x / w, y / w, z / w]
}

export interface BSurface {
  du: number
  dv: number
  /** cps[u][v] */
  cps: V3[][]
  weights?: number[][]
  ku: number[]
  kv: number[]
}

export function surfacePoint(s: BSurface, u: number, v: number): V3 {
  const su = findSpan(s.cps.length - 1, s.du, u, s.ku)
  const sv = findSpan(s.cps[0]!.length - 1, s.dv, v, s.kv)
  const Nu = basis(su, u, s.du, s.ku)
  const Nv = basis(sv, v, s.dv, s.kv)
  let x = 0
  let y = 0
  let z = 0
  let w = 0
  for (let i = 0; i <= s.du; i++) {
    const a = su - s.du + i
    const row = s.cps[a]!
    for (let j = 0; j <= s.dv; j++) {
      const b = sv - s.dv + j
      const p = row[b]!
      const k = Nu[i]! * Nv[j]! * (s.weights?.[a]?.[b] ?? 1)
      x += p[0] * k
      y += p[1] * k
      z += p[2] * k
      w += k
    }
  }
  return [x / w, y / w, z / w]
}

/** Swap u and v. */
export const transpose = (s: BSurface): BSurface => {
  const flip = <T>(m: T[][]): T[][] => m[0]!.map((_, j) => m.map((r) => r[j]!))
  return {
    du: s.dv,
    dv: s.du,
    cps: flip(s.cps),
    weights: s.weights && flip(s.weights),
    ku: s.kv,
    kv: s.ku,
  }
}

/** The distinct knot values inside the valid parameter range. */
export function knotSpans(U: number[], degree: number): number[] {
  const lo = U[degree]!
  const hi = U[U.length - 1 - degree]!
  const out = [lo]
  for (const k of U) if (k > out[out.length - 1]! + (hi - lo) * 1e-9 && k <= hi) out.push(k)
  return out
}
