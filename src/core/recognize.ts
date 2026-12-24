/**
 * Finds round tubes in B-rep solids.
 *
 * A tube is a run of outward-facing cylinders and tori that share a radius and meet end to end. CAD systems do not
 * always write it that way: some export the whole swept wall as one spline patch. Those are turned back into cylinders
 * and tori first, so everything after `sweepOf` sees one representation.
 */
import { type EndId, endOf, STEPS } from './cope'
import { type Bend, distanceTo, segments, type TubePath } from './path'
import { type BSurface, knotSpans, surfacePoint, transpose } from './step/bspline'
import type { Face } from './step/geometry'
import {
  add,
  angleAbout,
  applyDir,
  applyPt,
  cross,
  dist,
  dot,
  type Frame,
  len,
  lerp,
  mad,
  mul,
  perp,
  reject,
  rot,
  sub,
  unit,
  type V3,
} from './vec'

/** `pin` marks a short tangent dropped into a curve to split it into two bends. */
type Line = { kind: 'line'; a: V3; b: V3; pin?: boolean }
/** Runs from c + R*u, turning by `sweep` about n. `unsure` marks an arc that could equally be the rest of its circle. */
type Arc = { kind: 'arc'; c: V3; n: V3; u: V3; R: number; sweep: number; unsure?: boolean }
type Prim = Line | Arc

/** A round wall of constant radius along a centerline. */
interface Sweep {
  prims: Prim[]
  r: number
  convex: boolean
  /** How much of the way round the wall goes, 0 to 1. */
  cover: number
  /** Fitted to a spline, so it may not be made of true arcs. */
  fitted?: boolean
}

export interface FoundTube {
  path: TubePath
  od: number
  /** Null when the model is a solid bar, so the wall has to come from the user. */
  wall: number | null
  /**
   * How far, in mm, the path strays from the drawn centerline. Not zero when a bend was drawn as a freeform curve, which
   * no die can make, and has been replaced by a round one.
   */
  deviation: number
  drawn: Record<EndId, DrawnCut | null>
}

/**
 * The shape an end was given in the CAD model, one distance per degree around the tube, measured like a `Profile`. Null
 * for a plain square end.
 */
export interface DrawnCut {
  outside: number[]
  inside: number[] | null
}

const JOIN = 0.15 // mm: how closely two pieces of wall must meet to be the same tube
const TAU = 2 * Math.PI

const primEnds = (p: Prim): { p: V3; out: V3 }[] => {
  if (p.kind === 'line') {
    const d = unit(sub(p.b, p.a))
    return [
      { p: p.a, out: mul(d, -1) },
      { p: p.b, out: d },
    ]
  }
  const u1 = rot(p.u, p.n, p.sweep)
  return [
    { p: mad(p.c, p.u, p.R), out: mul(cross(p.n, p.u), -1) },
    { p: mad(p.c, u1, p.R), out: cross(p.n, u1) },
  ]
}
const primLength = (p: Prim): number => (p.kind === 'line' ? dist(p.a, p.b) : p.R * p.sweep)
const flip = (p: Prim): Prim =>
  p.kind === 'line' ? { ...p, a: p.b, b: p.a } : { ...p, u: rot(p.u, p.n, p.sweep), n: mul(p.n, -1) }
const otherWay = (p: Arc): Arc => ({ ...p, u: rot(p.u, p.n, p.sweep), sweep: TAU - p.sweep, unsure: false })

/** Share of 24 equal sectors that contain at least one of the angles. */
const coverage = (angles: number[]): number =>
  new Set(angles.map((a) => Math.floor((((a % TAU) + TAU) % TAU) / (TAU / 24) + 1e-6) % 24)).size / 24

// ---- faces to sweeps -------------------------------------------------------------------------------------------------

function cylinderSweep(face: Face, f: Frame, r: number): Sweep | undefined {
  let lo = Infinity
  let hi = -Infinity
  const angles: number[] = []
  for (const p of face.boundary) {
    const d = sub(p, f.o)
    const t = dot(d, f.z)
    lo = Math.min(lo, t)
    hi = Math.max(hi, t)
    angles.push(Math.atan2(dot(d, f.y), dot(d, f.x)))
  }
  if (!(hi - lo > 1e-4)) return undefined
  return {
    prims: [{ kind: 'line', a: mad(f.o, f.z, lo), b: mad(f.o, f.z, hi) }],
    r,
    convex: face.sameSense,
    cover: coverage(angles),
  }
}

