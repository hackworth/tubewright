/**
 * Tubes made by cutting up bends that are bought ready-made and welding the pieces together, the way exhaust headers are
 * built. A bought bend has one arc and a straight leg at each end. Every cut is square to the tube, so any two pieces of
 * the same size meet all the way round whichever way they are turned.
 */
import type { BendPlan, Check } from './bending'
import { along, pathLength, type Seg, type TubePath } from './path'
import { clrSlack, fits, newId } from './tooling'
import { DEG, sub, unit, type V3 } from './vec'

/** A bend you can buy. Lengths in mm, angle in degrees. */
export interface BoughtBend {
  id: string
  od: number
  wall: number
  clr: number
  angle: number
  /** Straight at each end, measured from where the bend starts. */
  legs: [number, number]
}

const inch = 25.4
/**
 * U-bends sold by JMD Tubes (jmdtubes.com), read on December 26, 2026: tube size, then every centerline radius. All are
 * 16 gauge with legs listed as about 6 inches. Other sellers' common sizes are the same, but legs run from 4 to 6 inches.
 */
const SOLD: [number, number[]][] = [
  [0.75, [1.5]],
  [1, [1.5, 2, 3, 4]],
  [1.125, [2]],
  [1.25, [2]],
  [1.375, [2.5]],
  [1.5, [2, 2.5, 3, 4]],
  [1.625, [2, 2.5, 3, 4]],
  [1.75, [2, 2.5, 3, 4, 6]],
  [1.875, [2, 3, 4, 6]],
  [2, [2, 3, 4, 5, 6]],
  [2.125, [3]],
  [2.25, [2.25, 3, 4]],
  [2.375, [3]],
  [2.5, [2.5, 3, 4, 6]],
  [2.75, [3.5, 4]],
  [3, [4.5, 5, 6]],
  [3.5, [4.5]],
  [4, [5.5]],
  [4.5, [6.75]],
  [5, [8]],
]
export const standardBends = (): BoughtBend[] =>
  SOLD.flatMap(([od, radii]) =>
    radii.map((clr): BoughtBend => ({ id: `u-${od}-${clr}`, od: od * inch, wall: 0.065 * inch, clr: clr * inch, angle: 180, legs: [6 * inch, 6 * inch] })),
  )
/** The bend to add when someone says they can get a size that is not on the list. */
export const uBend = (od: number, clr: number, wall: number | null): BoughtBend => ({ id: newId(), od, wall: wall ?? 0.065 * inch, clr, angle: 180, legs: [6 * inch, 6 * inch] })

export interface WeldSettings {
  /** Leave straights on the bends to save welds, or cut them from straight tube to save bends. */
  straights: 'legs' | 'tube'
  /** Left between two pieces cut from one bend, along the centerline, for the saw and for dressing the faces. */
  spare: number
}

/** Less than this is no straight at all. mm. */
const NONE = 0.5
/** A ring of tube shorter than this is a nuisance to cut and hold, so it stays on a bend even when saving bends. mm. */
const SHORT_RING = 25.4
/** A bend cut for its full angle keeps both legs. Degrees. */
const WHOLE = 0.5
const SAME_WALL = 0.15

/** Where one straight comes from. What neither neighbour covers is cut from straight tube. */
interface Cover {
  length: number
  /** On the leg of the bend before it, and on the leg of the bend after it. */
  prev: number
  next: number
}
/** One piece of arc. A bend with more angle than any bought bend becomes two or more. */
interface Arc {
  bend: number
  angle: number
  rot: number
}

export interface WeldPiece {
  /** Counting from 1 at end A. */
  number: number
  kind: 'bend' | 'straight'
  /** Which bend of the tube, from 0. */
  bend?: number
  /** Degrees. 0 for a straight. */
  angle: number
  /** Straight left on toward end A and toward end B. For a straight piece, `before` is its whole length. */
  before: number
  after: number
  /** Along the centerline. */
  length: number
  /** Turn from the bend before, degrees. Positive is clockwise looking from end A. */
  turn: number
  /** Which layout this is cut from, counting from 1. */
  layout?: number
}

export interface WeldPlan {
  /** Short name to write on the pieces, like `T3`. */
  code: string
  pieces: WeldPiece[]
  /** Distance of each weld from the drawn end A, along the centerline. */
  welds: number[]
}

