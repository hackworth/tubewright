import { degrees } from './format'
import { bendClocks, type TubePath } from './path'
import { arcUsed, type Bender, bendTo, type Die, fits, type RadiusGroup } from './tooling'
import { DEG } from './vec'

export type Level = 'fail' | 'warn' | 'info'
export interface Check {
  level: Level
  text: string
  /** Lengths mentioned in the text, in mm, filled in where it says {0}, {1}, so the units can follow the display. */
  lengths?: number[]
}

export interface BendStep {
  /** From the end the stock is measured from to the start of the bend. */
  start: number
  /** Where to put the mark, once the die's mark offset is included. */
  mark: number
  /** Turn from the previous bend, degrees. Positive is clockwise looking down the tube from the measuring end. */
  rotate: number
  /** Total turn from the first bend, 0 to 360. */
  clock: number
  /** Finished angle, degrees. */
  angle: number
  /** What to bend to, allowing for springback. */
  bendTo: number
  /** Radius and die for this bend. No die means the rack has none that matches. */
  clr: number
  die: Die | undefined
}

export interface BendPlan {
  /** Measure from end B instead of end A. */
  fromB: boolean
  /** Finished length along the tube, long point to long point. */
  finished: number
  /** Extra length at the measuring end and at the far end, cut off after bending. */
  extraStart: number
  extraTail: number
  /** What to cut from stock. */
  cut: number
  steps: BendStep[]
  checks: Check[]
}

export interface PlanInput {
  /** Already refitted to the dies, or as drawn when a die is missing. */
  path: TubePath
  od: number
  wall: number | null
  /** How far the long point of each end's cut runs past the drawn end. */
  longA: number
  longB: number
  /** One for each bend from end A, or undefined if any bend has none. */
  dies: Die[] | undefined
  /** The bends by radius, to say which one has no die. */
  radii?: RadiusGroup[]
  bender: Bender | undefined
  /** The bends were drawn as freeform curves, so their radii are approximate. */
  freeform?: boolean
}

/**
 * Tubes near this limit tend to need a mandrel. It is (OD / wall) / (CLR / OD), and 5.7 is where the no-mandrel wall
 * limits that Rogue Fabrication publishes for 1.75 inch carbon steel fall, at both 4.5 and 6 inch CLR.
 */
const KINK_LIMIT = 5.7
/** Tube drawn at 0.156 is the same stock as a 5/32 limit. mm. */
const WALL_SLACK = 0.1
/** Short of the clamp or follow bar by less than 1/32 inch is not short. Nobody can mark tube that closely. mm. */
const SHORT_SLACK = 0.8
const missing = (need: number, have: number): number => (need - have > SHORT_SLACK ? need - have : 0)

interface OneWay extends BendPlan {
  /** Places between two bends that are too short to clamp. */
  tight: number
}