/** The span of a set of angles on a circle: everything except the widest gap. */
function angularSpan(angles: number[]): { from: number; sweep: number; gap: number } {
  const a = angles.map((x) => ((x % TAU) + TAU) % TAU).sort((x, y) => x - y)
  let gap = a[0]! + TAU - a[a.length - 1]!
  let from = a[0]!
  for (let i = 1; i < a.length; i++)
    if (a[i]! - a[i - 1]! > gap) {
      gap = a[i]! - a[i - 1]!
      from = a[i]!
    }
  return { from, sweep: TAU - gap, gap }
}

function torusSweep(face: Face, f: Frame, R: number, r: number): Sweep | undefined {
  if (R <= r || face.boundary.length < 2) return undefined
  const around: number[] = []
  const section: number[] = []
  for (const p of face.boundary) {
    const d = sub(p, f.o)
    const x = dot(d, f.x)
    const y = dot(d, f.y)
    around.push(Math.atan2(y, x))
    section.push(Math.atan2(dot(d, f.z), Math.hypot(x, y) - R))
  }
  const { from, sweep } = angularSpan(around)
  if (sweep < 1e-5) return undefined
  // With no seam edge the boundary is only the two end circles, which fit the bend and its complement equally well.
  const inside = around.filter((a) => {
    const t = (((a - from) % TAU) + TAU) % TAU
    return t > sweep * 0.05 && t < sweep * 0.95
  })
  return {
    prims: [
      { kind: 'arc', c: f.o, n: f.z, u: rot(f.x, f.z, from), R, sweep, unsure: inside.length === 0 },
    ],
    r,
    convex: face.sameSense,
    cover: coverage(section),
  }
}

/** Circle through three points, or undefined when they are in line. */
function circle(a: V3, b: V3, c: V3): { c: V3; n: V3; r: number } | undefined {
  const ab = sub(b, a)
  const ac = sub(c, a)
  const n = cross(ab, ac)
  const nn = dot(n, n)
  if (nn < 1e-14 * dot(ab, ab) * dot(ac, ac) || nn === 0) return undefined
  const o = mul(add(mul(cross(n, ab), dot(ac, ac)), mul(cross(ac, n), dot(ab, ab))), 1 / (2 * nn))
  return { c: add(a, o), n: unit(n), r: len(o) }
}

/** Largest distance of the points from a circle. */
const offCircle = (pts: V3[], q: { c: V3; n: V3; r: number }): number =>
  Math.max(
    ...pts.map((p) => {
      const d = sub(p, q.c)
      const h = dot(d, q.n)
      return Math.hypot(h, len(mad(d, q.n, -h)) - q.r)
    }),
  )

/** Split a sampled centerline into the lines and arcs it was made from. */
export function fitCenterline(pts: V3[], tol: number): Prim[] | undefined {
  const lineOk = (i: number, j: number): boolean => {
    const d = unit(sub(pts[j]!, pts[i]!))
    for (let k = i + 1; k < j; k++) if (len(reject(sub(pts[k]!, pts[i]!), d)) > tol) return false
    return true
  }
  const arcFit = (i: number, j: number): { c: V3; n: V3; r: number } | undefined => {
    if (j - i < 3) return undefined
    const q = circle(pts[i]!, pts[(i + j) >> 1]!, pts[j]!)
    return q && offCircle(pts.slice(i, j + 1), q) <= tol ? q : undefined
  }
  const reach = (from: number, ok: (j: number) => boolean, first: number): number => {
    let j = first
    if (j >= pts.length || !ok(j)) return from
    while (j + 1 < pts.length && ok(j + 1)) j++
    return j
  }
  const along = (i: number, j: number): number => dist(pts[i]!, pts[j]!)

  const out: Prim[] = []
  let i = 0
  while (i < pts.length - 1) {
    const l = reach(i, (j) => lineOk(i, j), i + 1)
    const a = reach(i, (j) => !!arcFit(i, j), i + 3)
    if (a > l + 1 && along(i, a) > 1.25 * along(i, l)) {
      const q = arcFit(i, a)!
      const u = unit(sub(pts[i]!, q.c))
      let sweep = angleAbout(u, sub(pts[a]!, q.c), q.n)
      if (sweep < 0) sweep += TAU
      out.push({ kind: 'arc', c: q.c, n: q.n, u, R: q.r, sweep })
      i = a
    } else {
      out.push({ kind: 'line', a: pts[i]!, b: pts[l]! })
      i = l
    }
    if (out.length > 60) return undefined
  }
  return out
}

