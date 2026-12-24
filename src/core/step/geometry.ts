import { add, applyPt, cross, dist, dot, type Frame, mad, mul, perp, reject, sub, unit, type V3 } from '../vec'
import { type BCurve, type BSurface, curvePoint, expandKnots } from './bspline'
import { type Entity, isRef, isTrue, list, num, part, type StepFile, Typed, typeOf, type Value } from './p21'

export type Surface =
  | { kind: 'plane'; f: Frame }
  | { kind: 'cylinder'; f: Frame; r: number }
  | { kind: 'torus'; f: Frame; R: number; r: number }
  | { kind: 'bspline'; s: BSurface }
  | { kind: 'other'; type: string }

export interface Face {
  surface: Surface
  /** True when the face normal agrees with the surface's own normal. */
  sameSense: boolean
  /** Every edge of the face, sampled as a polyline. */
  edges: V3[][]
  /** The same points in one list. */
  boundary: V3[]
}

/** Reads geometry out of a STEP file, converted to millimetres. */
export class Geometry {
  private readonly edges = new Map<number, V3[]>()

  constructor(
    private readonly file: StepFile,
    /** Millimetres per file length unit. */
    private readonly scale: number,
  ) {}

  point(v: Value | undefined): V3 {
    const c = list(part(this.file.deref(v), 'CARTESIAN_POINT')?.args[1])
    return [num(c[0]) * this.scale, num(c[1] ?? 0) * this.scale, num(c[2] ?? 0) * this.scale]
  }

  direction(v: Value | undefined): V3 {
    const c = list(part(this.file.deref(v), 'DIRECTION')?.args[1])
    return unit([num(c[0]), num(c[1] ?? 0), num(c[2] ?? 0)])
  }

  frame(v: Value | undefined): Frame {
    const a = this.file.deref(v).parts[0]!.args
    const o = this.point(a[1])
    const z: V3 = isRef(a[2]) ? this.direction(a[2]) : [0, 0, 1]
    let x = isRef(a[3]) ? unit(reject(this.direction(a[3]), z)) : perp(z)
    if (dot(x, x) < 0.5) x = perp(z)
    return { o, x, y: cross(z, x), z }
  }

  // ---- curves ----------------------------------------------------------------------------------------------------

  private bcurve(e: Entity): BCurve | undefined {
    const plain = part(e, 'B_SPLINE_CURVE_WITH_KNOTS')
    if (!plain) return undefined
    const base = part(e, 'B_SPLINE_CURVE')
    // The complex form spreads the same fields over several parts and drops the name.
    const [deg, cps] = base ? [base.args[0], base.args[1]] : [plain.args[1], plain.args[2]]
    const [m, k] = base ? [plain.args[0], plain.args[1]] : [plain.args[6], plain.args[7]]
    const w = part(e, 'RATIONAL_B_SPLINE_CURVE')
    return {
      degree: num(deg),
      cps: list(cps).map((p) => this.point(p)),
      weights: w && list(w.args[0]).map(num),
      knots: expandKnots(list(k).map(num), list(m).map(num)),
    }
  }

  /** Points along a curve between two end points. */
  private sampleCurve(ref: Value | undefined, a: V3, b: V3, forward: boolean): V3[] {
    const e = this.file.deref(ref)
    const t = e.parts[0]!
    const closed = dist(a, b) < 1e-6
    switch (typeOf(e)) {
      case 'LINE':
        return [a, b]
      case 'CIRCLE':
      case 'ELLIPSE': {
        const f = this.frame(t.args[1])
        const r1 = num(t.args[2]) * this.scale
        const r2 = typeOf(e) === 'CIRCLE' ? r1 : num(t.args[3]) * this.scale
        const at = (p: V3): number => {
          const d = sub(p, f.o)
          return Math.atan2(dot(d, f.y) / r2, dot(d, f.x) / r1)
        }
        const t0 = at(a)
        let sweep = closed ? 2 * Math.PI : at(b) - t0
        if (!closed) {
          if (forward && sweep <= 1e-9) sweep += 2 * Math.PI
          if (!forward && sweep >= -1e-9) sweep -= 2 * Math.PI
        } else if (!forward) sweep = -sweep
        const n = Math.max(4, Math.ceil(Math.abs(sweep) / (Math.PI / 36)))
        return Array.from({ length: n + 1 }, (_, i) => {
          const q = t0 + (sweep * i) / n
          return add(f.o, add(mul(f.x, r1 * Math.cos(q)), mul(f.y, r2 * Math.sin(q))))
        })
      }
      case 'SURFACE_CURVE':
      case 'SEAM_CURVE':
      case 'INTERSECTION_CURVE':
        return this.sampleCurve(t.args[1], a, b, forward)
      case 'TRIMMED_CURVE':
        return this.sampleCurve(t.args[1], a, b, isTrue(t.args[4]) === forward)
      case 'POLYLINE':
        return list(t.args[1]).map((p) => this.point(p))
    }
    const c = this.bcurve(e)
    if (!c) return [a, b]
    const lo = c.knots[c.degree]!
    const hi = c.knots[c.knots.length - 1 - c.degree]!
    const n = Math.min(240, Math.max(24, (c.cps.length - c.degree) * 4))
    const pts = Array.from({ length: n + 1 }, (_, i) => curvePoint(c, lo + ((hi - lo) * i) / n))
    if (closed) return pts
    // An edge may use only part of its curve. Keep the stretch between the two vertices.
    const nearest = (p: V3): number => pts.reduce((m, q, i) => (dist(p, q) < dist(p, pts[m]!) ? i : m), 0)
    const i = nearest(a)
    const j = nearest(b)
    if (i === j) return [a, b]
    const slice = i < j ? pts.slice(i, j + 1) : pts.slice(j, i + 1).reverse()
    return [a, ...slice.slice(1, -1), b]
  }

