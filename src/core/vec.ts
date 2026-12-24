export type V3 = readonly [number, number, number]

export const DEG = Math.PI / 180

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
/** a + b * k */
export const mad = (a: V3, b: V3, k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const len = (a: V3): number => Math.hypot(a[0], a[1], a[2])
export const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
export const unit = (a: V3): V3 => {
  const l = len(a)
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]
}
export const lerp = (a: V3, b: V3, t: number): V3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]
/** The part of `a` that is perpendicular to unit vector `n`. */
export const reject = (a: V3, n: V3): V3 => mad(a, n, -dot(a, n))
/** Any unit vector perpendicular to unit vector `n`. */
export const perp = (n: V3): V3 => {
  const seed: V3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]
  return unit(reject(seed, n))
}
/** Rotate `v` about unit axis `k` by `a` radians (right-handed). */
export const rot = (v: V3, k: V3, a: number): V3 => {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const kv = cross(k, v)
  const kk = dot(k, v) * (1 - c)
  return [v[0] * c + kv[0] * s + k[0] * kk, v[1] * c + kv[1] * s + k[1] * kk, v[2] * c + kv[2] * s + k[2] * kk]
}
/** Signed angle from `a` to `b` about unit axis `k`, in (-PI, PI]. */
export const angleAbout = (a: V3, b: V3, k: V3): number => Math.atan2(dot(cross(a, b), k), dot(a, b))

/** Rigid transform: columns x, y, z and origin o. */
export interface Frame {
  o: V3
  x: V3
  y: V3
  z: V3
}
export const IDENTITY: Frame = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }
export const applyDir = (f: Frame, v: V3): V3 => [
  f.x[0] * v[0] + f.y[0] * v[1] + f.z[0] * v[2],
  f.x[1] * v[0] + f.y[1] * v[1] + f.z[1] * v[2],
  f.x[2] * v[0] + f.y[2] * v[1] + f.z[2] * v[2],
]
export const applyPt = (f: Frame, v: V3): V3 => add(applyDir(f, v), f.o)
export const compose = (a: Frame, b: Frame): Frame => ({
  o: applyPt(a, b.o),
  x: applyDir(a, b.x),
  y: applyDir(a, b.y),
  z: applyDir(a, b.z),
})
export const invert = (f: Frame): Frame => {
  const r: Frame = {
    o: [0, 0, 0],
    x: [f.x[0], f.y[0], f.z[0]],
    y: [f.x[1], f.y[1], f.z[1]],
    z: [f.x[2], f.y[2], f.z[2]],
  }
  return { ...r, o: mul(applyDir(r, f.o), -1) }
}

/** Minimise a unimodal function on [a, b] by golden-section search. */
export function goldenMin(f: (x: number) => number, a: number, b: number, iterations = 48): number {
  const g = (Math.sqrt(5) - 1) / 2
  let c = b - g * (b - a)
  let d = a + g * (b - a)
  let fc = f(c)
  let fd = f(d)
  for (let i = 0; i < iterations && b - a > 1e-9; i++) {
    if (fc < fd) {
      b = d
      d = c
      fd = fc
      c = b - g * (b - a)
      fc = f(c)
    } else {
      a = c
      c = d
      fc = fd
      d = a + g * (b - a)
      fd = f(d)
    }
  }
  return (a + b) / 2
}