function splineSweep(face: Face, s0: BSurface): Sweep | undefined {
  for (const [s, turned] of [
    [s0, false],
    [transpose(s0), true],
  ] as const) {
    const ku = knotSpans(s.ku, s.du)
    const kv = knotSpans(s.kv, s.dv)
    const u0 = ku[0]!
    const uw = ku[ku.length - 1]! - u0
    const section = (v: number): V3[] => Array.from({ length: 9 }, (_, i) => surfacePoint(s, u0 + (uw * i) / 8, v))
    const mid = (v: number): V3 => surfacePoint(s, u0 + uw / 2, v)
    const total = kv.slice(1).reduce((n, v, i) => n + dist(mid(v), mid(kv[i]!)), 0)
    const vs: number[] = []
    for (let i = 0; i < kv.length - 1; i++) {
      const steps = Math.max(2, Math.ceil(dist(mid(kv[i]!), mid(kv[i + 1]!)) / Math.max(1, total / 500)))
      for (let j = 0; j < steps; j++) vs.push(kv[i]! + ((kv[i + 1]! - kv[i]!) * j) / steps)
    }
    vs.push(kv[kv.length - 1]!)

    let r = 0
    let span = 0
    let outward = 0
    const centers: V3[] = []
    for (const v of vs) {
      const pts = section(v)
      const q = circle(pts[0]!, pts[3]!, pts[6]!)
      if (!q || q.r > 2000) break
      if (centers.length === 0) {
        r = q.r
        for (let i = 1; i < pts.length; i++)
          span += Math.abs(angleAbout(sub(pts[i - 1]!, q.c), sub(pts[i]!, q.c), q.n)) / TAU
      }
      if (Math.abs(q.r - r) > Math.max(0.02, r * 1e-3) || offCircle(pts, q) > Math.max(0.02, r * 1e-3)) break
      centers.push(q.c)
    }
    if (centers.length !== vs.length || dist(centers[0]!, centers[1]!) < 1e-9) continue
    {
      const u = u0 + uw * 0.37
      const v = (vs[0]! + vs[1]!) / 2
      const p = surfacePoint(s, u, v)
      const su = sub(surfacePoint(s, u + uw * 1e-4, v), p)
      const sv = sub(surfacePoint(s, u, v + (vs[1]! - vs[0]!) * 1e-3), p)
      outward = dot(cross(su, sv), sub(p, centers[0]!)) * (turned ? -1 : 1)
    }
    for (const tol of [0.002, 0.01, 0.04]) {
      const prims = fitCenterline(centers, tol)
      if (!prims || (prims.length > 25 && tol < 0.04)) continue
      const cut = clip(prims, face.boundary)
      return cut.length
        ? { prims: cut, r, convex: outward > 0 === face.sameSense, cover: span, fitted: true }
        : undefined
    }
    return undefined
  }
  return undefined
}

/** Distance from a point to a piece of centerline, and how far along it the nearest point is. */
function nearest(prim: Prim, p: V3): { d: number; t: number } {
  if (prim.kind === 'line') {
    const ab = sub(prim.b, prim.a)
    const l = len(ab)
    const t = Math.min(l, Math.max(0, dot(sub(p, prim.a), ab) / l))
    return { d: dist(p, mad(prim.a, ab, t / l)), t }
  }
  const q = reject(sub(p, prim.c), prim.n)
  let a = angleAbout(prim.u, q, prim.n)
  if (a < (prim.sweep - TAU) / 2) a += TAU
  a = Math.min(prim.sweep, Math.max(0, a))
  return { d: dist(p, mad(prim.c, rot(prim.u, prim.n, a), prim.R)), t: a * prim.R }
}

