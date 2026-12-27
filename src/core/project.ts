/** Everything the user can set, and the function that turns it into parts ready to cut. */
import { type BendPlan, type Check, planBends } from './bending'
import {
  copeCut,
  type Cut,
  drawnProfile,
  ENDS,
  type EndFrame,
  type EndId,
  endOf,
  explains,
  mergeCuts,
  miterCut,
  miterPlane,
  type Profile,
  squareCut,
  STEPS,
  type WallEdge,
} from './cope'
import { type Contact, type Crossing, findContacts, findCrossings, type Member, runsThrough } from './joints'
import { type Bar, nest, type Piece } from './nest'
import { pathLength, refit, type Seg, segments, type TubePath } from './path'
import type { ImportedTube } from './step/import'
import { activeBender, type Die, radiusGroups, type RadiusGroup, type Tooling } from './tooling'
import { angleAbout, DEG, dot, lerp, mul, reject, unit } from './vec'
import { type Layout, matchBends, plainPlan, planWelds, type Purchase, standardBends, weldChecks, type WeldInput, type WeldPlan } from './weld'

/** `drawn` uses the notch that was cut in the CAD model. */
export type EndMode = 'auto' | 'cope' | 'miter' | 'square' | 'drawn'
type Resolved = Exclude<EndMode, 'auto'>

export interface EndSetting {
  mode: EndMode
  /** Tubes to fit to, for `cope` and `miter`. */
  targets: string[]
  /** For `square`: length to add past the drawn end. */
  offset: number
  /** Place in the order at a joint where several tubes end. Lower goes first. Left out, the order is automatic. */
  rank?: number
}
export interface TubeSetting {
  /** Leave it out of the cut list. Other tubes are still notched to it, because it is still part of the frame. */
  skip?: boolean
  name?: string
  /** Wall thickness, when the model does not say or the stock differs. */
  wall?: number
  /** Ids of dies picked by hand, for when more than one matches a radius. One that does not match is ignored. */
  dies?: string[]
  a: EndSetting
  b: EndSetting
}

export interface Settings {
  /** Bend tubes here, or weld them up from pieces of bends bought ready-made. */
  method: 'bend' | 'weld'
  /** For welded tubes: keep straights on the bends to save welds, or cut them from straight tube to save bends. */
  straights: 'legs' | 'tube'
  /** For welded tubes: left between pieces cut from one bend, for the saw and for dressing the faces. */
  spare: number
  units: 'in' | 'mm'
  /** Pick inches or millimetres to suit each file, until the user chooses. */
  autoUnits: boolean
  /** Show inches as decimals and not tape fractions. */
  decimals: boolean
  gap: number
  /** Keep notches that were already cut in the CAD model. Off, every notch is worked out here. */
  cadNotches: boolean
  edge: WallEdge
  stock: number
  kerf: number
  paper: 'letter' | 'a4'
  /** Paper thickness. A wrap sits this far off the tube, so it has to be drawn slightly long to meet itself. */
  paperThickness: number
}

export const defaultSettings = (): Settings => ({
  method: 'bend',
  straights: 'legs',
  spare: 6.35,
  units: 'in',
  autoUnits: true,
  decimals: false,
  gap: 0,
  cadNotches: true,
  edge: 'fit',
  stock: 240 * 25.4,
  kerf: 3.2,
  paper: 'letter',
  paperThickness: 0.1,
})
export const defaultEnd = (): EndSetting => ({ mode: 'auto', targets: [], offset: 0 })
export const defaultTube = (): TubeSetting => ({ a: defaultEnd(), b: defaultEnd() })

/** How to set a hole-saw notcher for an end that sits on a single straight tube. */
export interface SawSetup {
  /** Hole saw diameter. */
  size: number
  /** Degrees off square. 0 is a T joint. */
  angle: number
  /** How far off the tube's centerline the saw's axis passes. */
  offset: number
  /** From the long point of the cut back to where the saw's axis crosses the tube. */
  fromLongPoint: number
  /** Clock angle of the plane the saw leans in, on the long side. Degrees from the reference line. */
  clock: number
}

