import { describe, expect, test } from 'vitest'
import { endFrame, segments, type TubePath } from '../src/core/path'
import { defaultSettings, derive, type Derived, type Part, type Settings } from '../src/core/project'
import { starterTooling } from '../src/core/tooling'
import { add, cross, dist, mad, mul, rot, unit, type V3 } from '../src/core/vec'
import { type BoughtBend, insideArc, type Layout, matchBends, outsideArc, planWelds, standardBends, type WeldInput, type WeldSettings } from '../src/core/weld'
import { unzipSync } from 'fflate'
import { bundle } from '../src/out/bundle'
import { layoutDxf } from '../src/out/dxf'
import { packet } from '../src/out/sheets'
import { DEG, load } from './helpers'

const inch = 25.4
const header = load('public/demo-header.step').tubes
const run = (over: Partial<Settings> = {}, tubes = header, bends?: BoughtBend[]): Derived =>
  derive(tubes, {}, { ...defaultSettings(), method: 'weld', ...over }, { ...starterTooling(), bends })
const part = (d: Derived, name: string): Part => [...d.parts.values()].find((p) => p.name === name)!

/** Weld a tube up from its list of pieces and nothing else, and say where the far end lands. */
function weldUp(p: Part): { p: V3; d: V3 } {
  let at: V3 = mad(p.path.origin, p.path.dir, -p.a.profile.max)
  let d = p.path.dir
  let inside = p.path.normal
  for (const x of p.weld!.pieces) {
    at = mad(at, d, x.before)
    if (x.kind === 'straight') continue
    inside = unit(rot(inside, d, x.turn * DEG))
    const clr = p.path.bends[x.bend!]!.clr
    const c = mad(at, inside, clr)
    const k = unit(cross(d, inside))
    at = add(c, rot(mul(inside, -clr), k, x.angle * DEG))
    d = unit(rot(d, k, x.angle * DEG))
    inside = unit(rot(inside, k, x.angle * DEG))
    at = mad(at, d, x.after)
  }
  return { p: at, d }
}
const farEnd = (p: Part): V3 => {
  const e = endFrame(p.segs)
  return mad(e.p, e.d, p.b.profile.max)
}

/** Everything that would make a layout impossible to cut. */
function checkLayout(l: Layout, spare: number): void {
  const gap = spare / l.kind.clr / DEG
  l.cuts.forEach((c, i) => {
    expect(c.codes).toHaveLength(l.count)
    expect(c.from).toBeGreaterThanOrEqual(-1e-6)
    expect(c.to).toBeLessThanOrEqual(l.kind.angle + 1e-6)
    if (i) expect(c.from - l.cuts[i - 1]!.to).toBeGreaterThanOrEqual(gap - 1e-6)
    // Only a piece at the very end of the arc can keep a leg, and no more of it than there is.
    if (c.legStart) expect([c.from, c.legStart <= l.kind.legs[0] + 1e-6]).toEqual([0, true])
    if (c.legEnd) expect([Math.abs(c.to - l.kind.angle) < 1e-6, c.legEnd <= l.kind.legs[1] + 1e-6]).toEqual([true, true])
  })
}
/** Every bend piece is cut once, at the angle and with the straights its tube needs. */
function checkCuts(d: Derived): void {
  const cuts = new Map(d.layouts.flatMap((l) => l.cuts.flatMap((c) => c.codes.map((code) => [code, c] as const))))
  let n = 0
  for (const p of d.parts.values())
    for (const x of p.weld?.pieces ?? []) {
      if (x.kind !== 'bend' || p.skipped) continue
      n++
      const c = cuts.get(`${p.weld!.code}-${x.number}`)!
      expect(c.to - c.from).toBeCloseTo(x.angle, 1)
      expect([c.legStart, c.legEnd].sort((a, b) => a - b).map((v) => v.toFixed(2))).toEqual([x.before, x.after].sort((a, b) => a - b).map((v) => v.toFixed(2)))
    }
  expect(cuts.size).toBe(n)
}