  edge(ref: Value | undefined): V3[] {
    const e = this.file.deref(ref)
    const hit = this.edges.get(e.id)
    if (hit) return hit
    const a = part(e, 'EDGE_CURVE')?.args
    let pts: V3[] = []
    if (a) {
      const v = (r: Value | undefined): V3 => this.point(this.file.deref(r).parts[0]!.args[1])
      pts = this.sampleCurve(a[3], v(a[1]), v(a[2]), isTrue(a[4]))
    }
    this.edges.set(e.id, pts)
    return pts
  }

  // ---- surfaces --------------------------------------------------------------------------------------------------

  private bsurface(e: Entity): BSurface | undefined {
    const plain = part(e, 'B_SPLINE_SURFACE_WITH_KNOTS')
    if (!plain) return undefined
    const base = part(e, 'B_SPLINE_SURFACE')
    const g = base ? base.args.slice(0, 3) : plain.args.slice(1, 4)
    const k = base ? plain.args.slice(0, 4) : plain.args.slice(8, 12)
    const w = part(e, 'RATIONAL_B_SPLINE_SURFACE')
    return {
      du: num(g[0]),
      dv: num(g[1]),
      cps: list(g[2]).map((row) => list(row).map((p) => this.point(p))),
      weights: w && list(w.args[0]).map((row) => list(row).map(num)),
      ku: expandKnots(list(k[2]).map(num), list(k[0]).map(num)),
      kv: expandKnots(list(k[3]).map(num), list(k[1]).map(num)),
    }
  }

  surface(ref: Value | undefined): Surface {
    const e = this.file.deref(ref)
    const { type, args } = e.parts[0]!
    const s = this.scale
    switch (type) {
      case 'PLANE':
        return { kind: 'plane', f: this.frame(args[1]) }
      case 'CYLINDRICAL_SURFACE':
        return { kind: 'cylinder', f: this.frame(args[1]), r: num(args[2]) * s }
      case 'TOROIDAL_SURFACE':
        return { kind: 'torus', f: this.frame(args[1]), R: num(args[2]) * s, r: num(args[3]) * s }
      case 'RECTANGULAR_TRIMMED_SURFACE':
        return this.surface(args[1])
      case 'SURFACE_OF_REVOLUTION':
        return this.revolution(args) ?? { kind: 'other', type }
      case 'SURFACE_OF_LINEAR_EXTRUSION':
        return this.extrusion(args) ?? { kind: 'other', type }
    }
    const b = this.bsurface(e)
    return b ? { kind: 'bspline', s: b } : { kind: 'other', type }
  }

  /** The curve behind any trimming or surface-curve wrapper. */
  private baseCurve(ref: Value | undefined): Typed {
    const t = this.file.deref(ref).parts[0]!
    return ['SURFACE_CURVE', 'SEAM_CURVE', 'INTERSECTION_CURVE', 'TRIMMED_CURVE'].includes(t.type)
      ? this.baseCurve(t.args[1])
      : t
  }

  /** A circle spun about an axis in its own plane is a torus; a line parallel to the axis makes a cylinder. */
  private revolution(args: Value[]): Surface | undefined {
    const ax = this.file.deref(args[2]).parts[0]!.args
    const o = this.point(ax[1])
    const z = isRef(ax[2]) ? this.direction(ax[2]) : ([0, 0, 1] as V3)
    const c = this.baseCurve(args[1])
    if (c.type === 'CIRCLE') {
      const f = this.frame(c.args[1])
      const d = sub(f.o, o)
      const radial = reject(d, z)
      const R = Math.sqrt(dot(radial, radial))
      if (R < 1e-6 || Math.abs(dot(f.z, z)) > 1e-6 || Math.abs(dot(f.z, unit(radial))) > 1e-6) return undefined
      const x = unit(radial)
      return {
        kind: 'torus',
        f: { o: mad(o, z, dot(d, z)), x, y: cross(z, x), z },
        R,
        r: num(c.args[2]) * this.scale,
      }
    }
    if (c.type === 'LINE') {
      const p = this.point(c.args[1])
      const dir = this.direction(this.file.deref(c.args[2]).parts[0]!.args[1])
      const radial = reject(sub(p, o), z)
      if (Math.abs(Math.abs(dot(dir, z)) - 1) > 1e-9) return undefined
      const x = unit(radial)
      return { kind: 'cylinder', f: { o, x, y: cross(z, x), z }, r: Math.sqrt(dot(radial, radial)) }
    }
    return undefined
  }

