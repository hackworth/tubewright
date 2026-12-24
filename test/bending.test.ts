import { describe, expect, test } from 'vitest'
import { planBends as plan, type PlanInput } from '../src/core/bending'
import { endFrame, nodes, pathLength, refit, reversePath, segments, type TubePath } from '../src/core/path'
import { nest } from '../src/core/nest'
import { defaultSettings, derive, looksImperial, samePart } from '../src/core/project'
import { bendTo, type Die, starterTooling, stretchFromTest } from '../src/core/tooling'
import { dist, dot, type V3 } from '../src/core/vec'
import { DEG, load } from './helpers'

const die = (over: Partial<Die> = {}): Die => ({
  id: 'd', name: 'Test die', od: 40, clr: 120, maxAngle: 120, grip: 60, tail: 100, markOffset: 0, stretch: 0, spring: [], tested: true, ...over,
})
type OneDie = Omit<PlanInput, 'dies'> & { die: Die | undefined }
const planBends = ({ die: d, ...i }: OneDie) => plan({ ...i, dies: d && i.path.bends.map(() => d) })
const path: TubePath = {
  origin: [10, 20, 30],
  dir: [1, 0, 0],
  normal: [0, 1, 0],
  straights: [200, 150, 300],
  bends: [
    { angle: 90 * DEG, rot: 0, clr: 120 },
    { angle: 45 * DEG, rot: 30 * DEG, clr: 120 },
  ],
}
const input = { path, od: 40, wall: 3, longA: 0, longB: 0, die: die(), bender: undefined }

describe('paths', () => {
  test('the first bend turns toward the reference line', () => {
    const e = endFrame(segments({ ...path, straights: [200, 0], bends: [path.bends[0]!] }))
    expect(dist(e.d, [0, 1, 0])).toBeLessThan(1e-9)
    expect(dist(e.p, [330, 140, 30])).toBeLessThan(1e-9)
    // The inside of the bend is still facing the same side of the tube.
    expect(dist(e.u, [-1, 0, 0])).toBeLessThan(1e-9)
  })

  test('positive rotation is clockwise looking down the tube from end A', () => {
    // Travelling along +X with the first bend toward +Y, clockwise as seen from behind is +Y toward +Z... of a
    // right-handed screw, so after a 90 degree turn the next bend heads along +Z.
    const p: TubePath = {
      origin: [0, 0, 0], dir: [1, 0, 0], normal: [0, 1, 0], straights: [100, 100, 100],
      bends: [{ angle: 1e-9, rot: 0, clr: 100 }, { angle: 90 * DEG, rot: 90 * DEG, clr: 100 }],
    }
    expect(dist(endFrame(segments(p)).d, [0, 0, 1])).toBeLessThan(1e-6)
  })

  test('reversing twice gets back to the start, and reversing once traces the same tube', () => {
    const r = reversePath(path)
    const a = nodes(path)
    const b = nodes(r).reverse()
    a.forEach((p, i) => expect(dist(p, b[i]!)).toBeLessThan(1e-6))
    const rr = reversePath(r)
    expect(dist(rr.origin, path.origin)).toBeLessThan(1e-6)
    rr.bends.forEach((x, i) => expect(x.rot).toBeCloseTo(path.bends[i]!.rot, 9))
  })

  test('changing the radius keeps the ends and corner points where they were', () => {
    const q = refit(path, 90)
    nodes(path).forEach((p, i) => expect(dist(p, nodes(q)[i]!)).toBeLessThan(1e-6))
    expect(pathLength(q)).not.toBeCloseTo(pathLength(path), 0)
  })
})