describe('a header welded up from bought bends', () => {
  for (const straights of ['legs', 'tube'] as const)
    test(`the pieces put back together are the tube that was drawn (${straights})`, () => {
      const d = run({ straights })
      for (const p of d.parts.values()) {
        const end = weldUp(p)
        expect(dist(end.p, farEnd(p))).toBeLessThan(0.02)
        expect(dist(end.d, endFrame(p.segs).d)).toBeLessThan(1e-4)
        expect(p.weld!.pieces.reduce((n, x) => n + x.length, 0)).toBeCloseTo(p.plan.finished, 6)
        expect(p.weld!.welds).toHaveLength(p.weld!.pieces.length - 1)
        expect(p.checks.filter((c) => c.level === 'fail')).toEqual([])
      }
      d.layouts.forEach((l) => checkLayout(l, 6.35))
      checkCuts(d)
      expect(d.buy.reduce((n, b) => n + b.count, 0)).toBe(d.layouts.reduce((n, l) => n + l.count, 0))
    })

  test('keeping straights on the bends takes fewer welds, and cutting them separately never takes more bends', () => {
    const count = (d: Derived) => ({
      welds: [...d.parts.values()].reduce((n, p) => n + p.weld!.welds.length, 0),
      bends: d.buy.reduce((n, b) => n + b.count, 0),
    })
    const [legs, tube] = [count(run()), count(run({ straights: 'tube' }))]
    expect(legs.welds).toBeLessThanOrEqual(tube.welds)
    expect(tube.bends).toBeLessThanOrEqual(legs.bends)
  })

  test('mirror-image tubes are cut into the same pieces', () => {
    const d = run()
    const cut = (n: string): string[] => part(d, n).weld!.pieces.map((p) => p.length.toFixed(2))
    expect(cut('Primary 1')).toEqual(cut('Primary 4'))
    expect(cut('Primary 2')).toEqual(cut('Primary 3'))
  })

  test('bends that are cut the same way are listed once', () => {
    const path: TubePath = { origin: [0, 0, 0], dir: [1, 0, 0], normal: [0, 1, 0], straights: [50, 80, 50], bends: [{ angle: 80 * DEG, rot: 0, clr: 60 }, { angle: 80 * DEG, rot: 1, clr: 60 }] }
    const kinds: BoughtBend[] = [{ id: 'u', od: 40, wall: 1.6, clr: 60, angle: 180, legs: [150, 150] }]
    const input = (id: string): WeldInput => ({ id, code: id, path, od: 40, wall: 1.6, longA: 0, longB: 0, freeform: false, skipped: false, matches: matchBends(kinds, 40, 1.6, [60, 60], false) })
    const { layouts, buy } = planWelds([input('T1'), input('T2')], { straights: 'legs', spare: 6 })
    expect([layouts.length, layouts[0]!.count, buy[0]!.count]).toEqual([1, 2, 2])
    expect(new Set(layouts[0]!.cuts.flatMap((c) => c.codes)).size).toBe(4)
  })

  test('straight stock is only for what does not come off a bend', () => {
    const d = run()
    const straight = [...d.parts.values()].flatMap((p) => p.weld!.pieces.filter((x) => x.kind === 'straight'))
    expect(d.stock[0]!.total).toBeCloseTo(straight.reduce((n, x) => n + x.length, 0), 6)
  })

  test('a tube left out of the job needs no bends', () => {
    const all = run()
    const some = derive(header, { [header[0]!.id]: { skip: true, a: { mode: 'auto', targets: [], offset: 0 }, b: { mode: 'auto', targets: [], offset: 0 } } }, { ...defaultSettings(), method: 'weld' }, starterTooling())
    const pieces = (d: Derived): number => d.layouts.reduce((n, l) => n + l.count * l.cuts.length, 0)
    expect(pieces(some)).toBe(pieces(all) - 2)
    checkCuts(some)
  })

  test('bends that touch are welded straight to each other', () => {
    const d = run({}, load('test/fixtures/touching.step').tubes)
    const p = [...d.parts.values()][0]!
    expect(p.weld!.pieces.map((x) => x.kind)).toEqual(['bend', 'bend', 'straight'])
    expect(p.weld!.pieces[0]!.after).toBe(0)
    expect(dist(weldUp(p).p, farEnd(p))).toBeLessThan(0.02)
  })

  test('bending the same tubes is not affected', () => {
    const d = derive(header, {}, defaultSettings(), starterTooling())
    expect([d.buy, d.layouts, part(d, 'Primary 1').weld]).toEqual([[], [], undefined])
  })
})

