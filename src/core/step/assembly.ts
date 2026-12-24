import { compose, type Frame, IDENTITY, invert } from '../vec'
import { Geometry } from './geometry'
import { type Entity, isRef, list, num, part, Ref, type StepFile, str, Typed, typeOf } from './p21'

export interface BodyInstance {
  name: string
  body: Entity
  geometry: Geometry
  place: Frame
}

const BODY_TYPES = new Set(['MANIFOLD_SOLID_BREP', 'BREP_WITH_VOIDS', 'SHELL_BASED_SURFACE_MODEL'])

const SI_PREFIX: Record<string, number> = {
  KILO: 1e3,
  HECTO: 1e2,
  DECA: 10,
  DECI: 1e-1,
  CENTI: 1e-2,
  MILLI: 1e-3,
  MICRO: 1e-6,
  NANO: 1e-9,
}

/** Walks the product structure and returns every body where it sits in the finished assembly. */
export function readBodies(file: StepFile): { bodies: BodyInstance[]; warnings: string[] } {
  const warnings: string[] = []
  const geometries = new Map<number, Geometry>()

  /** Millimetres per unit for a unit entity. */
  const unitScale = (e: Entity): number => {
    const si = part(e, 'SI_UNIT')
    if (si) {
      // In the complex form SI_UNIT has only (prefix, name); the plain form adds a derived first field.
      const prefix = si.args.length > 2 ? si.args[1] : si.args[0]
      const name = prefix && typeof prefix === 'object' && 'name' in prefix ? (prefix.name as string) : ''
      return 1000 * (SI_PREFIX[name] ?? 1)
    }
    const conv = part(e, 'CONVERSION_BASED_UNIT')
    if (conv) {
      const m = file.deref(conv.args[conv.args.length - 1])
      const p = part(m, 'LENGTH_MEASURE_WITH_UNIT') ?? part(m, 'MEASURE_WITH_UNIT') ?? m.parts[0]!
      return num(p.args[0]) * unitScale(file.deref(p.args[1]))
    }
    return 1
  }

  const contextScale = (rep: Entity): number => {
    const ctx = rep.parts[rep.parts.length === 1 ? 0 : rep.parts.findIndex((p) => p.type === 'REPRESENTATION')]
    const ref = ctx?.args[2]
    return isRef(ref) && file.has(ref.id) ? unitsOf(file.get(ref.id)) : 1
  }

  const unitsOf = (context: Entity | undefined): number => {
    const units = context && part(context, 'GLOBAL_UNIT_ASSIGNED_CONTEXT')
    for (const u of list(units?.args[0])) {
      const e = file.deref(u)
      if (part(e, 'LENGTH_UNIT')) return unitScale(e)
    }
    return 1
  }

  const geometryOf = (rep: Entity): Geometry => {
    const scale = contextScale(rep)
    let g = geometries.get(scale)
    if (!g) geometries.set(scale, (g = new Geometry(file, scale)))
    return g
  }

  const repItems = (rep: Entity): Entity[] => {
    const p = rep.parts.length === 1 ? rep.parts[0]! : (part(rep, 'REPRESENTATION') ?? rep.parts[0]!)
    return list(p.args[1])
      .filter(isRef)
      .filter((r) => file.has(r.id))
      .map((r) => file.get(r.id))
  }

  // ---- links between representations ------------------------------------------------------------------------------

  const same = new Map<number, number[]>() // representations that describe the same thing
  interface Placed {
    rep1: number
    rep2: number
    item1: Ref
    item2: Ref
  }
  const placedById = new Map<number, Placed>()
  const relations = new Set([...file.all('SHAPE_REPRESENTATION_RELATIONSHIP'), ...file.all('REPRESENTATION_RELATIONSHIP')])
  for (const e of relations) {
    const rr = part(e, 'REPRESENTATION_RELATIONSHIP') ?? part(e, 'SHAPE_REPRESENTATION_RELATIONSHIP')!
    const [a, b] = [rr.args[2], rr.args[3]]
    if (!isRef(a) || !isRef(b)) continue
    const tr = part(e, 'REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION')
    if (!tr) {
      same.set(a.id, [...(same.get(a.id) ?? []), b.id])
      same.set(b.id, [...(same.get(b.id) ?? []), a.id])
      continue
    }
    const idt = part(file.deref(tr.args[0]), 'ITEM_DEFINED_TRANSFORMATION')
    if (idt && isRef(idt.args[2]) && isRef(idt.args[3]))
      placedById.set(e.id, { rep1: a.id, rep2: b.id, item1: idt.args[2], item2: idt.args[3] })
  }

  const cluster = (rep: number): number[] => {
    const seen = new Set([rep])
    const todo = [rep]
    while (todo.length) for (const n of same.get(todo.pop()!) ?? []) if (!seen.has(n)) seen.add(n) && todo.push(n)
    return [...seen]
  }

  // ---- products ---------------------------------------------------------------------------------------------------

  const productName = (pd: Entity): string => {
    try {
      const formation = file.deref((part(pd, 'PRODUCT_DEFINITION') ?? pd.parts[0]!).args[2])
      const product = file.deref(formation.parts[0]!.args[2]).parts[0]!
      return str(product.args[1]).trim() || str(product.args[0]).trim()
    } catch {
      return ''
    }
  }

  const repsOf = new Map<number, number[]>() // product definition -> representations
  for (const e of file.all('SHAPE_DEFINITION_REPRESENTATION')) {
    const [def, rep] = e.parts[0]!.args
    if (!isRef(def) || !isRef(rep)) continue
    const target = file.get(def.id).parts[0]!.args[2]
    if (isRef(target)) repsOf.set(target.id, [...(repsOf.get(target.id) ?? []), rep.id])
  }

  interface Child {
    pd: number
    name: string
    place: Frame
  }
  const children = new Map<number, Child[]>()
  const isChild = new Set<number>()

  const placementOf = new Map<number, Placed>() // assembly usage -> transform
  for (const e of file.all('CONTEXT_DEPENDENT_SHAPE_REPRESENTATION')) {
    const [rel, pds] = e.parts[0]!.args
    if (!isRef(rel) || !isRef(pds)) continue
    const usage = file.get(pds.id).parts[0]!.args[2]
    const placed = placedById.get(rel.id)
    if (isRef(usage) && placed) placementOf.set(usage.id, placed)
  }

  for (const e of file.all('NEXT_ASSEMBLY_USAGE_OCCURRENCE')) {
    const a = e.parts[0]!.args
    if (!isRef(a[3]) || !isRef(a[4])) continue
    const parent = a[3].id
    const child = a[4].id
    let place = IDENTITY
    const p = placementOf.get(e.id)
    if (p) {
      const childReps = new Set((repsOf.get(child) ?? []).flatMap(cluster))
      const f1 = geometryOf(file.get(p.rep1)).frame(p.item1)
      const f2 = geometryOf(file.get(p.rep2)).frame(p.item2)
      // rep1 is the child in nearly every file, but the standard allows either order.
      place = childReps.has(p.rep1) || !childReps.has(p.rep2) ? compose(f2, invert(f1)) : compose(f1, invert(f2))
    }
    children.set(parent, [...(children.get(parent) ?? []), { pd: child, name: str(a[1]).trim(), place }])
    isChild.add(child)
  }

  // ---- walk -------------------------------------------------------------------------------------------------------

  const bodies: BodyInstance[] = []
  const reached = new Set<number>()

  const emitRep = (repId: number, place: Frame, name: string, depth: number): void => {
    if (depth > 32) return
    const rep = file.get(repId)
    const geometry = geometryOf(rep)
    for (const item of repItems(rep)) {
      const t = item.parts[0]!
      if (BODY_TYPES.has(t.type)) {
        reached.add(item.id)
        const own = str(t.args[0]).trim()
        bodies.push({ name: name || own, body: item, geometry, place })
      } else if (t.type === 'MAPPED_ITEM') {
        const map = file.deref(t.args[1]).parts[0]!
        const mapped = map.args[1]
        const target = file.deref(t.args[2])
        if (!isRef(mapped)) continue
        if (!typeOf(target).startsWith('AXIS2_PLACEMENT')) {
          warnings.push('A mirrored or scaled copy in this file was skipped.')
          continue
        }
        const from = geometryOf(file.get(mapped.id)).frame(map.args[0])
        const to = geometry.frame(t.args[2])
        for (const r of cluster(mapped.id)) emitRep(r, compose(place, compose(to, invert(from))), name, depth + 1)
      }
    }
  }

  const walk = (pd: number, place: Frame, depth: number): void => {
    if (depth > 64) return
    const name = productName(file.get(pd))
    const reps = new Set((repsOf.get(pd) ?? []).flatMap(cluster))
    for (const r of reps) emitRep(r, place, name, 0)
    for (const c of children.get(pd) ?? []) walk(c.pd, compose(place, c.place), depth + 1)
  }

  const definitions = new Set([...repsOf.keys(), ...children.keys()])
  for (const pd of definitions) if (!isChild.has(pd)) walk(pd, IDENTITY, 0)

  // Bodies that no product points at. Some exporters leave the product structure out.
  const stray: Entity[] = [...BODY_TYPES].flatMap((t) => file.all(t)).filter((e) => !reached.has(e.id))
  if (stray.length) {
    const owner = new Map<number, Entity>()
    for (const type of ['ADVANCED_BREP_SHAPE_REPRESENTATION', 'MANIFOLD_SURFACE_SHAPE_REPRESENTATION', 'SHAPE_REPRESENTATION'])
      for (const rep of file.all(type)) for (const it of repItems(rep)) if (!owner.has(it.id)) owner.set(it.id, rep)
    for (const e of stray) {
      const rep = owner.get(e.id)
      bodies.push({
        name: str((e.parts[0] as Typed).args[0]).trim(),
        body: e,
        geometry: rep ? geometryOf(rep) : new Geometry(file, unitsOf(file.all('GLOBAL_UNIT_ASSIGNED_CONTEXT')[0])),
        place: IDENTITY,
      })
    }
  }
  return { bodies, warnings }
}