/** A spot where two or more tubes end. Each one is notched to those before it. */
export interface Joint {
  /** Stays the same when the order changes. */
  id: string
  /** Tubes that carry on past the joint, which everything here is notched to. */
  past: string[]
  /** In order. The first is notched only to the tubes in `past`. */
  ends: { id: string; end: EndId }[]
  /** The order was set by the user. */
  ordered: boolean
}

export interface PartEnd {
  frame: EndFrame
  joint?: Joint
  /** What was decided, after `auto` is resolved. */
  mode: Resolved
  /** The CAD model has its own notch here. */
  hasDrawn: boolean
  contacts: Contact[]
  targets: string[]
  /** Tubes that are notched to fit this one at this end. */
  receives: string[]
  profile: Profile
  saw?: SawSetup
}

export interface Part {
  id: string
  name: string
  skipped: boolean
  od: number
  wall: number | null
  path: TubePath
  segs: Seg[]
  /** One for each bend from end A. Undefined if the rack is missing any of them. */
  dies?: Die[]
  /** The bends by the radius they were drawn at. */
  radii: RadiusGroup[]
  a: PartEnd
  b: PartEnd
  plan: BendPlan
  /** How it is cut into pieces, when tubes are welded up from bought bends. Undefined if a bend cannot be bought. */
  weld?: WeldPlan
  checks: Check[]
  /** Kilograms, as steel. */
  mass: number
}

export interface Group {
  /** Parts that are the same piece of tube, so one bend sheet covers them all. */
  ids: string[]
  part: Part
  /** An earlier group that this one is the left- or right-handed twin of. */
  mirrorOf?: Part
}

export interface StockList {
  od: number
  wall: number | null
  bars: Bar[]
  tooLong: Piece[]
  total: number
}

export interface Derived {
  parts: Map<string, Part>
  groups: Group[]
  joints: Joint[]
  crossings: Crossing[]
  stock: StockList[]
  /** Bends to buy and how to cut them up, when tubes are welded up from bought bends. */
  layouts: Layout[]
  buy: Purchase[]
}

/**
 * How far a tube of radius `r` reaches along a tube of radius `R` that it lands on, from where the centerlines cross.
 * A tube that leans outward, away from the end, reaches further than one that leans back over the tube.
 */
export function footprint(R: number, r: number, angle: number, leansOut: boolean): number {
  let reach = 0
  for (let i = 0; i <= 90; i += 3) {
    const depth = Math.sqrt(Math.max(0, R * R - (r * Math.sin(i * DEG)) ** 2)) * (leansOut ? 1 : -1)
    reach = Math.max(reach, (r * Math.cos(i * DEG) + depth * Math.cos(angle)) / Math.sin(angle))
  }
  return reach
}

// ---- cuts are the slow part, so remember them ------------------------------------------------------------------------

const cuts = new Map<string, Cut>()
function cachedCut(key: string, make: () => Cut): Cut {
  const hit = cuts.get(key)
  if (hit) return hit
  if (cuts.size > 5000) cuts.clear()
  const c = make()
  cuts.set(key, c)
  return c
}

interface Work extends Member {
  setting: TubeSetting
  tube: ImportedTube
  wall: number | null
  dies?: Die[]
  radii: RadiusGroup[]
  matches: WeldInput['matches']
  key: string
}

