import { describe, expect, test } from 'vitest'
import { copeCut, cutPoint, endOf, mergeCuts, STEPS } from '../src/core/cope'
import { distanceTo, segments } from '../src/core/path'
import { derive, defaultSettings } from '../src/core/project'
import { readBodies } from '../src/core/step/assembly'
import { StepFile } from '../src/core/step/p21'
import { starterTooling } from '../src/core/tooling'
import { applyPt, dot, len, mad, reject, sub, unit, type V3 } from '../src/core/vec'
import { load, read } from './helpers'

/** The formula in every sheet-metal handbook, for a branch at `theta` on a header of radius R, offset by `e`. */
const handbook = (phi: number, r: number, R: number, theta: number, e: number): number => {
  const x = r * Math.sin(phi) + e
  return -Math.sqrt(R * R - x * x) / Math.sin(theta) + (r * Math.cos(phi)) / Math.tan(theta)
}

describe('copes against the kernel', () => {
  for (const name of ['cope-90', 'cope-50-offset', 'cope-on-bend'])
    test(name, () => {
      const path = `test/fixtures/${name}.step`
      const { tubes } = load(path)
      const branch = tubes.find((t) => t.name === 'Branch')!
      const header = tubes.find((t) => t.name === 'Header')!
      const segs = segments(branch.path)
      const hs = segments(header.path)
      const ends = [endOf(branch.path, 'a'), endOf(branch.path, 'b')]
      const e = ends[0]!.p && distanceTo(ends[0]!.p, hs) < distanceTo(ends[1]!.p, hs) ? ends[0]! : ends[1]!
      const cutter = { segs: hs, r: header.od / 2 }
      // Every point the kernel put on the notched edge has to sit on our curve.
      const { bodies } = readBodies(new StepFile(read(path)))
      const body = bodies.find((b) => b.name === 'Branch')!
      const pts = body.geometry
        .faces(body.body)
        .flatMap((f) => f.boundary)
        .filter((_, i) => i % 5 === 0)
        .map((p) => applyPt(body.place, p))
      let checked = 0
      for (const r of [branch.od / 2, branch.od / 2 - branch.wall!])
        for (const p of pts) {
          const q = sub(p, e.p)
          const along = dot(q, e.out)
          const out: V3 = reject(q, e.d)
          if (Math.abs(len(out) - r) > 1e-3 || along < -60) continue
          if (Math.abs(distanceTo(p, hs, 50) - cutter.r) > 1e-3) continue
          // Turn the reference line to face this point, so the first sample is exactly here.
          const ours = copeCut({ ...e, u: unit(out) }, 2 * r, 0, cutter, 'outside', true).t[0]!
          // Near a tangency the curve is close to vertical, so compare in space rather than along the tube.
          const err = Math.min(Math.abs(ours - along), Math.abs(distanceTo(mad(p, e.out, ours - along), hs, 50) - cutter.r))
          expect(err).toBeLessThan(0.002)
          checked++
        }
      expect(checked).toBeGreaterThan(20)
      expect(segs.length).toBe(1)
    })
})