/** One bought bend with the cuts to make in it. */
export interface Layout {
  kind: BoughtBend
  cuts: LayoutCut[]
  /** Degrees of bend left over. */
  left: number
  /** How many to cut like this. */
  count: number
}
export interface LayoutCut {
  /** What to write on it, one for each of the bends cut this way. */
  codes: string[]
  /** Degrees from the start of the bend. */
  from: number
  to: number
  /** Straight to keep on the leg at the start or the end of the bend. */
  legStart: number
  legEnd: number
}
export interface Purchase {
  kind: BoughtBend
  count: number
}

// ---- matching --------------------------------------------------------------------------------------------------------

export interface WeldMatch {
  clr: number
  /** Which bends of the tube, from 0. */
  bends: number[]
  /** Bought bends of this size and radius, largest angle first. Empty if there are none. */
  kinds: BoughtBend[]
}

/** Find bought bends for every bend in a tube: same tube size, and the radius it was drawn at. */
export function matchBends(list: BoughtBend[], od: number, wall: number | null, clrs: number[], freeform: boolean): WeldMatch[] {
  const out: WeldMatch[] = []
  clrs.forEach((clr, i) => {
    const near = list.filter((b) => fits(b, od) && Math.abs(b.clr - clr) <= clrSlack(b.clr, freeform)).sort((a, b) => Math.abs(a.clr - clr) - Math.abs(b.clr - clr))
    const same = near.filter((b) => Math.abs(b.clr - near[0]!.clr) < 0.05)
    const right = same.filter((b) => wall !== null && Math.abs(b.wall - wall) < SAME_WALL)
    const pool = right.length ? right : same.filter((b) => Math.abs(b.wall - same[0]!.wall) < SAME_WALL)
    const kinds = pool.sort((a, b) => b.angle - a.angle || Math.max(...b.legs) - Math.max(...a.legs))
    const known = out.find((m) => (kinds.length ? m.kinds[0]?.id === kinds[0]!.id : !m.kinds.length && Math.abs(m.clr - clr) < clrSlack(clr, freeform)))
    if (known) known.bends.push(i)
    else out.push({ clr: kinds[0]?.clr ?? clr, bends: [i], kinds })
  })
  return out
}