describe('bend plan', () => {
  test('the marks and angles rebuild the tube that was drawn', () => {
    const { tubes } = load('test/fixtures/three-plane.step')
    const t = tubes[0]!
    const plan = planBends({ path: t.path, od: t.od, wall: t.wall, longA: 0, longB: 0, die: die({ od: t.od, clr: 114.3, grip: 0, tail: 0 }), bender: undefined })
    expect(plan.fromB).toBe(false)
    // Bend a straight stick using only what the sheet says.
    let at = 0
    const bends = plan.steps.map((s) => {
      const straight = s.start - at
      at = s.start + 114.3 * s.angle * DEG
      return { straight, angle: s.angle * DEG, rot: s.rotate * DEG, clr: 114.3 }
    })
    const built: TubePath = {
      origin: t.path.origin, dir: t.path.dir, normal: t.path.normal,
      straights: [...bends.map((b) => b.straight), plan.cut - at], bends,
    }
    expect(dist(endFrame(segments(built)).p, endFrame(segments(t.path)).p)).toBeLessThan(0.01)
  })

  test('the sheet from end B describes the same tube as the sheet from end A', () => {
    // A long follow bar makes the short end A the wrong place for the tail.
    const long = { ...path, straights: [400, 150, 80] }
    const plan = planBends({ ...input, path: long, die: die({ grip: 60, tail: 300 }) })
    expect(plan.fromB).toBe(true)
    expect(plan.extraStart + plan.extraTail).toBe(0)
    const r = reversePath(long)
    expect(plan.steps.map((s) => s.angle)).toEqual(r.bends.map((b) => b.angle / DEG))
    expect(plan.steps[1]!.rotate).toBeCloseTo(r.bends[1]!.rot / DEG, 9)
    expect(plan.steps[0]!.start).toBeCloseTo(80)
  })

  test('adds tube to clamp on to, and says to trim it', () => {
    const plan = planBends({ ...input, path: { ...path, straights: [20, 150, 300] }, die: die({ tail: 0 }) })
    expect(plan.extraStart + plan.extraTail).toBe(plan.fromB ? 0 : 40)
    const both = planBends({ ...input, path: { ...path, straights: [20, 150, 20] } })
    expect(both.cut - both.finished).toBeCloseTo(both.extraStart + both.extraTail)
    expect(both.checks.filter((c) => c.level === 'warn')).toHaveLength(2)
  })

  test('counts the long point of each notch in the cut length', () => {
    const plain = planBends(input)
    const longer = planBends({ ...input, longA: 7, longB: -4 })
    expect(longer.cut - plain.cut).toBeCloseTo(3)
    expect(longer.steps[0]!.start - plain.steps[0]!.start).toBeCloseTo(plain.fromB ? -4 : 7)
  })

  test('puts the mark where the die wants it and shortens stretched bends', () => {
    const p = planBends({ ...input, die: die({ markOffset: 12, stretch: 5 }) })
    expect(p.steps[0]!.mark - p.steps[0]!.start).toBeCloseTo(12)
    expect(planBends(input).cut - p.cut).toBeCloseTo(120 * 135 * DEG * 0.05)
  })

  const fails = (over: Partial<Parameters<typeof planBends>[0]>): string[] =>
    planBends({ ...input, ...over }).checks.filter((c) => c.level === 'fail').map((c) => c.text)
  test('says why a tube cannot be bent', () => {
    expect(fails({})).toEqual([])
    expect(fails({ die: undefined })[0]).toMatch(/No die/)
    expect(fails({ die: die({ maxAngle: 80 }) })[0]).toMatch(/Bend 1 is 90°/)
    expect(fails({ die: die({ grip: 151 }) }).join()).toMatch(/between bends 1 and 2/)
    expect(fails({ path: refit(path, 250), die: die({ clr: 250 }) }).join()).toMatch(/overlap|past the end/)
    expect(fails({ bender: { id: 'x', name: 'Small', maxOd: 30, dies: [] } })[0]).toMatch(/Too big for Small/)
  })
})

describe('tooling', () => {
  test('springback passes through the test bends and scales past them', () => {
    const d = die({ spring: [{ set: 47, got: 45 }, { set: 94, got: 90 }] })
    expect(bendTo(d, 45)).toBeCloseTo(47)
    expect(bendTo(d, 67.5)).toBeCloseTo(70.5)
    expect(bendTo(d, 100)).toBeCloseTo((100 * 94) / 90)
    expect(bendTo(d, 0)).toBe(0)
    expect(bendTo(die(), 33)).toBe(33)
  })

  test('works stretch back out of a simulated test bend', () => {
    const [clr, od, angle, stretch, a, b] = [150, 40, 90, 4, 300, 250]
    const setback = (clr + od / 2) * Math.tan((angle * DEG) / 2)
    const cut = a - setback + (b - setback) + clr * angle * DEG * (1 - stretch / 100)
    expect(stretchFromTest({ cut, legA: a, legB: b, angle, od, clr })).toBeCloseTo(4)
  })
})