/** Keep the part of a centerline that the face's own edges reach. A patch often runs on past the trimmed face. */
function clip(prims: Prim[], boundary: V3[]): Prim[] {
  let first = Infinity
  let last = -Infinity
  const starts: number[] = []
  let total = 0
  for (const p of prims) {
    starts.push(total)
    total += primLength(p)
  }
  for (const b of boundary) {
    let best = { d: Infinity, t: 0 }
    prims.forEach((p, i) => {
      const n = nearest(p, b)
      if (n.d < best.d) best = { d: n.d, t: starts[i]! + n.t }
    })
    first = Math.min(first, best.t)
    last = Math.max(last, best.t)
  }
  const out: Prim[] = []
  prims.forEach((p, i) => {
    const l = primLength(p)
    const a = Math.max(0, first - starts[i]!)
    const b = Math.min(l, last - starts[i]!)
    if (b - a < 1e-3) return
    if (p.kind === 'line') out.push({ kind: 'line', a: lerp(p.a, p.b, a / l), b: lerp(p.a, p.b, b / l) })
    else out.push({ ...p, u: rot(p.u, p.n, a / p.R), sweep: (b - a) / p.R })
  })
  return out
}

function sweepOf(face: Face): Sweep | undefined {
  switch (face.surface.kind) {
    case 'cylinder':
      return cylinderSweep(face, face.surface.f, face.surface.r)
    case 'torus':
      return torusSweep(face, face.surface.f, face.surface.R, face.surface.r)
    case 'bspline':
      return splineSweep(face, face.surface.s)
    default:
      return undefined
  }
}

// ---- merging ---------------------------------------------------------------------------------------------------------

const sampleSweep = (s: Sweep): V3[] =>
  s.prims.flatMap((p) => {
    const [a, b] = primEnds(p)
    const mid = p.kind === 'line' ? lerp(p.a, p.b, 0.5) : mad(p.c, rot(p.u, p.n, p.sweep / 2), p.R)
    return [a!.p, mid, b!.p]
  })
const offSweep = (s: Sweep, p: V3): number => Math.min(...s.prims.map((q) => nearest(q, p).d))

/** Join two pieces of the same wall, such as the two halves a seam splits it into. Undefined if they are not. */
function mergeSweeps(a: Sweep, b: Sweep): Sweep | undefined {
  if (a.convex !== b.convex || Math.abs(a.r - b.r) > 0.02) return undefined
  const cover = Math.min(1, a.cover + b.cover)
  const p = a.prims[0]!
  const q = b.prims[0]!
  if (a.prims.length === 1 && b.prims.length === 1 && p.kind === q.kind) {
    if (p.kind === 'line' && q.kind === 'line') {
      const l = dist(p.a, p.b)
      const d = unit(sub(p.b, p.a))
      if (len(reject(sub(q.a, p.a), d)) > 0.05 || len(reject(sub(q.b, p.a), d)) > 0.05) return undefined
      const [t0, t1] = [dot(sub(q.a, p.a), d), dot(sub(q.b, p.a), d)].sort((x, y) => x - y) as [number, number]
      const overlap = Math.min(l, t1) - Math.max(0, t0)
      if (overlap < -JOIN) return undefined
      // Pieces that sit end to end cover the same sectors, so their coverage does not add up.
      const beside = overlap > 0.5 * Math.min(l, t1 - t0)
      return {
        ...a,
        prims: [{ kind: 'line', a: mad(p.a, d, Math.min(0, t0)), b: mad(p.a, d, Math.max(l, t1)) }],
        cover: beside ? cover : Math.max(a.cover, b.cover),
      }
    }
    if (p.kind === 'arc' && q.kind === 'arc') {
      if (dist(p.c, q.c) > 0.05 || Math.abs(p.R - q.R) > 0.05 || Math.abs(dot(p.n, q.n)) < 1 - 1e-6) return undefined
      const qq = dot(p.n, q.n) > 0 ? q : (flip(q) as Arc)
      let from = angleAbout(p.u, qq.u, p.n)
      if (from < -1e-6) from += TAU
      if (from > p.sweep + JOIN / p.R) {
        from -= TAU
        if (from + qq.sweep < -JOIN / p.R) return undefined
      }
      const lo = Math.min(0, from)
      const hi = Math.max(p.sweep, from + qq.sweep)
      const beside = Math.min(p.sweep, from + qq.sweep) - Math.max(0, from) > 0.5 * Math.min(p.sweep, qq.sweep)
      return {
        ...a,
        prims: [
          {
            ...p,
            u: rot(p.u, p.n, lo),
            sweep: Math.min(TAU, hi - lo),
            unsure: p.unsure && q.unsure,
          },
        ],
        cover: beside ? cover : Math.max(a.cover, b.cover),
      }
    }
  }
  const [big, small] = a.prims.length >= b.prims.length ? [a, b] : [b, a]
  if (sampleSweep(small).every((s) => offSweep(big, s) < 0.1)) return { ...big, cover }
  return undefined
}