describe('only bends on the list', () => {
  const only = (clr: number, over: Partial<BoughtBend> = {}): BoughtBend[] => [{ id: 'x', od: 1.625 * inch, wall: 0.065 * inch, clr: clr * inch, angle: 180, legs: [6 * inch, 6 * inch], ...over }]
  test('a radius nobody sells is a failure, not the nearest one', () => {
    const d = run({}, header, only(3))
    const p = part(d, 'Primary 1')
    expect(p.weld).toBeUndefined()
    expect(d.buy).toEqual([])
    expect(p.checks.find((c) => c.level === 'fail')!.text).toMatch(/no \{1:size\} bend on your list has that radius/)
  })
  test('a different wall is a warning', () => {
    const p = part(run({}, header, only(2.5, { wall: 0.049 * inch })), 'Primary 1')
    expect(p.weld).toBeDefined()
    expect(p.checks.some((c) => c.level === 'warn' && /wall/.test(c.text))).toBe(true)
  })
  test('the wall that was drawn is picked over one that was not', () => {
    const list = [...only(2.5, { id: 'thin', wall: 0.049 * inch }), ...only(2.5, { id: 'right' })]
    expect(matchBends(list, 1.625 * inch, 0.065 * inch, [2.5 * inch], false)[0]!.kinds.map((k) => k.id)).toEqual(['right'])
  })
})

describe('any tube, any bends', () => {
  // A small repeatable random number generator, so a failure can be run again.
  const random = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
  const od = 40
  const make = (r: () => number, id: string, kinds: BoughtBend[]): WeldInput => {
    const n = 1 + Math.floor(r() * 5)
    const path: TubePath = {
      origin: [0, 0, 0], dir: [1, 0, 0], normal: [0, 1, 0],
      straights: Array.from({ length: n + 1 }, () => (r() < 0.25 ? 0 : r() * 300)),
      bends: Array.from({ length: n }, (_, i) => ({ angle: (r() < 0.2 ? 90 : 4 + r() * 210) * DEG, rot: i ? (r() - 0.5) * 360 * DEG : 0, clr: 60 })),
    }
    return { id, code: id, path, od, wall: 1.6, longA: 0, longB: 0, freeform: false, skipped: false, matches: matchBends(kinds, od, 1.6, path.bends.map((b) => b.clr), false) }
  }
  const bend = (id: string, angle: number, a: number, b: number): BoughtBend => ({ id, od, wall: 1.6, clr: 60, angle, legs: [a, b] })
  const LISTS = {
    'U-bends': [bend('u', 180, 150, 150)],
    'a mix': [bend('u', 180, 100, 100), bend('l', 90, 150, 150), bend('s', 45, 80, 80)],
    'J-bends': [bend('j', 180, 150, 300), bend('l', 90, 100, 300)],
    'no legs': [bend('e', 90, 0, 0)],
  }
  for (const [name, kinds] of Object.entries(LISTS))
    test(name, () => {
      const r = random(7)
      for (let k = 0; k < 60; k++) {
        const settings: WeldSettings = { straights: k % 2 ? 'legs' : 'tube', spare: 6 }
        const inputs = Array.from({ length: 1 + Math.floor(r() * 6) }, (_, i) => make(r, `T${i + 1}`, kinds))
        const got = planWelds(inputs, settings)
        const cuts = new Map(got.layouts.flatMap((l) => l.cuts.flatMap((c) => c.codes.map((code) => [code, c] as const))))
        got.layouts.forEach((l) => checkLayout(l, settings.spare))
        let n = 0
        for (const i of inputs) {
          const plan = got.plans.get(i.id)!
          const drawn = i.path.straights.reduce((a, b) => a + b, 0) + i.path.bends.reduce((a, b) => a + b.angle * b.clr, 0)
          expect(Math.abs(plan.pieces.reduce((a, p) => a + p.length, 0) - drawn)).toBeLessThan(0.5 * i.path.straights.length)
          for (const p of plan.pieces) if (p.kind === 'bend') {
            n++
            const c = cuts.get(`${i.code}-${p.number}`)!
            expect(Math.abs(c.to - c.from - p.angle)).toBeLessThan(0.51)
            expect(Math.abs(c.legStart + c.legEnd - p.before - p.after)).toBeLessThan(0.4)
            expect(got.layouts[p.layout! - 1]!.cuts).toContain(c)
          }
        }
        expect(cuts.size).toBe(n)
      }
    })
})