describe('whole project', () => {
  const { tubes } = load('public/demo-cage.step')
  const d = derive(tubes, {}, defaultSettings(), starterTooling())
  const byName = (n: string) => [...d.parts.values()].find((p) => p.name === n)!

  test('spots repeated parts and mirrored pairs', () => {
    expect(samePart(byName('Down bar left'), byName('Down bar right'))).toBe(false)
    for (const n of ['Down bar', 'Door bar', 'Rear brace', 'Sill'])
      expect([n, samePart(byName(`${n} left`), byName(`${n} right`), true)]).toEqual([n, true])
    expect(samePart(byName('Door bar left'), byName('Sill left'), true)).toBe(false)
    const posts = derive(load('test/fixtures/fused.step').tubes, {}, defaultSettings(), starterTooling())
    expect(posts.groups.map((g) => g.ids.length).sort()).toEqual([1, 2])
  })

  test('a tube left out is not cut, but its neighbours are still notched to it', () => {
    const hoop = byName('Main hoop')
    const auto = { mode: 'auto' as const, targets: [], offset: 0 }
    const r = derive(tubes, { [hoop.id]: { skip: true, a: auto, b: auto } }, defaultSettings(), starterTooling())
    expect(r.groups.flatMap((g) => g.ids)).not.toContain(hoop.id)
    expect(r.stock.flatMap((s) => s.bars.flatMap((b) => b.pieces.map((p) => p.label)))).not.toContain('Main hoop')
    for (const p of d.parts.values()) expect(r.parts.get(p.id)!.plan.cut).toBeCloseTo(p.plan.cut, 9)
  })

  test('tells inch frames from metric ones', () => {
    expect(looksImperial(tubes)).toBe(true)
    expect(looksImperial(load('test/fixtures/fused.step').tubes)).toBe(false)
  })

  test('nesting keeps every piece and never overfills a bar', () => {
    const pieces = [...d.parts.values()].map((p) => ({ label: p.name, length: p.plan.cut }))
    const { bars, tooLong } = nest(pieces, 6096, 3)
    expect(bars.flatMap((b) => b.pieces).length + tooLong.length).toBe(pieces.length)
    for (const b of bars) {
      expect(b.used).toBeLessThanOrEqual(6096)
      expect(b.used).toBeCloseTo(b.pieces.reduce((n, p) => n + p.length, 0) + 3 * (b.pieces.length - 1))
    }
    expect(nest([{ label: 'x', length: 7000 }], 6096, 3).tooLong).toHaveLength(1)
  })

  test('uses the notch drawn in CAD when there is one', () => {
    const cut = load('test/fixtures/cope-50-offset.step').tubes
    const r = derive(cut, {}, { ...defaultSettings(), edge: 'outside' }, starterTooling())
    const branch = [...r.parts.values()].find((p) => p.name === 'Branch')!
    const end = [branch.a, branch.b].find((e) => e.mode === 'drawn')!
    expect(end.saw!.angle).toBeCloseTo(40, 3)
    expect(end.saw!.offset).toBeCloseTo(6, 3)
    // Asking for the calculated notch instead has to give the same shape.
    const side = end === branch.a ? 'a' : 'b'
    const auto = { mode: 'auto' as const, targets: [], offset: 0 }
    const calc = derive(
      cut,
      { [branch.id]: { a: auto, b: auto, [side]: { mode: 'cope', targets: end.targets, offset: 0 } } },
      { ...defaultSettings(), edge: 'outside' },
      starterTooling(),
    ).parts.get(branch.id)![side]
    expect(calc.mode).toBe('cope')
    const steps = Array.from({ length: 36 }, (_, i) => i * 10)
    for (const i of steps.filter((i) => end.profile.t[i]! < -0.01)) expect(Math.abs(calc.profile.t[i]! - end.profile.t[i]!)).toBeLessThan(0.05)
  })

  test('can set aside the notches drawn in CAD', () => {
    const cut = load('test/fixtures/cope-90.step').tubes
    const modes = (cadNotches: boolean): string[] =>
      [...derive(cut, {}, { ...defaultSettings(), cadNotches }, starterTooling()).parts.values()].flatMap((p) => [p.a.mode, p.b.mode]).filter((m) => m !== 'square')
    expect(modes(true)).toEqual(['drawn'])
    expect(modes(false)).toEqual(['cope'])
  })

  test('plain tubes get the same notch wherever their ends stop inside the joint', () => {
    const cut = load('test/fixtures/cope-90.step').tubes
    const lengths = [-29, -22, 0, 22].map((past) => {
      const plain = cut.map((t) =>
        t.name === 'Branch' ? { ...t, drawn: { a: null, b: null }, path: { ...t.path, straights: [t.path.straights[0]! + past] } } : t,
      )
      const p = [...derive(plain, {}, defaultSettings(), starterTooling()).parts.values()].find((x) => x.name === 'Branch')!
      expect([p.a.mode, p.b.mode]).toContain('cope')
      return p.plan.cut
    })
    for (const l of lengths) expect(l).toBeCloseTo(lengths[0]!, 4)
  })

  test('reference line on a bent tube faces the inside of its first bend', () => {
    const p = byName('Main hoop')
    const arc = p.segs.find((s) => s.kind === 'arc')!
    const toCenter: V3 = arc.kind === 'arc' ? [arc.c[0] - arc.p[0], arc.c[1] - arc.p[1], arc.c[2] - arc.p[2]] : [0, 0, 0]
    expect(dot(arc.u, toCenter)).toBeCloseTo(152.4, 2)
  })
})