function mergeAll(sweeps: Sweep[]): Sweep[] {
  const out: Sweep[] = []
  for (let s of sweeps) {
    for (let i = 0; i < out.length; i++) {
      const m = mergeSweeps(out[i]!, s)
      if (m) {
        out.splice(i, 1)
        s = m
        i = -1
      }
    }
    out.push(s)
  }
  return out
}

// ---- chains ----------------------------------------------------------------------------------------------------------

interface Chain {
  prims: Prim[]
  r: number
  fitted: boolean
}

/** Order pieces of wall end to end into centerlines. */
function chains(sweeps: Sweep[]): Chain[] {
  const pool = sweeps.map((s) => ({ prims: s.prims, r: s.r, fitted: !!s.fitted, used: false }))
  const out: Chain[] = []
  for (const seed of pool) {
    if (seed.used) continue
    seed.used = true
    let run = seed.prims
    let fitted = seed.fitted
    for (const side of [1, 0] as const) {
      for (;;) {
        const tip = primEnds(run[side ? run.length - 1 : 0]!)[side]!
        let grew = false
        for (const c of pool) {
          if (c.used || Math.abs(c.r - seed.r) > 0.02) continue
          for (const variant of variants(c.prims)) {
            const meet = primEnds(variant[side ? 0 : variant.length - 1]!)[side ? 0 : 1]!
            if (dist(meet.p, tip.p) > JOIN) continue
            if (dot(meet.out, tip.out) > -0.9995) {
              // The end we already hold may be the arc that was picked the wrong way round.
              const held = run[side ? run.length - 1 : 0]!
              if (run.length === 1 && held.kind === 'arc' && held.unsure && dot(meet.out, tip.out) > 0.9995) {
                run = [side ? flip(otherWay(held)) : flip(otherWay(held))]
              } else continue
            }
            run = side ? [...run, ...variant] : [...variant, ...run]
            c.used = grew = true
            fitted ||= c.fitted
            break
          }
          if (grew) break
        }
        if (!grew) break
      }
    }
    out.push({ prims: run, r: seed.r, fitted })
  }
  return out
}

function variants(prims: Prim[]): Prim[][] {
  const back = [...prims].reverse().map(flip)
  const only = prims[0]!
  if (prims.length === 1 && only.kind === 'arc' && only.unsure) {
    const o = otherWay(only)
    return [prims, back, [o], [flip(o)]]
  }
  return [prims, back]
}

/** Where a curve nearly straightens out between two tighter parts, it is really two bends. Mark the spot with a pin. */
function splitAtFlats(prims: Prim[], anchor: (p: Prim | undefined) => boolean): Prim[] {
  const tightest = (i: number, step: 1 | -1): number => {
    let R = Infinity
    for (let j = i + step; j >= 0 && j < prims.length && !anchor(prims[j]); j += step) {
      const p = prims[j]!
      if (p.kind === 'arc') R = Math.min(R, p.R)
    }
    return R
  }
  return prims.flatMap((p, i): Prim[] => {
    if (p.kind !== 'arc') return [p]
    const flatter = (q: Prim | undefined): boolean => q?.kind === 'arc' && q.R > p.R
    if (flatter(prims[i - 1]) || flatter(prims[i + 1])) return [p]
    if (p.R < 4 * tightest(i, -1) || p.R < 4 * tightest(i, 1)) return [p]
    const half = Math.min(p.sweep / 4, 0.5 / p.R)
    const mid = rot(p.u, p.n, p.sweep / 2)
    const c = mad(p.c, mid, p.R)
    const d = cross(p.n, mid)
    return [
      { ...p, sweep: p.sweep / 2 - half },
      { kind: 'line', a: mad(c, d, -half * p.R), b: mad(c, d, half * p.R), pin: true },
      { ...p, u: rot(p.u, p.n, p.sweep / 2 + half), sweep: p.sweep / 2 - half },
    ]
  })
}