function planOneWay(input: PlanInput, fromB: boolean): OneWay {
  const { path, longA, longB } = input
  const flip = <T,>(xs: T[]): T[] => (fromB ? [...xs].reverse() : [...xs])
  const straights = flip(path.straights)
  const bends = flip(path.bends)
  const dies = input.dies && flip(input.dies)
  const n = bends.length
  // Turning the tube round flips neither the size nor the sign of the turn between two bends.
  const turns = fromB ? [0, ...path.bends.slice(1).map((b) => b.rot).reverse()] : path.bends.map((b) => b.rot)
  straights[0]! += fromB ? longB : longA
  straights[n]! += fromB ? longA : longB

  const checks: Check[] = []
  const arc = bends.map((b, i) => arcUsed({ clr: b.clr, stretch: dies?.[i]!.stretch ?? 0 }, b.angle))
  const finished = straights.reduce((a, b) => a + b, 0) + arc.reduce((a, b) => a + b, 0)

  let extraStart = 0
  let extraTail = 0
  if (n && dies) {
    extraStart = missing(dies[0]!.grip, straights[0]!)
    // Every bend needs tube behind it for the follow bar, and a later bend has not been made yet, so it still counts.
    let behind = 0
    for (let i = n - 1; i >= 0; i--) {
      behind += straights[i + 1]!
      extraTail = Math.max(extraTail, missing(dies[i]!.tail, behind))
      behind += arc[i]!
    }
    if (extraStart > 0.05)
      checks.push({
        level: 'warn',
        text: `Too short to clamp at end ${fromB ? 'B' : 'A'}. The cut length includes {0} extra to trim off after bending.`,
        lengths: [extraStart],
      })
    if (extraTail > 0.05)
      checks.push({
        level: 'warn',
        text: `Too short for the follow bar at end ${fromB ? 'A' : 'B'}. The cut length includes {0} extra to trim off after bending.`,
        lengths: [extraTail],
      })
  }
  const tight = dies ? checkBends(checks, input, bends, flip(path.straights), dies) : 0

  let clock = 0
  let pos = extraStart
  const steps = bends.map((b, i): BendStep => {
    pos += straights[i]!
    clock += turns[i]!
    const angle = b.angle / DEG
    const die = dies?.[i]
    const step: BendStep = {
      start: pos,
      mark: pos + (die?.markOffset ?? 0),
      rotate: turns[i]! / DEG,
      clock: (((clock / DEG) % 360) + 360) % 360,
      angle,
      bendTo: die ? bendTo(die, angle) : angle,
      clr: b.clr,
      die,
    }
    pos += arc[i]!
    return step
  })
  return { fromB, finished, extraStart, extraTail, cut: finished + extraStart + extraTail, steps, checks, tight }
}

/**
 * What the dies cannot do, with bends numbered the way the sheet numbers them. Everything is in the order the bends are
 * made. Returns how many places between bends are too short to clamp.
 */
function checkBends(checks: Check[], { wall, od }: PlanInput, bends: TubePath['bends'], straights: number[], dies: Die[]): number {
  const several = new Set(dies).size > 1
  const name = (d: Die): string => (several ? `The ${d.name} die` : 'This die')
  const n = bends.length
  bends.forEach((bend, i) => {
    const die = dies[i]!
    const deg = bend.angle / DEG
    if (deg > die.maxAngle + 0.05) checks.push({ level: 'fail', text: `Bend ${i + 1} is ${degrees(deg)}. ${name(die)} stops at ${die.maxAngle}°.` })
    else if (!die.finishedAngle) {
      const need = bendTo(die, deg)
      if (need > die.maxAngle + 0.05)
        checks.push({
          level: 'warn',
          text: `Bend ${i + 1} needs ${degrees(need)} to allow for springback. ${name(die)} stops at ${die.maxAngle}°.`,
        })
    }
  })
  let tight = 0
  straights.forEach((s, i) => {
    if (i === 0 || i === n) {
      if (s < -0.05)
        checks.push({
          level: 'fail',
          text: `A {0:size} radius does not fit: ${i ? 'the last' : 'the first'} bend runs {1} past the end of the tube.`,
          lengths: [bends[i ? n - 1 : 0]!.clr, -s],
        })
      return
    }
    // The clamp holds the tube ahead of the bend being made, which is the one after this straight.
    const die = dies[i]!
    const [r, q] = [bends[i - 1]!.clr, die.clr]
    if (s < -0.05)
      checks.push(
        Math.abs(r - q) > 0.05
          ? { level: 'fail', text: `Radii of {0:size} and {1:size} do not fit: bends ${i} and ${i + 1} overlap by {2}.`, lengths: [r, q, -s] }
          : { level: 'fail', text: `A {0:size} radius does not fit: bends ${i} and ${i + 1} overlap by {1}.`, lengths: [q, -s] },
      )
    else if (missing(die.grip, s)) {
      tight++
      const lengths = [Math.max(0, s), die.grip]
      checks.push(
        die.estimated?.includes('grip')
          ? {
              level: 'warn',
              text: `Only {0} between bends ${i} and ${i + 1}. ${name(die)} needs roughly {1} to clamp, but that is an estimate, so measure yours.`,
              lengths,
            }
          : { level: 'fail', text: `Only {0} between bends ${i} and ${i + 1}. ${name(die)} needs {1} to clamp.`, lengths },
      )
    }
  })
  for (const die of new Set(dies)) {
    const which = several ? `the ${die.name} die` : 'this die'
    if (wall && die.wallMax && wall > die.wallMax + WALL_SLACK)
      checks.push({ level: 'fail', text: `Wall is {0:wall}. The maker rates ${which} for {1:wall} at most.`, lengths: [wall, die.wallMax] })
    if (wall && die.wallMin) {
      if (wall < die.wallMin - WALL_SLACK)
        checks.push({
          level: 'warn',
          text: `Wall is {0:wall}. The maker rates ${which} for {1:wall} or thicker without a mandrel, so it may kink or flatten.`,
          lengths: [wall, die.wallMin],
        })
    } else if (wall && od / wall / (die.clr / od) > KINK_LIMIT)
      checks.push({
        level: 'warn',
        text: 'Thin wall for this radius ({0:wall} wall at {1:size} CLR). It may kink without a mandrel, so try a test piece.',
        lengths: [wall, die.clr],
      })
  }
  return tight
}