/** Group the ends that meet each other, and put each group in order. */
function findJoints(contacts: Contact[], byId: Map<string, Work>): Joint[] {
  const meets = new Map<string, Contact[]>()
  for (const c of contacts) if (c.mutual) meets.set(c.id + c.end, [...(meets.get(c.id + c.end) ?? []), c])
  const seen = new Set<string>()
  const out: Joint[] = []
  for (const [start, [first]] of meets) {
    if (seen.has(start)) continue
    seen.add(start)
    const ends: Joint['ends'] = [{ id: first!.id, end: first!.end }]
    for (let i = 0; i < ends.length; i++)
      for (const c of meets.get(ends[i]!.id + ends[i]!.end) ?? []) {
        if (seen.has(c.target + c.mutual)) continue
        seen.add(c.target + c.mutual)
        ends.push({ id: c.target, end: c.mutual! })
      }
    const rank = (e: Joint['ends'][number]): number | undefined => byId.get(e.id)!.setting[e.end].rank
    const id = ends.map((e) => e.id + e.end).sort()[0]!
    ends.sort((a, b) => {
      const d = (rank(a) ?? Infinity) - (rank(b) ?? Infinity)
      return d || (a.id === b.id ? 0 : runsThrough(byId.get(a.id)!, byId.get(b.id)!) ? -1 : 1)
    })
    const here = new Set(ends.map((e) => e.id))
    const past = new Set(contacts.filter((c) => !here.has(c.target) && ends.some((e) => e.id === c.id && e.end === c.end)).map((c) => c.target))
    out.push({ id, past: [...past], ends, ordered: ends.some((e) => rank(e) !== undefined) })
  }
  return out
}

/** Which of an end's contacts it should be notched to when left on automatic. */
function autoTargets(
  w: Work,
  end: EndId,
  contacts: Contact[],
  byId: Map<string, Work>,
  place: Map<string, number>,
  cadNotches: boolean,
): { mode: Resolved; targets: string[] } {
  // A notch in the CAD model already says how the joint goes together, unless the user has since put it in order.
  const asDrawn = (o: Work, e: EndId): boolean => cadNotches && !!o.tube.drawn[e] && o.setting[e].rank === undefined
  if (asDrawn(w, end)) return { mode: 'drawn', targets: [] }
  const targets: string[] = []
  for (const c of contacts) {
    const o = byId.get(c.target)!
    if (c.mutual) {
      const theirs = o.setting[c.mutual]
      if (theirs.mode === 'miter' && theirs.targets.includes(w.id)) return { mode: 'miter', targets: [o.id] }
      if (theirs.mode === 'cope' && theirs.targets.includes(w.id)) continue
      if (theirs.mode === 'drawn' || (theirs.mode === 'auto' && asDrawn(o, c.mutual))) continue
      // An end the user has set to something else is not going to be notched to fit, so this one has to be.
      if (theirs.mode === 'auto' && place.get(w.id + end)! < place.get(o.id + c.mutual)!) continue
    }
    targets.push(o.id)
  }
  return { mode: 'cope', targets }
}

/** Bends that were not drawn as arcs, so their radius is a fit and not a number someone chose. */
export const isFreeform = (tube: { deviation: number }): boolean => tube.deviation > 0.1