/**
 * Replace each run of arcs that all turn the same way with the single bend a die would make: same straights, same
 * tangent intersection. The radius is the one that starts closest to where the drawn curve does.
 */
function roundOff(input: Prim[], r: number): Prim[] {
  const anchor = (p: Prim | undefined): p is Line => p?.kind === 'line' && (!!p.pin || primLength(p) >= Math.max(5, r))
  let prims = splitAtFlats(input, anchor)
  const out: Prim[] = []
  for (let i = 0; i < prims.length; i++) {
    const from = prims[i]!
    out.push(from)
    if (!anchor(from)) continue
    let j = i + 1
    while (j < prims.length && !anchor(prims[j])) j++
    const to = prims[j]
    const run = prims.slice(i + 1, j)
    const arcs = run.filter((p) => p.kind === 'arc')
    if (!anchor(to) || run.length < 2 || !arcs.length || arcs.some((a) => dot(a.n, arcs[0]!.n) < 0.99)) continue
    const d1 = unit(sub(from.b, from.a))
    const d2 = unit(sub(to.b, to.a))
    const x = cross(d1, d2)
    const n = dot(x, x)
    const angle = Math.atan2(Math.sqrt(n), dot(d1, d2))
    if (angle < 0.005 || angle > 2.96) continue
    const w = sub(to.a, from.a)
    const t1 = dot(cross(w, d2), x) / n - primLength(from) // from the end of one straight to the intersection
    const t2 = -dot(cross(w, d1), x) / n // and from there to the start of the next
    if (t1 <= 0 || t2 <= 0) continue
    const R = Math.min(t1, t2) / Math.tan(angle / 2)
    const pi = mad(from.b, d1, t1)
    const T = R * Math.tan(angle / 2)
    const axis = unit(x)
    const start = mad(pi, d1, -T)
    const u = cross(d1, axis)
    out[out.length - 1] = { ...from, b: start }
    out.push({ kind: 'arc', c: mad(start, u, -R), n: axis, u, R, sweep: angle })
    prims = [...prims.slice(0, j), { ...to, a: mad(pi, d2, T) }, ...prims.slice(j + 1)]
    i = j - 1
  }
  return out
}

/**
 * Turn a chain into straights and bends. Straights carry the accuracy: each bend is rebuilt from the two lines either
 * side of it, because the exact point where a fitted line hands over to a fitted arc is the least certain part.
 */