test('cut marks follow the outside and inside of the bend', () => {
  const k = standardBends().find((b) => b.od === 1.75 * inch && b.clr === 3 * inch)!
  expect(outsideArc(k, 90) / inch).toBeCloseTo((3.875 * Math.PI) / 2, 6)
  expect(insideArc(k, 90) / inch).toBeCloseTo((2.125 * Math.PI) / 2, 6)
  expect(segments({ origin: [0, 0, 0], dir: [1, 0, 0], normal: [0, 1, 0], straights: [0, 0], bends: [{ angle: Math.PI / 2, rot: 0, clr: k.clr }] })[1]!.len / inch).toBeCloseTo((3 * Math.PI) / 2, 6)
})

describe('paper and files', () => {
  const settings: Settings = { ...defaultSettings(), method: 'weld' }
  const ctx = (derived: Derived, over: Partial<Settings> = {}) => ({ project: 'x', settings: { ...settings, ...over }, derived })
  /** One bend of 50 degrees with a leg, cut from the given bend. */
  const single = (kind: BoughtBend): Derived => {
    const path: TubePath = { origin: [0, 0, 0], dir: [1, 0, 0], normal: [0, 1, 0], straights: [70, 0], bends: [{ angle: 50 * DEG, rot: 0, clr: kind.clr }] }
    const { layouts, buy } = planWelds(
      [{ id: 'a', code: 'T1', path, od: kind.od, wall: kind.wall, longA: 0, longB: 0, freeform: false, skipped: false, matches: matchBends([kind], kind.od, kind.wall, [kind.clr], false) }],
      settings,
    )
    return { parts: new Map(), groups: [], joints: [], crossings: [], stock: [], layouts, buy }
  }

  test('layouts print at true size, on two sheets when one is too small', () => {
    const counts = new Map<number, number>()
    for (const paper of ['letter', 'a4'] as const)
      for (const kind of standardBends()) {
        const pages = packet(ctx(single(kind), { paper }), [], ['templates'])
        counts.set(pages.length, (counts.get(pages.length) ?? 0) + 1)
        for (const p of pages) {
          const shapes = p.items.flatMap((i) => (i.kind === 'poly' && i.closed && i.fill === 0.86 ? [i.pts] : []))
          expect(shapes).toHaveLength(1)
          const xs = shapes[0]!.map((q) => q[0])
          const ys = shapes[0]!.map((q) => q[1])
          expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(((pages.length === 1 ? 2 : 1) * (2 * kind.clr + kind.od)) / 2, 1)
          expect([Math.min(...xs) >= 6.9, Math.max(...xs) <= p.width - 6.9, Math.min(...ys) >= 34, Math.max(...ys) <= p.height - 14]).toEqual([true, true, true, true])
        }
      }
    expect([...counts.keys()].sort()).toEqual([0, 1, 2])
    // Only the really big ones are left without a drawing.
    expect(counts.get(0)! / 2).toBeLessThanOrEqual(3)
  })

  test('the packet and the zip cover bends, tubes and templates', async () => {
    const d = run()
    const titles = packet(ctx(d), d.groups).map((p) => p.title)
    expect(titles.filter((t) => /^Bend layout/.test(t))).toHaveLength(d.layouts.length)
    const z = unzipSync(await bundle(ctx(d)))
    const names = Object.keys(z)
    expect(names.filter((n) => n.startsWith('Bend layouts/'))).toHaveLength(d.layouts.length)
    expect(names.some((n) => n.endsWith('flat.dxf'))).toBe(false)
    const csv = new TextDecoder().decode(z['Cut list.csv']!)
    expect(csv).toContain(`\r\n${d.buy[0]!.count},1.625,0.065,2.5,180,6,6\r\n`)
  })

  test('the DXF has every cut across the bend, at true size', () => {
    const l = run().layouts[0]!
    const rows = layoutDxf(l, settings).split('\r\n')
    const cuts = rows.flatMap((v, i) => (v === 'LINE' && rows[i + 2] === 'CUT' ? [[4, 6, 8, 10].map((k) => Number(rows[i + k]))] : []))
    expect(cuts).toHaveLength(2 * l.cuts.length)
    for (const [x1, y1, x2, y2] of cuts) expect(Math.hypot(x1! - x2!, y1! - y2!)).toBeCloseTo((l.kind.od + 10) / inch, 3)
  })
})