export function derive(tubes: ImportedTube[], perTube: Record<string, TubeSetting>, settings: Settings, tooling: Tooling): Derived {
  const bender = activeBender(tooling)
  const welding = settings.method === 'weld'
  const bends = tooling.bends ?? standardBends()

  const work: Work[] = []
  for (const tube of tubes) {
    const setting = perTube[tube.id] ?? defaultTube()
    let path = tube.path
    const radii = welding ? [] : radiusGroups(bender, tube.od, path.bends.map((b) => b.clr), isFreeform(tube), setting.dies)
    let dies: Die[] | undefined
    const wall = setting.wall ?? tube.wall
    const matches = welding ? matchBends(bends, tube.od, wall, path.bends.map((b) => b.clr), isFreeform(tube)) : []
    if (welding) path = refit(path, path.bends.map((b, i) => matches.find((m) => m.bends.includes(i))!.kinds[0]?.clr ?? b.clr))
    else if (path.bends.length && radii.every((g) => g.die)) {
      dies = path.bends.map((_, i) => radii.find((g) => g.bends.includes(i))!.die!)
      path = refit(path, dies.map((d) => d.clr))
    }
    const key = [path.origin, path.dir, path.normal].flat().concat(path.straights, path.bends.flatMap((b) => [b.angle, b.rot, b.clr]))
    work.push({
      id: tube.id,
      path,
      od: tube.od,
      wall,
      setting,
      tube,
      matches,
      dies,
      radii,
      key: `${tube.od},${key.map((n) => n.toFixed(5)).join()}`,
    })
  }
  const byId = new Map(work.map((w) => [w.id, w]))
  const contacts = findContacts(work)
  const contactsAt = new Map<string, Contact[]>()
  for (const c of contacts) {
    const k = c.id + c.end
    contactsAt.set(k, [...(contactsAt.get(k) ?? []), c])
  }

  const joints = findJoints(contacts, byId)
  const place = new Map(joints.flatMap((j) => j.ends.map((e, i) => [e.id + e.end, i] as const)))
  const jointAt = new Map(joints.flatMap((j) => j.ends.map((e) => [e.id + e.end, j] as const)))

  // Settle what every end does before cutting any of them, because each end needs to know about its neighbours.
  const plans = new Map<string, { mode: Resolved; targets: string[] }>()
  for (const w of work)
    for (const end of ENDS) {
      const set = w.setting[end]
      const here = contactsAt.get(w.id + end) ?? []
      const can = (ids: string[]): string[] => ids.filter((id) => here.some((c) => c.target === id))
      let plan: { mode: Resolved; targets: string[] }
      if (set.mode === 'auto') plan = autoTargets(w, end, here, byId, place, settings.cadNotches)
      else if (set.mode === 'square' || set.mode === 'drawn') plan = { mode: set.mode, targets: [] }
      else plan = { mode: set.mode, targets: can(set.targets).slice(0, set.mode === 'miter' ? 1 : undefined) }
      if (!plan.targets.length && !(plan.mode === 'drawn' && w.tube.drawn[end])) plan.mode = 'square'
      plans.set(w.id + end, plan)
    }

  const parts = new Map<string, Part>()
  const welds: WeldInput[] = []
  for (const w of work) {
    // A straight tube has no bend to clock from, so put its reference line on the long side of the first notch.
    if (!w.path.bends.length)
      for (const end of ENDS) {
        const p = plans.get(w.id + end)!
        const c = (contactsAt.get(w.id + end) ?? []).find((x) => x.target === p.targets[0])
        if (!c) continue
        const out = end === 'a' ? mul(w.path.dir, -1) : w.path.dir
        const side = reject(dot(out, c.dir) < -1e-9 ? mul(c.dir, -1) : c.dir, w.path.dir)
        w.path = { ...w.path, normal: unit(side) }
        w.key += `/${w.path.normal.map((n) => n.toFixed(5)).join()}`
        break
      }
    const segs = segments(w.path)
    const checks: Check[] = []

    const makeEnd = (end: EndId): PartEnd => {
      const frame = endOf(w.path, end, segs)
      const here = contactsAt.get(w.id + end) ?? []
      const plan = plans.get(w.id + end)!
      const set = w.setting[end]
      const label = end.toUpperCase()
      const receives = contacts
        .filter((c) => {
          const p = plans.get(c.id + c.end)!
          return c.target === w.id && c.mutual === end && (p.mode === 'drawn' || p.targets.includes(w.id))
        })
        .map((c) => c.id)
      const drawn = w.tube.drawn[end]
      const base = { frame, joint: jointAt.get(w.id + end), contacts: here, receives, hasDrawn: !!drawn }

      if (plan.mode === 'square') {
        let offset = set.mode === 'square' ? set.offset : 0
        if (set.mode === 'auto')
          for (const c of here) {
            // Running through a corner: carry on far enough to back up the whole of the tube that lands on it.
            if (!receives.includes(c.target)) continue
            const o = byId.get(c.target)!
            offset = Math.max(offset, c.t + footprint(w.od / 2, o.od / 2, c.angle * DEG, dot(frame.out, endOf(o.path, c.mutual!).out) < 0))
          }
        return { ...base, mode: 'square', targets: [], profile: squareCut(offset) }
      }
      const single = !w.path.bends.length
      const cutFor = (id: string, edge: WallEdge, gap: number): Cut => {
        const o = byId.get(id)!
        const key = [w.key, end, w.wall, edge, gap, o.key].join('|')
        return cachedCut(key, () =>
          copeCut(frame, w.od, w.wall ?? 0, { segs: segments(o.path), r: o.od / 2 + gap }, edge, single),
        )
      }
      const sawFor = (id: string, profile: Profile): SawSetup | undefined => {
        const c = here.find((x) => x.target === id)!
        if (c.onBend) return undefined
        const lean = dot(frame.out, c.dir) < -1e-9 ? mul(c.dir, -1) : c.dir
        const side = unit(reject(lean, frame.d))
        return {
          size: byId.get(id)!.od,
          angle: 90 - c.angle,
          offset: c.offset,
          fromLongPoint: profile.max - c.t,
          clock: (((angleAbout(frame.u, side, frame.d) / DEG) % 360) + 360) % 360,
        }
      }

      if (plan.mode === 'drawn' && drawn) {
        // The notch was read against the tube's original reference line, which may have moved since.
        const from = endOf(w.tube.path, end)
        const shift = angleAbout(from.u, frame.u, frame.d) / DEG
        const profile = drawnProfile(drawn, settings.edge, shift)
        // If one tube on its own explains the drawn shape, a hole saw can make it.
        const outside = drawnProfile(drawn, 'outside', shift)
        const match = here.find((c) => {
          const o = byId.get(c.target)!
          return explains(frame, w.od, { segs: segments(o.path), r: o.od / 2 }, outside, single)
        })
        return {
          ...base,
          mode: 'drawn',
          targets: match ? [match.target] : [],
          profile,
          saw: match && sawFor(match.target, profile),
        }
      }

      const c = here.find((x) => x.target === plan.targets[0])!
      const other = byId.get(plan.targets[0]!)!
      if (plan.mode === 'miter') {
        const oe = endOf(other.path, c.mutual ?? 'a')
        const back = contactsAt.get(other.id + (c.mutual ?? 'a'))?.find((x) => x.target === w.id)
        if (c.mutual && back) {
          if (Math.abs(other.od - w.od) > 0.3)
            checks.push({ level: 'warn', text: `End ${label} is mitered to a tube of a different size, so the edges will not line up.` })
          const plane = miterPlane(lerp(c.p, back.p, 0.5), frame.out, oe.out)
          return { ...base, mode: 'miter', targets: plan.targets, profile: miterCut(frame, w.od / 2, plane) }
        }
        checks.push({ level: 'warn', text: `End ${label} cannot be mitered, because the other tube does not end there. It is notched instead.` })
      }

      const list = plan.targets.map((id) => cutFor(id, settings.edge, settings.gap))
      const { profile, used } = mergeCuts(list)
      // On automatic, leave out tubes that turn out not to touch this end at all.
      const targets = set.mode === 'auto' ? plan.targets.filter((_, i) => used[i]) : plan.targets
      const mate = byId.get(targets[0]!)!
      const saw = targets.length === 1 ? sawFor(targets[0]!, profile) : undefined
      for (const id of targets) {
        const c = here.find((x) => x.target === id)!
        const back = c.mutual && plans.get(id + c.mutual)!
        if (back && back.mode === 'cope' && back.targets.includes(w.id))
          checks.push({
            level: 'warn',
            text: `End ${label} is notched to ${byId.get(id)!.setting.name ?? byId.get(id)!.tube.name}, which is notched to this tube as well. That leaves a gap, so take one of them off.`,
          })
      }
      if (profile.swallowed)
        checks.push({ level: 'fail', text: `End ${label} starts inside ${mate.setting.name ?? mate.tube.name}. Check that joint in the CAD model.` })
      return { ...base, mode: 'cope', targets, profile, saw }
    }
    const a = makeEnd('a')
    const b = makeEnd('b')

    for (const [end, e] of [
      ['A', a],
      ['B', b],
    ] as const)
      if (w.path.bends.length && e.mode !== 'square' && -e.profile.min > Math.max(0, e.frame.straight) + 0.05)
        checks.push({
          level: 'warn',
          text: `The notch at end ${end} runs {0} into the bend, so a flat template will not sit right there.`,
          lengths: [-e.profile.min - Math.max(0, e.frame.straight)],
        })

    const plan = welding ? plainPlan(w.path, a.profile.max, b.profile.max) : planBends({
      path: w.path,
      od: w.od,
      wall: w.wall,
      longA: a.profile.max,
      longB: b.profile.max,
      dies: w.dies,
      radii: w.radii,
      bender,
      freeform: isFreeform(w.tube),
    })
    checks.unshift(...plan.checks)
    if (w.wall === null)
      checks.push({ level: 'warn', text: 'Drawn as a solid bar. Set the wall thickness so the notches and weight come out right.' })
    if (w.tube.deviation > 0.5)
      checks.push({
        level: w.tube.deviation > 5 ? 'warn' : 'info',
        text: 'Drawn as a freeform curve. Replaced with round bends that stray up to {0} from the drawing.',
        lengths: [w.tube.deviation],
      })
    for (const die of new Set(w.dies)) {
      const drawn = w.tube.path.bends.filter((_, i) => w.dies![i] === die).map((b) => b.clr)
      const off = drawn.reduce((m, c) => (Math.abs(c - die.clr) > Math.abs(m - die.clr) ? c : m), die.clr)
      if (Math.abs(off - die.clr) > 0.25)
        checks.push({
          level: 'info',
          text: 'Drawn at {0:size} CLR, worked out for your {1:size} die. The ends and corner points have not moved.',
          lengths: [off, die.clr],
        })
      if (!die.tested) checks.push({ level: 'info', text: `The numbers for ${die.name} have not been checked with a test bend.` })
    }

    const area = w.wall ? Math.PI * w.wall * (w.od - w.wall) : (Math.PI * w.od * w.od) / 4
    parts.set(w.id, {
      id: w.id,
      name: w.setting.name ?? w.tube.name,
      skipped: !!w.setting.skip,
      od: w.od,
      wall: w.wall,
      path: w.path,
      segs,
      dies: w.dies,
      radii: w.radii,
      a,
      b,
      plan,
      checks,
      mass: area * (pathLength(w.path) + a.profile.max + b.profile.max) * 7.85e-6,
    })
    if (welding)
      welds.push({
        id: w.id,
        code: `T${welds.length + 1}`,
        path: w.path,
        od: w.od,
        wall: w.wall,
        longA: a.profile.max,
        longB: b.profile.max,
        matches: w.matches,
        freeform: isFreeform(w.tube),
        skipped: !!w.setting.skip,
      })
  }

  const { plans: weldPlans, layouts, buy } = planWelds(welds, settings)
  for (const i of welds) {
    const p = parts.get(i.id)!
    p.weld = weldPlans.get(i.id)
    p.checks.unshift(...weldChecks(i, p.weld, bends))
  }

  const crossings = findCrossings(work, contacts)
  for (const x of crossings) {
    const [p, q] = [parts.get(x.a)!, parts.get(x.b)!]
    p.checks.push({ level: 'warn', text: `Passes through ${q.name}. Split one of them in CAD to notch this joint.` })
    q.checks.push({ level: 'warn', text: `Passes through ${p.name}. Split one of them in CAD to notch this joint.` })
  }

  const groups: Group[] = []
  const making = [...parts.values()].filter((p) => !p.skipped)
  for (const p of making) {
    const g = groups.find((x) => samePart(x.part, p))
    if (g) g.ids.push(p.id)
    else groups.push({ ids: [p.id], part: p, mirrorOf: groups.find((x) => samePart(x.part, p, true))?.part })
  }

  const stock = new Map<string, { od: number; wall: number | null; pieces: Piece[] }>()
  for (const p of making) {
    const k = `${p.od.toFixed(1)}|${p.wall?.toFixed(2)}`
    let s = stock.get(k)
    if (!s) stock.set(k, (s = { od: p.od, wall: p.wall, pieces: [] }))
    // A welded tube only takes straight stock for the pieces that do not come off a bend.
    if (welding && p.path.bends.length) for (const x of p.weld?.pieces ?? []) x.kind === 'straight' && s.pieces.push({ label: `${p.weld!.code}-${x.number}`, length: x.length })
    else s.pieces.push({ label: p.name, length: p.plan.cut })
  }
  return {
    layouts,
    buy,
    parts,
    groups,
    joints,
    crossings,
    stock: [...stock.values()]
      .filter((s) => s.pieces.length)
      .sort((x, y) => y.od - x.od || (y.wall ?? 0) - (x.wall ?? 0))
      .map((s) => ({
        od: s.od,
        wall: s.wall,
        ...nest(s.pieces, settings.stock, settings.kerf),
        total: s.pieces.reduce((n, p) => n + p.length, 0),
      })),
  }
}