const inWords = (xs: (string | number)[]): string => (xs.length < 2 ? `${xs[0]}` : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/** Why the rack cannot make this tube. The design has to follow the tooling, so this names what there is to design to. */
function noDie({ od, bender, freeform, radii = [] }: PlanInput): Check[] {
  const own = [...new Set((bender?.dies ?? []).filter((d) => fits(d, od)).map((d) => d.clr))].sort((a, b) => a - b)
  if (!own.length) return [{ level: 'fail', text: 'No die in the rack fits {0:size} tube.', lengths: [od] }]
  return radii
    .filter((g) => !g.die)
    .map((g) => {
      // Only the nearest few, so the message stays readable with a full rack.
      const near = [...own].sort((a, b) => Math.abs(a - g.clr) - Math.abs(b - g.clr)).slice(0, 4).sort((a, b) => a - b)
      const which = radii.length < 2 ? 'Drawn' : g.bends.length > 1 ? `Bends ${inWords(g.bends.map((i) => i + 1))} are drawn` : `Bend ${g.bends[0]! + 1} is drawn`
      return {
        level: 'fail',
        text: `${which} at ${freeform ? 'roughly {0}' : '{0:size}'} CLR, and you have no {1:size} die with that radius. ${near.length < own.length ? 'Your nearest are' : near.length > 1 ? 'You have' : 'You only have'} ${inWords(near.map((_, i) => `{${i + 2}:size}`))}.`,
        lengths: [g.clr, od, ...near],
      }
    })
}

/** Marks, angles and rotations for a tube, plus everything about it that this bender and its dies cannot do. */
export function planBends(input: PlanInput): BendPlan {
  const { path, od, dies, bender } = input
  const a = planOneWay(input, false)
  if (!path.bends.length) return a
  const b = planOneWay(input, true)
  // Start from the end that leaves room to clamp between bends, and then from the one that wastes less tube.
  const waste = (p: BendPlan): number => p.extraStart + p.extraTail
  const plan = b.tight < a.tight || (b.tight === a.tight && waste(b) < waste(a) - 0.05) ? b : a
  if (bender && od > bender.maxOd + 0.3)
    plan.checks.push({ level: 'fail', text: `Too big for ${bender.name}, which takes up to {0:size}.`, lengths: [bender.maxOd] })
  if (!dies) plan.checks.push(...noDie(input))
  return plan
}

/** Where the notch at each end sits relative to the plane of the nearest bend, degrees from the reference line. */
export function nearestBendClock(path: TubePath, end: 'a' | 'b'): number | undefined {
  const c = bendClocks(path)
  const v = end === 'a' ? c[0] : c[c.length - 1]
  return v === undefined ? undefined : (((v / DEG) % 360) + 360) % 360
}