export function toPath(input: Prim[], r: number, fitted: boolean): TubePath | undefined {
  let prims: Prim[] = []
  for (const q of input) {
    if (primLength(q) < 1e-3) continue
    // A spline fitted to a straight tube comes back very slightly curved.
    const [a, b] = primEnds(q)
    const p: Prim = q.kind === 'arc' && q.sweep < 0.005 ? { kind: 'line', a: a!.p, b: b!.p } : q
    const last = prims[prims.length - 1]
    if (last?.kind === 'line' && p.kind === 'line' && dot(unit(sub(last.b, last.a)), unit(sub(p.b, p.a))) > 1 - 2e-6)
      prims[prims.length - 1] = { kind: 'line', a: last.a, b: p.b }
    else if (
      last?.kind === 'arc' &&
      p.kind === 'arc' &&
      dist(last.c, p.c) < Math.max(0.1, last.R * 2e-3) &&
      dot(last.n, p.n) > 1 - 1e-5
    )
      prims[prims.length - 1] = { ...last, sweep: last.sweep + p.sweep }
    else prims.push(p)
  }
  if (!prims.length) return undefined

  // Slivers left where a fitted line hands over to a fitted arc.
  for (let i = prims.length - 2; i > 0; i--) {
    const p = prims[i]!
    const prev = prims[i - 1]!
    const next = prims[i + 1]!
    if (prev.kind !== next.kind && primLength(p) < 0.08 * Math.min(primLength(prev), primLength(next)) && primLength(p) < 6)
      prims.splice(i, 1)
  }
  if (fitted) prims = roundOff(prims, r)

  const straights: number[] = []
  const bends: Bend[] = []
  const axes: V3[] = []
  const travel: V3[] = []
  const firstEnd = primEnds(prims[0]!)[0]!
  const dir = mul(firstEnd.out, -1)
  let mark = firstEnd.p // where the current straight starts
  let lastTangent = firstEnd.p // where the current straight ends, if no bend moves it
  let d = dir

  for (let i = 0; i < prims.length; i++) {
    const p = prims[i]!
    if (p.kind === 'line') {
      lastTangent = p.b
      d = unit(sub(p.b, p.a))
      continue
    }
    const before = prims[i - 1]
    const after = prims[i + 1]
    let axis = p.n
    let angle = p.sweep
    let start = primEnds(p)[0]!.p
    let end = primEnds(p)[1]!.p
    let dNext = primEnds(p)[1]!.out
    if (before?.kind === 'line' && after?.kind === 'line') {
      const d1 = unit(sub(before.b, before.a))
      const d2 = unit(sub(after.b, after.a))
      const x = cross(d1, d2)
      const between = Math.atan2(len(x), dot(d1, d2))
      // Closest points of the two lines. Past 170 degrees they are nearly parallel, so trust the arc instead.
      if (p.sweep < 2.96 && len(x) > 1e-4 && Math.abs(between - p.sweep) < 0.05) {
        const w = sub(after.a, before.a)
        const n = dot(x, x)
        const p1 = mad(before.a, d1, dot(cross(w, d2), x) / n)
        const p2 = mad(after.a, d2, dot(cross(w, d1), x) / n)
        const pi = lerp(p1, p2, 0.5)
        const t = p.R * Math.tan(between / 2)
        axis = unit(x)
        angle = between
        start = mad(pi, d1, -t)
        end = mad(pi, d2, t)
        d = d1
        dNext = d2
      }
    }
    straights.push(Math.max(0, dot(sub(start, mark), d)))
    bends.push({ angle, clr: p.R, rot: 0 })
    axes.push(axis)
    travel.push(d)
    mark = end
    lastTangent = end
    d = dNext
  }
  straights.push(Math.max(0, dot(sub(lastTangent, mark), d)))
  bends.forEach((b, i) => {
    if (i > 0) {
      const a = angleAbout(axes[i - 1]!, axes[i]!, travel[i]!)
      b.rot = Math.abs(a) < 1e-6 ? 0 : a
    }
  })
  const first = axes[0]
  return { origin: firstEnd.p, dir, normal: first ? unit(reject(cross(first, dir), dir)) : perp(dir), straights, bends }
}

/** Read the notch at one end of a tube off the edges of the solid. */
function drawnCut(faces: Face[], path: TubePath, end: EndId, ro: number, ri: number): DrawnCut | null {
  const e = endOf(path, end)
  const back = -(path.bends.length ? e.straight : e.straight / 2)
  const trace = (r: number): number[] | null => {
    const t = new Array<number>(STEPS).fill(-Infinity)
    const seen = new Set<V3[]>()
    for (const face of faces)
      for (const edge of face.edges) {
        if (seen.has(edge)) continue
        seen.add(edge)
        let last: { a: number; t: number } | undefined
        for (const p of edge) {
          const q = sub(p, e.p)
          const along = dot(q, e.out)
          const off = reject(q, e.d)
          if (Math.abs(len(off) - r) > 0.03 || along < back) {
            last = undefined
            continue
          }
          const now = { a: (angleAbout(e.u, off, e.d) / TAU) * STEPS, t: along }
          if (last) {
            // Fill every degree between this point and the last one. The outermost edge wins, so holes are ignored.
            let turn = now.a - last.a
            if (turn > STEPS / 2) turn -= STEPS
            if (turn < -STEPS / 2) turn += STEPS
            const lo = Math.ceil(Math.min(last.a, last.a + turn) - 1e-6)
            const hi = Math.floor(Math.max(last.a, last.a + turn) + 1e-6)
            for (let i = lo; i <= hi; i++) {
              const f = Math.abs(turn) < 1e-9 ? 0 : (i - last.a) / turn
              const k = ((i % STEPS) + STEPS) % STEPS
              t[k] = Math.max(t[k]!, last.t + (now.t - last.t) * Math.min(1, Math.max(0, f)))
            }
          }
          last = now
        }
      }
    return t.every(Number.isFinite) ? t : null
  }
  const outside = trace(ro)
  if (!outside || Math.max(...outside) - Math.min(...outside) < 0.3) return null
  return { outside, inside: ri > 0 ? trace(ri) : null }
}

