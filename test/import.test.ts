import { describe, expect, test } from 'vitest'
import { nodes } from '../src/core/path'
import { StepFile } from '../src/core/step/p21'
import { dist } from '../src/core/vec'
import { DEG, load } from './helpers'

describe('STEP text', () => {
  test('rejects files that are not STEP', () => {
    expect(() => new StepFile('solid ascii stl')).toThrow(/not a STEP file/)
  })
  test('copes with quotes, comments, semicolons in strings and complex entities', () => {
    const f = new StepFile(
      "ISO-10303-21;\nDATA;\n#1=PRODUCT('it''s; a /* tube */','x',$,(#2,#3));/* note; */\n#2=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));\n#3=X(-1.5E-2,LENGTH_MEASURE(25.4),.T.);\nENDSEC;",
    )
    expect(f.get(1).parts[0]!.args[0]).toBe("it's; a /* tube */")
    expect(f.get(2).parts.map((p) => p.type)).toEqual(['LENGTH_UNIT', 'NAMED_UNIT', 'SI_UNIT'])
    expect(f.get(3).parts[0]!.args[0]).toBeCloseTo(-0.015)
    expect(f.all('SI_UNIT')).toHaveLength(1)
  })
})

describe('finding tubes', () => {
  test('reads a bent tube back to the points it was drawn from', () => {
    const { tubes } = load('test/fixtures/three-plane.step')
    expect(tubes).toHaveLength(1)
    const t = tubes[0]!
    expect(t.od).toBeCloseTo(38.1, 4)
    expect(t.wall).toBeCloseTo(2.41, 4)
    expect(t.path.bends).toHaveLength(3)
    for (const b of t.path.bends) expect(b.clr).toBeCloseTo(114.3, 3)
    expect(t.path.bends[0]!.angle / DEG).toBeCloseTo(90, 4)
    expect(t.path.bends[1]!.angle / DEG).toBeCloseTo(90, 4)
    const drawn = [[0, 0, 0], [300, 0, 0], [300, 250, 0], [300, 250, 400], [100, 420, 500]] as const
    const found = nodes(t.path)
    const forward = dist(found[0]!, drawn[0]) < 1
    drawn.forEach((p, i) => expect(dist(p, found[forward ? i : 4 - i]!)).toBeLessThan(0.01))
  })

  test('converts inches, and separates tubes from plates', () => {
    const { tubes, others, warnings } = load('public/demo-cage.step')
    expect(warnings).toEqual([])
    expect(others.map((o) => o.name).sort()).toEqual(['Front foot left', 'Front foot right', 'Hoop foot left', 'Hoop foot right'])
    expect(tubes).toHaveLength(12)
    const hoop = tubes.find((t) => t.name === 'Main hoop')!
    expect(hoop.od).toBeCloseTo(44.45, 4)
    expect(hoop.wall).toBeCloseTo(3.048, 4)
    expect(hoop.path.bends).toHaveLength(4)
    expect(hoop.path.bends[0]!.clr).toBeCloseTo(152.4, 3)
    expect(tubes.every((t) => t.deviation < 0.01)).toBe(true)
  })

  test('accepts solid bars but leaves the wall unknown', () => {
    const { tubes } = load('test/fixtures/solid-bars.step')
    expect(tubes.map((t) => [t.od, t.wall])).toEqual([
      [40, null],
      [32, null],
    ])
  })

  test('separates the tubes in a frame that was fused into one solid', () => {
    const { tubes } = load('test/fixtures/fused.step')
    expect(tubes.map((t) => Math.round(t.od)).sort()).toEqual([30, 30, 40])
    for (const t of tubes) expect(t.wall).toBeCloseTo(2, 3)
  })
})