describe('cope shape', () => {
  const header = { origin: [-500, 0, 0], dir: [1, 0, 0], normal: [0, 0, 1], straights: [1000], bends: [] } as const
  const branchAt = (deg: number, y = 0) => {
    const a = (deg * Math.PI) / 180
    const d: V3 = [-Math.cos(a), 0, -Math.sin(a)]
    return { origin: mad([0, y, 0], d, -400), dir: d, normal: [0, 1, 0] as V3, straights: [400], bends: [] }
  }
  test.each([
    [90, 0],
    [60, 0],
    [35, 0],
    [70, 5],
  ])('%i degrees, %i offset matches the handbook formula', (deg, y) => {
    const path = branchAt(deg, y)
    const e = endOf(path, 'b')
    const cut = copeCut(e, 40, 0, { segs: segments({ ...header, straights: [1000], bends: [] }), r: 25 }, 'outside', true)
    for (let i = 0; i < STEPS; i += 7) {
      const p = cutPoint(e, 20, (i / STEPS) * 2 * Math.PI, 0)
      const across = p[1]
      const phi = Math.asin(Math.max(-1, Math.min(1, (across - y) / 20)))
      // Height above the branch axis in the plane of the joint tells the long side from the short side.
      const lean = dot(sub(p, e.p), [-Math.sin((deg * Math.PI) / 180), 0, Math.cos((deg * Math.PI) / 180)])
      const want = handbook(lean >= 0 ? phi : Math.PI - phi, 20, 25, (deg * Math.PI) / 180, y)
      const alt = handbook(lean >= 0 ? Math.PI - phi : phi, 20, 25, (deg * Math.PI) / 180, y)
      expect(Math.min(Math.abs(cut.t[i]! - want), Math.abs(cut.t[i]! - alt))).toBeLessThan(1e-3)
    }
  })

  test('a fit cut never lets either edge of the wall into the other tube, and touches it', () => {
    const e = endOf(branchAt(50), 'b')
    const segs = segments({ ...header, straights: [1000], bends: [] })
    const { t } = copeCut(e, 40, 3, { segs, r: 25 }, 'fit', true)
    let closest = Infinity
    for (let i = 0; i < STEPS; i++)
      for (const r of [20, 19.2, 18.5, 17.6, 17]) {
        const gap = distanceTo(cutPoint(e, r, (i / STEPS) * 2 * Math.PI, t[i]!), segs) - 25
        expect(gap).toBeGreaterThan(-0.01)
        closest = Math.min(closest, gap)
      }
    expect(closest).toBeLessThan(0.001)
  })

  test('a tube wider than the one it lands on still gets a continuous cut', () => {
    const e = endOf(branchAt(80), 'b')
    const cut = copeCut(e, 60, 3, { segs: segments({ ...header, straights: [1000], bends: [] }), r: 20 }, 'outside', true)
    expect(cut.hit.some((h) => h === 0)).toBe(true)
    const { t } = mergeCuts([cut]).profile
    for (let i = 0; i < STEPS; i++) expect(Math.abs(t[i]! - t[(i + 1) % STEPS]!)).toBeLessThan(8)
  })
})

describe('joints in the demo cage', () => {
  const { tubes } = load('public/demo-cage.step')
  const id = (name: string): string => tubes.find((t) => t.name === name)!.id
  const d = derive(tubes, {}, defaultSettings(), starterTooling())
  const part = (name: string) => d.parts.get(id(name))!
  const targets = (name: string): string[][] =>
    [part(name).a, part(name).b].map((e) => e.targets.map((t) => d.parts.get(t)!.name))

  test('notches each tube to the one it lands on', () => {
    expect(targets('Main hoop')).toEqual([[], []])
    expect(targets('Dash bar').flat().sort()).toEqual(['Down bar left', 'Down bar right'])
    expect(targets('Hoop diagonal')).toEqual([['Main hoop'], ['Main hoop']])
    expect(targets('Rear brace left').flat()).toContain('Main hoop')
    expect(targets('Door bar left').flat().sort()).toEqual(['Down bar left', 'Main hoop'])
    expect(d.crossings).toEqual([])
  })

  test('notches only one of the two tubes at a corner', () => {
    const all = [...targets('Rear cross').flat(), ...targets('Rear brace left').flat(), ...targets('Rear brace right').flat()]
    expect(all.filter((n) => n.startsWith('Rear')).length).toBe(2)
  })

  test('hole saw settings describe the same cut', () => {
    const p = part('Dash bar')
    expect(p.a.saw!.size).toBeCloseTo(44.45, 3)
    expect(p.a.saw!.angle).toBeCloseTo(90 - (Math.acos(7 / Math.hypot(18, 7, 28.5)) * 180) / Math.PI, 2)
    expect(p.a.saw!.offset).toBeLessThan(0.01)
  })

  test('a miter on one side carries over to the other', () => {
    const brace = id('Rear brace left')
    const cross = part('Rear cross')
    const end = cross.a.contacts.some((c) => c.target === brace) ? 'a' : 'b'
    const set = { a: { mode: 'auto', targets: [], offset: 0 }, b: { mode: 'auto', targets: [], offset: 0 } } as const
    const m = derive(
      tubes,
      { [cross.id]: { a: { ...set.a, targets: [] }, b: { ...set.b, targets: [] }, [end]: { mode: 'miter', targets: [brace], offset: 0 } } },
      defaultSettings(),
      starterTooling(),
    )
    expect(m.parts.get(cross.id)![end].mode).toBe('miter')
    const other = m.parts.get(brace)!
    expect([other.a.mode, other.b.mode]).toContain('miter')
  })
})