const inWords = (xs: (string | number)[]): string => (xs.length < 2 ? `${xs[0]}` : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

function matchChecks(list: BoughtBend[], od: number, wall: number | null, matches: WeldMatch[], freeform: boolean): Check[] {
  const out: Check[] = []
  const have = [...new Set(list.filter((b) => fits(b, od)).map((b) => b.clr))].sort((a, b) => a - b)
  if (matches.length && !have.length) return [{ level: 'fail', text: 'No bend on your list is {0:size} tube.', lengths: [od] }]
  for (const m of matches) {
    if (!m.kinds.length) {
      const near = [...have].sort((a, b) => Math.abs(a - m.clr) - Math.abs(b - m.clr)).slice(0, 4).sort((a, b) => a - b)
      const which = matches.length < 2 ? 'Drawn' : m.bends.length > 1 ? `Bends ${inWords(m.bends.map((i) => i + 1))} are drawn` : `Bend ${m.bends[0]! + 1} is drawn`
      out.push({
        level: 'fail',
        text: `${which} at ${freeform ? 'roughly {0}' : '{0:size}'} CLR, and no {1:size} bend on your list has that radius. ${near.length > 1 ? 'The nearest are' : 'The only one is'} ${inWords(near.map((_, i) => `{${i + 2}:size}`))}.`,
        lengths: [m.clr, od, ...near],
      })
    } else if (wall !== null && Math.abs(m.kinds[0]!.wall - wall) >= SAME_WALL)
      out.push({ level: 'warn', text: 'Drawn with a {0:wall} wall. The {1:size} CLR bends on your list are {2:wall}.', lengths: [wall, m.clr, m.kinds[0]!.wall] })
  }
  return out
}

// ---- which straights stay on the bends -------------------------------------------------------------------------------

type Side = 'none' | 'before' | 'after' | 'both'
const has = (s: Side, side: 'before' | 'after'): boolean => s === side || s === 'both'

/**
 * Decide which bend keeps which straight. A piece cut out of the middle of a bend has no straight on it, and one cut from
 * the end has it on one side only, so with n bends at most n of the n + 1 straights can stay on. Goes along the tube
 * keeping the cheapest way to have got to each choice.
 */
function chooseLegs(arcs: Arc[], straights: number[], kindsOf: BoughtBend[][], save: WeldSettings['straights']): Cover[] {
  // The longest straight a piece can keep, going by bends with enough angle for it. Both legs only if it is a whole bend.
  const one = arcs.map((a, i) => Math.max(0, ...kindsOf[i]!.filter((k) => k.angle >= a.angle - WHOLE).flatMap((k) => k.legs)))
  const two = arcs.map((a, i) => Math.max(0, ...kindsOf[i]!.filter((k) => Math.abs(k.angle - a.angle) <= WHOLE).map((k) => Math.min(...k.legs))))
  const sides = arcs.map((_, i): Side[] => ['none', 'before', 'after', ...(two[i] ? (['both'] as const) : [])])
  const leg = (i: number, s: Side): number => (s === 'both' ? two : one)[i]!
  const cover = (j: number, prev: Side | undefined, next: Side | undefined): Cover | undefined => {
    const length = straights[j]!
    const l = prev && has(prev, 'after') ? leg(j - 1, prev) : 0
    const r = next && has(next, 'before') ? leg(j, next) : 0
    if (!l && !r) return { length, prev: 0, next: 0 }
    // A leg that is not needed, or too short to do the job, is a leg wasted.
    if (length < NONE || length > l + r) return undefined
    if (l && r) {
      if (length <= Math.max(l, r)) return undefined
      const p = Math.min(l, Math.max(length - r, length / 2))
      return { length, prev: p, next: length - p }
    }
    return { length, prev: l ? length : 0, next: r ? length : 0 }
  }
  const cost = (c: Cover): number => {
    const kept = c.prev + c.next
    const apart = c.length >= NONE && kept < c.length - 1e-6
    // Fewest pieces first, or only avoid short rings. Then as little leg as possible, which leaves the longest straight off.
    return (apart ? (save === 'legs' ? 1000 : c.length < SHORT_RING ? 1000 : 0) : 0) + Number(c.prev > 0) + Number(c.next > 0) + kept / 1e4
  }
  interface Way {
    cost: number
    covers: Cover[]
  }
  let ways = new Map<Side | undefined, Way>([[undefined, { cost: 0, covers: [] }]])
  for (let i = 0; i <= arcs.length; i++) {
    const next = new Map<Side | undefined, Way>()
    for (const [from, way] of ways)
      for (const to of i < arcs.length ? sides[i]! : [undefined]) {
        const c = cover(i, from, to)
        if (!c) continue
        const total = way.cost + cost(c)
        const best = next.get(to)
        if (!best || total < best.cost - 1e-9) next.set(to, { cost: total, covers: [...way.covers, c] })
      }
    ways = next
  }
  return ways.get(undefined)!.covers
}

// ---- fitting pieces on to bends ----------------------------------------------------------------------------------------

interface Item {
  job: Job
  /** Index into the job's arcs. */
  arc: number
  angle: number
  before: number
  after: number
}
interface Bin {
  kind: BoughtBend
  items: Item[]
}
const legsOf = (i: Item): number[] => [i.before, i.after].filter((l) => l > 0)

/** Whether these pieces all come out of one bend. */
function holds(kind: BoughtBend, items: Item[], spare: number): boolean {
  const legs = items.flatMap(legsOf).sort((a, b) => b - a)
  if (legs.length > 2) return false
  const slots = [...kind.legs].sort((a, b) => b - a)
  if (legs.some((l, i) => l > slots[i]! + 1e-6)) return false
  if (items.some((i) => legsOf(i).length === 2) && (items.length > 1 || Math.abs(items[0]!.angle - kind.angle) > WHOLE)) return false
  const gap = spare / kind.clr / DEG
  // A bend drawn as 90 degrees and bought as 90 has to count as fitting.
  return items.reduce((n, i) => n + i.angle, 0) + gap * (items.length - 1) <= kind.angle + (items.length > 1 ? 1e-6 : WHOLE)
}

const SEARCH_STEPS = 20_000
/** Fit pieces on to as few bends as possible: largest first on to the fullest that has room, then look for one fewer. */
function packBends(items: Item[], kind: BoughtBend, spare: number): Item[][] {
  const order = [...items].sort((a, b) => b.angle - a.angle || legsOf(b).length - legsOf(a).length)
  const total = (b: Item[]): number => b.reduce((n, i) => n + i.angle, 0)
  let best: Item[][] = []
  for (const i of order) {
    const into = best.filter((b) => holds(kind, [...b, i], spare)).sort((a, b) => total(b) - total(a))[0]
    if (into) into.push(i)
    else best.push([i])
  }
  const gap = spare / kind.clr / DEG
  const least = Math.max(Math.ceil((total(items) + gap * items.length) / (kind.angle + gap) - 1e-6), Math.ceil(items.reduce((n, i) => n + legsOf(i).length, 0) / 2))
  let steps = SEARCH_STEPS
  const tryWith = (count: number): Item[][] | undefined => {
    const bins: Item[][] = Array.from({ length: count }, () => [])
    const place = (k: number): boolean => {
      if (k === order.length) return true
      const seen = new Set<string>()
      for (const b of bins) {
        if (steps-- < 0) return false
        // Two bends with the same room left are the same choice.
        const key = `${total(b).toFixed(2)}|${b.length}|${b.flatMap(legsOf).map((l) => l.toFixed(1)).sort().join()}`
        if (seen.has(key) || !holds(kind, [...b, order[k]!], spare)) continue
        seen.add(key)
        b.push(order[k]!)
        if (place(k + 1)) return true
        b.pop()
      }
      return false
    }
    return place(0) ? bins : undefined
  }
  while (best.length > least) {
    const better = tryWith(best.length - 1)
    if (!better) break
    best = better
  }
  return best
}

// ---- putting it together ---------------------------------------------------------------------------------------------

export interface WeldInput {
  id: string
  code: string
  path: TubePath
  od: number
  wall: number | null
  longA: number
  longB: number
  matches: WeldMatch[]
  freeform: boolean
  skipped: boolean
}
interface Job {
  input: WeldInput
  arcs: Arc[]
  kinds: BoughtBend[][]
  covers: Cover[]
  layouts: number[]
}

/** How the ends of a tube are measured when nothing is bent: no spare length, and marks do not apply. */
export function plainPlan(path: TubePath, longA: number, longB: number): BendPlan {
  const finished = pathLength(path) + longA + longB
  let at = longA
  let clock = 0
  const steps = path.bends.map((b, i) => {
    at += path.straights[i]!
    clock += b.rot
    const angle = b.angle / DEG
    const step = { start: at, mark: at, rotate: b.rot / DEG, clock: (((clock / DEG) % 360) + 360) % 360, angle, bendTo: angle, clr: b.clr, die: undefined }
    at += b.clr * b.angle
    return step
  })
  return { fromB: false, finished, extraStart: 0, extraTail: 0, cut: finished, steps, checks: [] }
}

function makeJob(input: WeldInput, settings: WeldSettings): Job | undefined {
  const { path, matches } = input
  const kindsFor = path.bends.map((_, i) => matches.find((m) => m.bends.includes(i))!.kinds)
  if (kindsFor.some((k) => !k.length)) return undefined
  const arcs: Arc[] = []
  const kinds: BoughtBend[][] = []
  const straights = [path.straights[0]!]
  path.bends.forEach((b, i) => {
    const angle = b.angle / DEG
    const most = kindsFor[i]![0]!.angle
    const n = Math.max(1, Math.ceil((angle - WHOLE) / most))
    for (let k = 0; k < n; k++) {
      arcs.push({ bend: i, angle: angle / n, rot: k ? 0 : b.rot })
      kinds.push(kindsFor[i]!)
      straights.push(k < n - 1 ? 0 : path.straights[i + 1]!)
    }
  })
  straights[0]! += input.longA
  straights[arcs.length]! += input.longB
  return { input, arcs, kinds, covers: chooseLegs(arcs, straights.map((s) => Math.max(0, s)), kinds, settings.straights), layouts: [] }
}

/** Number the pieces of one tube from end A. */
function piecesOf(job: Job): { pieces: WeldPiece[]; welds: number[]; ofArc: number[] } {
  const pieces: WeldPiece[] = []
  const welds: number[] = []
  const ofArc: number[] = []
  let at = -job.input.longA
  const add = (p: Omit<WeldPiece, 'number'>): void => {
    if (pieces.length) welds.push(at)
    pieces.push({ ...p, number: pieces.length + 1 })
    at += p.length
  }
  job.covers.forEach((c, j) => {
    const apart = c.length - c.prev - c.next
    if (apart >= NONE) add({ kind: 'straight', angle: 0, before: apart, after: 0, length: apart, turn: 0 })
    const a = job.arcs[j]
    if (!a) return
    const after = job.covers[j + 1]!.prev
    ofArc.push(pieces.length + 1)
    const clr = job.input.path.bends[a.bend]!.clr
    add({ kind: 'bend', bend: a.bend, angle: a.angle, before: c.next, after, length: c.next + clr * a.angle * DEG + after, turn: a.rot / DEG, layout: job.layouts[j] })
  })
  return { pieces, welds, ofArc }
}

export interface WeldResult {
  plans: Map<string, WeldPlan>
  layouts: Layout[]
  buy: Purchase[]
}

/** Cut every tube into pieces, and work out the bends to buy and how to cut them. */
export function planWelds(inputs: WeldInput[], settings: WeldSettings): WeldResult {
  const jobs = inputs.map((i) => ({ input: i, job: makeJob(i, settings) }))
  const making = jobs.flatMap(({ input, job }) => (job && !input.skipped ? [job] : []))

  // Pieces that can come from the same bends are packed together, whichever tube they are for.
  const pools = new Map<string, { kinds: BoughtBend[]; items: Item[] }>()
  for (const job of making)
    job.arcs.forEach((a, i) => {
      const kinds = job.kinds[i]!
      const item: Item = { job, arc: i, angle: a.angle, before: job.covers[i]!.next, after: job.covers[i + 1]!.prev }
      const kind = kinds.find((k) => holds(k, [item], settings.spare))!
      const pool = pools.get(kind.id) ?? { kinds, items: [] }
      pools.set(kind.id, pool)
      pool.items.push(item)
    })
  const bins: Bin[] = []
  for (const [id, { kinds, items }] of pools) {
    const kind = kinds.find((k) => k.id === id)!
    for (const b of packBends(items, kind, settings.spare)) {
      // A leg nobody asked for is free, so use it if it saves a weld.
      if (settings.straights === 'tube')
        for (const i of b) {
          const [c0, c1] = [i.job.covers[i.arc]!, i.job.covers[i.arc + 1]!]
          for (const side of ['before', 'after'] as const) {
            const c = side === 'before' ? c0 : c1
            if (i.before || i.after || c.prev || c.next || c.length < NONE) continue
            i[side] = c.length
            if (holds(kind, b, settings.spare)) c[side === 'before' ? 'next' : 'prev'] = c.length
            else i[side] = 0
          }
        }
      const smallest = [...kinds].sort((x, y) => x.angle - y.angle).find((k) => holds(k, b, settings.spare)) ?? kind
      bins.push({ kind: smallest, items: b })
    }
  }

  const numbered = new Map(making.map((j) => [j, piecesOf(j)]))
  const layouts: Layout[] = []
  bins.sort((a, b) => a.kind.od - b.kind.od || a.kind.clr - b.kind.clr || b.kind.angle - a.kind.angle)
  for (const { kind, items } of bins) {
    const { cuts, left } = arrange(kind, items, settings.spare)
    // Bends cut the same way are listed once, with how many to make.
    const alike = (a: number[], b: number[]): boolean => a.every((v, i) => Math.abs(v - b[i]!) < 0.15)
    const numbers = (c: Omit<LayoutCut, 'codes'>): number[] => [c.from, c.to, c.legStart, c.legEnd]
    let n = layouts.findIndex((l) => l.kind.id === kind.id && l.cuts.length === cuts.length && l.cuts.every((c, k) => alike(numbers(c), numbers(cuts[k]!))))
    if (n < 0) n = layouts.push({ kind, cuts: cuts.map(({ item: _, ...c }) => ({ ...c, codes: [] })), left, count: 0 }) - 1
    layouts[n]!.count++
    cuts.forEach((c, k) => {
      layouts[n]!.cuts[k]!.codes.push(`${c.item.job.input.code}-${numbered.get(c.item.job)!.ofArc[c.item.arc]}`)
      c.item.job.layouts[c.item.arc] = n + 1
    })
  }

  const buy: Purchase[] = []
  for (const l of layouts) {
    const p = buy.find((b) => b.kind.id === l.kind.id)
    if (p) p.count += l.count
    else buy.push({ kind: l.kind, count: l.count })
  }
  const plans = new Map(
    jobs.flatMap(({ input, job }) => {
      if (!job) return []
      const { pieces, welds } = piecesOf(job)
      return [[input.id, { code: input.code, pieces, welds }] as const]
    }),
  )
  return { plans, layouts, buy }
}

/** Put the pieces in order along the bend: one with a leg at each end, and the rest between them. */
function arrange(kind: BoughtBend, items: Item[], spare: number): { cuts: (Omit<LayoutCut, 'codes'> & { item: Item })[]; left: number } {
  const gap = spare / kind.clr / DEG
  // Mirror-image tubes differ in the last decimal place, which must not change the order.
  const order = [...items].sort((a, b) => Math.round((b.angle - a.angle) * 20) || a.before + a.after - b.before - b.after)
  const legged = order.filter((i) => legsOf(i).length === 1).sort((a, b) => Math.round((legsOf(b)[0]! - legsOf(a)[0]!) * 10))
  // The longer straight goes on the longer leg.
  if (kind.legs[0] < kind.legs[1]) legged.reverse()
  let first: Item | undefined = legged[0]
  let last: Item | undefined = legged[1]
  if (first && !last && legsOf(first)[0]! > kind.legs[0]) [first, last] = [undefined, first]
  const both = order.find((i) => legsOf(i).length === 2)
  if (both) {
    const flip = both.before > kind.legs[0] || both.after > kind.legs[1]
    return { cuts: [{ item: both, from: 0, to: kind.angle, legStart: flip ? both.after : both.before, legEnd: flip ? both.before : both.after }], left: 0 }
  }
  const middle = order.filter((i) => i !== first && i !== last)
  let pos = 0
  const cuts = [...(first ? [first] : []), ...middle].map((item) => {
    const cut = { item, from: pos, to: Math.min(kind.angle, pos + item.angle), legStart: item === first ? legsOf(item)[0]! : 0, legEnd: 0 }
    pos = cut.to + gap
    return cut
  })
  if (last) cuts.push({ item: last, from: Math.max(0, kind.angle - last.angle), to: kind.angle, legStart: 0, legEnd: legsOf(last)[0]! })
  const used = items.reduce((n, i) => n + i.angle, 0) + gap * (items.length - 1)
  return { cuts, left: Math.max(0, kind.angle - used) }
}

// ---- what to look out for --------------------------------------------------------------------------------------------

export function weldChecks(input: WeldInput, plan: WeldPlan | undefined, list: BoughtBend[]): Check[] {
  const { path, od, wall, matches, freeform } = input
  const out = matchChecks(list, od, wall, matches, freeform)
  path.straights.forEach((s, i) => {
    if (s < -NONE)
      out.push({
        level: 'fail',
        text: i && i < path.bends.length ? `Bends ${i} and ${i + 1} overlap by {0}.` : `The ${i ? 'last' : 'first'} bend runs {0} past the end of the tube.`,
        lengths: [-s],
      })
  })
  for (const p of plan?.pieces ?? []) {
    if (p.kind === 'straight' && p.length < SHORT_RING / 2 && plan!.pieces.length > 1)
      out.push({ level: 'warn', text: `Piece ${p.number} is a ring only {0} long, which is hard to cut and hold.`, lengths: [p.length] })
    const inside = p.kind === 'bend' ? (path.bends[p.bend!]!.clr - od / 2) * p.angle * DEG + p.before + p.after : Infinity
    if (inside < SHORT_RING / 4) out.push({ level: 'warn', text: `Piece ${p.number} is only {0} long on the inside of the bend, so there is little to hold while you weld it.`, lengths: [inside] })
  }
  return out
}

/** Distance along the outside and inside of a bend for an angle in degrees. This is what a tape laid on the tube reads. */
export const outsideArc = (k: { clr: number; od: number }, deg: number): number => (k.clr + k.od / 2) * deg * DEG
export const insideArc = (k: { clr: number; od: number }, deg: number): number => (k.clr - k.od / 2) * deg * DEG

/** The middle of each piece, and which way is out from the bend there, for numbering them on a picture. */
export function pieceSpots(segs: Seg[], plan: WeldPlan, longA: number): { number: number; p: V3; d: V3; out?: V3 }[] {
  let s = -longA
  return plan.pieces.map((x) => {
    // On a bend with a leg, the middle of the bend itself is the clearer place.
    const f = along(segs, x.kind === 'bend' ? s + x.before + (x.length - x.before - x.after) / 2 : s + x.length / 2)
    s += x.length
    return { number: x.number, p: f.p, d: f.d, out: f.seg.kind === 'arc' ? unit(sub(f.p, f.seg.c)) : undefined }
  })
}