/** Largest distance between the drawn centerline and the path made from it. */
function strayed(prims: Prim[], path: TubePath): number {
  const segs = segments(path)
  let worst = 0
  for (const p of prims) {
    const n = Math.max(1, Math.ceil(primLength(p) / 5))
    for (let i = 0; i <= n; i++) {
      const q = p.kind === 'line' ? lerp(p.a, p.b, i / n) : mad(p.c, rot(p.u, p.n, (p.sweep * i) / n), p.R)
      worst = Math.max(worst, distanceTo(q, segs, p.kind === 'line' ? 1 : 0))
    }
  }
  return worst
}

// ---- entry point -----------------------------------------------------------------------------------------------------

export function findTubes(faces: Face[]): FoundTube[] {
  const sweeps = mergeAll(faces.map(sweepOf).filter((s) => s !== undefined))
  const outer = sweeps.filter((s) => s.convex && s.cover > 0.85)
  const bores = sweeps.filter((s) => !s.convex && s.cover > 0.5)
  const found: (FoundTube & { length: number })[] = []

  const candidates = chains(outer)
  for (const c of candidates) {
    const length = c.prims.reduce((n, p) => n + primLength(p), 0)
    // The bore follows the same centerline, often in as many pieces as the outside. Take the radius that covers the most.
    const wall: Sweep = { prims: c.prims, r: c.r, convex: true, cover: 1 }
    const covered = new Map<number, number>()
    for (const b of bores) {
      if (b.r >= c.r - 0.05) continue
      const pts = sampleSweep(b)
      // The bore of a coped end can reach a little past the outside.
      const on = (p: V3, i: number): boolean => offSweep(wall, p) < 0.1 + (i === 0 || i === pts.length - 1 ? 3 * c.r : 0)
      if (!pts.every(on)) continue
      const key = [...covered.keys()].find((r) => Math.abs(r - b.r) < 0.02) ?? b.r
      covered.set(key, (covered.get(key) ?? 0) + b.prims.reduce((n, p) => n + primLength(p), 0))
    }
    const [ri, best] = [...covered].reduce((m, x) => (x[1] > m[1] ? x : m), [0, 0] as [number, number])
    const hollow = best > 0.4 * length
    const od = 2 * c.r
    if (hollow ? length < od : length < 3 * od) continue
    // A solid shaft with shoulders is a machined part or a fastener, not a tube.
    if (!hollow && candidates.length > 1 && candidates.some((o) => o !== c && Math.abs(o.r - c.r) > 0.05)) continue
    const path = toPath(c.prims, c.r, c.fitted)
    if (!path) continue
    const drawn = { a: drawnCut(faces, path, 'a', c.r, hollow ? ri : 0), b: drawnCut(faces, path, 'b', c.r, hollow ? ri : 0) }
    found.push({ path, od, wall: hollow ? c.r - ri : null, deviation: strayed(c.prims, path), drawn, length })
  }
  return found.sort((a, b) => b.length - a.length).map(({ length: _, ...t }) => t)
}

export const placePath = (f: Frame, p: TubePath): TubePath => ({
  ...p,
  origin: applyPt(f, p.origin),
  dir: applyDir(f, p.dir),
  normal: applyDir(f, p.normal),
})