/** Whether a set of tubes looks like it was designed in inches: most outside diameters land on a 1/16. */
export function looksImperial(tubes: ImportedTube[]): boolean {
  const near = (step: number): number => tubes.filter((t) => Math.abs(t.od - Math.round(t.od / step) * step) < 0.03).length
  return near(25.4 / 16) >= near(0.5)
}

// ---- identical parts -------------------------------------------------------------------------------------------------

const SAME = 0.25 // mm
const SAME_ANGLE = 0.1 * DEG

/** One end's cut measured from its own long point, read in the direction that `flip` asks for. */
const sampler =
  (p: Profile, flip: boolean) =>
  (i: number): number =>
    p.t[(((flip ? -i : i) % STEPS) + STEPS) % STEPS]! - p.max

/**
 * Whether two parts are the same piece of tube, allowing for one being drawn from the other end. With `mirror`, whether
 * one is the mirror image of the other.
 */
export function samePart(p: Part, q: Part, mirror = false): boolean {
  if (Math.abs(p.od - q.od) > 0.05 || Math.abs((p.wall ?? 0) - (q.wall ?? 0)) > 0.05) return false
  if (p.path.bends.length !== q.path.bends.length) return false
  return same(p, q, false, mirror) || same(p, q, true, mirror)
}

function same(p: Part, q: Part, reversed: boolean, mirror: boolean): boolean {
  const n = p.path.bends.length
  const straights = (x: Part): number[] => {
    const s = [...x.path.straights]
    s[0]! += x.a.profile.max
    s[n]! += x.b.profile.max
    return s
  }
  const ps = straights(p)
  const qs = reversed ? straights(q).reverse() : straights(q)
  if (ps.some((s, i) => Math.abs(s - qs[i]!) > SAME)) return false
  const pb = p.path.bends
  const qb = reversed ? [...q.path.bends].reverse() : q.path.bends
  const turn = (i: number): number => (reversed ? q.path.bends[n - i]!.rot : q.path.bends[i]!.rot)
  for (let i = 0; i < n; i++) {
    if (Math.abs(pb[i]!.angle - qb[i]!.angle) > SAME_ANGLE || Math.abs(pb[i]!.clr - qb[i]!.clr) > SAME) return false
    if (p.dies?.[i]?.id !== q.dies?.[reversed ? n - 1 - i : i]?.id) return false
    const d = i ? pb[i]!.rot - (mirror ? -turn(i) : turn(i)) : 0
    if (Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) > SAME_ANGLE) return false
  }
  // Seen from the other end, clock angles run the other way and count from what was the last bend. A mirror flips them too.
  const flip = reversed !== mirror
  const total = q.path.bends.reduce((s, b) => s + b.rot, 0) / DEG
  const pa = sampler(p.a.profile, false)
  const pbEnd = sampler(p.b.profile, false)
  const qa = sampler(reversed ? q.b.profile : q.a.profile, flip)
  const qbEnd = sampler(reversed ? q.a.profile : q.b.profile, flip)
  const matches = (shift: number): boolean => {
    for (let i = 0; i < STEPS; i += 10) {
      if (Math.abs(pa(i) - qa(i + shift)) > SAME * 2 || Math.abs(pbEnd(i) - qbEnd(i + shift)) > SAME * 2) return false
    }
    return true
  }
  if (n) return matches(reversed ? Math.round(mirror ? total : -total) : 0)
  for (let s = 0; s < STEPS; s++) if (matches(s)) return true
  return false
}