  /** A circle pushed along its own normal is a cylinder. */
  private extrusion(args: Value[]): Surface | undefined {
    const c = this.baseCurve(args[1])
    if (c.type !== 'CIRCLE') return undefined
    const f = this.frame(c.args[1])
    const dir = this.direction(this.file.deref(args[2]).parts[0]!.args[1])
    if (Math.abs(Math.abs(dot(dir, f.z)) - 1) > 1e-9) return undefined
    return { kind: 'cylinder', f, r: num(c.args[2]) * this.scale }
  }

  // ---- topology --------------------------------------------------------------------------------------------------

  face(ref: Value | undefined): Face | undefined {
    const e = this.file.deref(ref)
    const oriented = part(e, 'ORIENTED_FACE')
    if (oriented) {
      const f = this.face(oriented.args[2])
      return f && { ...f, sameSense: isTrue(oriented.args[3]) ? f.sameSense : !f.sameSense }
    }
    const a = (part(e, 'ADVANCED_FACE') ?? part(e, 'FACE_SURFACE'))?.args
    if (!a) return undefined
    const edges: V3[][] = []
    for (const b of list(a[1])) {
      const loop = this.file.deref(this.file.deref(b).parts[0]!.args[1])
      const el = part(loop, 'EDGE_LOOP')
      if (!el) continue
      for (const oe of list(el.args[1])) edges.push(this.edge(this.file.deref(oe).parts[0]!.args[3]))
    }
    return { surface: this.surface(a[2]), sameSense: isTrue(a[3]), edges, boundary: edges.flat() }
  }

  /** All the faces of a solid or surface body. */
  faces(body: Entity): Face[] {
    const shells: { ref: Value; flip: boolean }[] = []
    const t = body.parts[0]!
    if (t.type === 'MANIFOLD_SOLID_BREP') shells.push({ ref: t.args[1]!, flip: false })
    else if (t.type === 'BREP_WITH_VOIDS')
      shells.push({ ref: t.args[1]!, flip: false }, ...list(t.args[2]).map((ref) => ({ ref, flip: false })))
    else if (t.type === 'SHELL_BASED_SURFACE_MODEL')
      shells.push(...list(t.args[1]).map((ref) => ({ ref, flip: false })))
    const out: Face[] = []
    while (shells.length) {
      const { ref, flip } = shells.pop()!
      const sh = this.file.deref(ref).parts[0]!
      if (sh.type === 'ORIENTED_CLOSED_SHELL' || sh.type === 'ORIENTED_OPEN_SHELL') {
        shells.push({ ref: sh.args[2]!, flip: flip === isTrue(sh.args[3]) })
        continue
      }
      for (const r of list(sh.args[1])) {
        const f = this.face(r)
        if (f) out.push(flip ? { ...f, sameSense: !f.sameSense } : f)
      }
    }
    return out
  }

  /** Every distinct edge of a body, as polylines for display. */
  wireframe(body: Entity): V3[][] {
    const seen = new Set<number>()
    const out: V3[][] = []
    const visit = (v: Value): void => {
      if (Array.isArray(v)) return v.forEach(visit)
      if (!isRef(v) || seen.has(v.id)) return
      seen.add(v.id)
      const e = this.file.get(v.id)
      switch (typeOf(e)) {
        case 'EDGE_CURVE':
          out.push(this.edge(v))
          return
        case 'CLOSED_SHELL':
        case 'OPEN_SHELL':
        case 'ORIENTED_CLOSED_SHELL':
        case 'ORIENTED_OPEN_SHELL':
        case 'ADVANCED_FACE':
        case 'FACE_SURFACE':
        case 'ORIENTED_FACE':
        case 'FACE_BOUND':
        case 'FACE_OUTER_BOUND':
        case 'EDGE_LOOP':
        case 'ORIENTED_EDGE':
          for (const a of e.parts[0]!.args) if (a !== null) visit(a)
      }
    }
    for (const a of body.parts[0]!.args) if (a !== null) visit(a)
    return out
  }
}

export const transformPts = (f: Frame, pts: V3[]): V3[] => pts.map((p) => applyPt(f, p))
