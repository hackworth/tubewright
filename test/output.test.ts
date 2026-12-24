import { unzipSync } from 'fflate'
import { describe, expect, test } from 'vitest'
import { cutPoint } from '../src/core/cope'
import { checkText, degrees, girth, length, parseLength, section, size } from '../src/core/format'
import { at } from '../src/core/path'
import { defaultSettings, derive, type Part } from '../src/core/project'
import { starterTooling } from '../src/core/tooling'
import { cross, DEG, dist, dot, mad, sub, unit, type V3 } from '../src/core/vec'
import { bundle } from '../src/out/bundle'
import { csv } from '../src/out/csv'
import { toSvg } from '../src/out/drawing'
import { thin, tubeDxf, wrapDxf } from '../src/out/dxf'
import { flatTube, wrapAcross, wrapCurve } from '../src/out/flat'
import { packet } from '../src/out/sheets'
import { load } from './helpers'

const settings = defaultSettings()
const derived = derive(load('public/demo-cage.step').tubes, {}, settings, starterTooling())
const parts = [...derived.parts.values()]
const byName = (n: string): Part => parts.find((p) => p.name === n)!

describe('flat patterns are drawn from the outside, not mirrored', () => {
  for (const name of ['Door bar left', 'Sill right', 'Rear brace left', 'Dash bar'])
    for (const end of ['a', 'b'] as const)
      test(`${name}, end ${end}`, () => {
        const part = byName(name)
        const e = part[end].frame
        const r = part.od / 2
        const curve = wrapCurve(part, end)
        const around = curve[curve.length - 1]![0]
        // Wrap the paper on to the tube: up is out of the end, and the printed side faces the person holding it.
        const place = ([x, h]: readonly [number, number]): { p: V3; n: V3 } => {
          const a = (x / around) * 2 * Math.PI
          const right = unit(cross(e.out, e.u))
          const n = unit([0, 1, 2].map((i) => e.u[i]! * Math.cos(a) + right[i]! * Math.sin(a)) as unknown as V3)
          return { p: mad(mad(e.p, n, r), e.out, h + part[end].profile.max), n }
        }
        for (const i of [0, 40, 95, 200, 333]) {
          const { p } = place(curve[i]!)
          const k = end === 'b' ? i : (360 - i) % 360
          expect(dist(p, cutPoint(e, r, k * DEG, part[end].profile.t[k]!))).toBeLessThan(1e-6)
        }
        expect(wrapAcross(end, 90)).toBeCloseTo(end === 'b' ? 0.25 : 0.75)
      })

  test('whole-tube pattern', () => {
    const part = byName('Door bar left')
    const f = flatTube(part)
    const seg = part.segs[0]!
    // X along the tube and Y up the page, seen from outside, makes X cross Y point at the viewer.
    const y = (deg: number): number => f.a[Math.round(deg)]![1]
    const n: V3 = seg.u
    const turned = unit(cross(seg.d, n)) // where clock angle 90 faces
    const pageUp = cross(n, seg.d)
    expect(Math.sign(y(10) - y(0))).toBe(Math.sign(dot(turned, pageUp)))
    expect(Math.min(...f.a.map((p) => p[0]))).toBeCloseTo(0)
    expect(Math.max(...f.b.map((p) => p[0]))).toBeCloseTo(part.plan.cut, 6)
  })

  test('bend marks sit at the start of each bend, with the inside line facing its center', () => {
    const part = byName('Door bar left')
    const f = flatTube(part)
    expect(part.plan.fromB).toBe(false)
    part.segs.filter((s) => s.kind === 'arc').forEach((s, i) => {
      expect(f.bends[i]!.mark).toBeCloseTo(s.s0 + part.a.profile.max, 6)
      if (s.kind !== 'arc') return
      const { u, d, p } = at(s, 0)
      const clock = Math.atan2(dot(sub(s.c, p), cross(d, u)), dot(sub(s.c, p), u))
      // The top and bottom edges are the same line on the tube, so compare round the circle.
      const off = f.bends[i]!.insideY / f.around + clock / (2 * Math.PI)
      expect(off - Math.round(off)).toBeCloseTo(0, 6)
    })
  })
})

describe('files', () => {
  test('DXF is well formed, closed, and in the right units', () => {
    const text = wrapDxf(byName('Dash bar'), 'a', settings)
    const rows = text.trimEnd().split('\r\n')
    expect(rows.length % 2).toBe(0)
    expect(text).toContain('$INSUNITS\r\n70\r\n1\r\n')
    const xs = rows.flatMap((v, i) => (i % 2 && rows[i - 1] === '10' ? [Number(v)] : []))
    expect(Math.max(...xs)).toBeCloseTo(Math.PI * 1.75, 4)
    expect(tubeDxf(byName('Dash bar'), { ...settings, units: 'mm' })).toContain('$INSUNITS\r\n70\r\n4\r\n')
  })

  test('thinning a curve stays within tolerance', () => {
    const pts = Array.from({ length: 361 }, (_, i) => [i / 3, 20 * Math.sin(i * DEG)] as const)
    const t = thin(pts, 0.01)
    expect(t.length).toBeLessThan(200)
    for (const p of pts) {
      const k = t.findIndex((q) => q[0] >= p[0])
      if (k < 1) continue
      const [a, b] = [t[k - 1]!, t[k]!]
      expect(Math.abs(a[1] + ((b[1] - a[1]) * (p[0] - a[0])) / (b[0] - a[0]) - p[1])).toBeLessThan(0.02)
    }
  })

  test('templates come out at true size', () => {
    const pages = packet({ project: 'x', settings, derived }, derived.groups.filter((g) => g.part.name === 'Dash bar'), ['templates'])
    expect(pages).toHaveLength(1)
    const widths = pages[0]!.items.flatMap((i) => (i.kind === 'poly' && i.fill === 0.88 ? [Math.max(...i.pts.map((p) => p[0])) - Math.min(...i.pts.map((p) => p[0]))] : []))
    expect(widths).toHaveLength(2)
    for (const w of widths) expect(w).toBeCloseTo(Math.PI * (44.45 + settings.paperThickness), 6)
    expect(toSvg(pages[0]!)).toMatch(/^<svg [^>]*width="215.9mm"/)
  })

  test('a template too wide for the paper is split into strips that cover all of it', () => {
    const big = structuredClone(byName('Dash bar'))
    big.od = 114.3
    const [page] = packet({ project: 'x', settings, derived }, [{ ids: [big.id], part: big }], ['templates'])
    const strips = page!.items.filter((i) => i.kind === 'poly' && i.fill === 0.88)
    expect(strips.length).toBeGreaterThan(1)
  })

  test('the zip has a packet, a cut list and files for every part', async () => {
    const z = unzipSync(await bundle({ project: 'Demo', settings, derived }))
    const names = Object.keys(z)
    expect(new TextDecoder().decode(z['Shop packet.pdf']!.slice(0, 5))).toBe('%PDF-')
    expect(names).toContain('Cut list.csv')
    expect(names).toContain('Parts/Dash bar/Dash bar end A wrap.dxf')
    expect(names.filter((n) => n.endsWith('flat.dxf'))).toHaveLength(derived.groups.length)
  })

  test('CSV quotes what it has to and does not let names run as formulas', () => {
    expect(csv([['=HYPERLINK("x")', -1.5, 'a,b']])).toBe(`"'=HYPERLINK(""x"")",-1.5,"a,b"\r\n`)
  })
})

describe('lengths', () => {
  const inch = { units: 'in', decimals: false } as const
  test.each([
    ['1 3/4', 44.45],
    ['1-3/4"', 44.45],
    ['3/4', 19.05],
    ['1.75', 44.45],
    ['.120', 3.048],
    ['50mm', 50],
    ['-2', -50.8],
  ])('reads %s', (t, mm) => expect(parseLength(t, inch)).toBeCloseTo(mm))
  test.each(['', 'abc', '1/0', '1.2.3'])('rejects "%s"', (t) => expect(parseLength(t, inch)).toBeUndefined())
  test('writes fractions', () => {
    expect(length(12.375 * 25.4, inch)).toBe('12 3/8"')
    expect(length(0.99 * 25.4, inch)).toBe('1"')
    expect(length(-0.5 * 25.4, inch)).toBe('-1/2"')
    expect(length(0, inch)).toBe('0"')
  })

  const deci = { units: 'in', decimals: true } as const
  const mm = { units: 'mm', decimals: false } as const
  test('shows no more precision than a tape has', () => {
    const l = 127.5547 * 25.4
    expect([length(l, inch), length(l, deci), length(l, mm)]).toEqual(['127 9/16"', '127.55"', '3240 mm'])
    expect([length(152.4, inch), length(152.4, deci), length(152.4, mm)]).toEqual(['6"', '6"', '152 mm'])
    expect([length(100 * 25.4, deci), length(300, mm)]).toEqual(['100"', '300 mm'])
    expect([girth(0.392 * 25.4, inch), girth(1.75 * 25.4, inch), girth(9.96, mm)]).toEqual(['13/32"', '1 3/4"', '10 mm'])
    // Something is not nothing.
    expect([length(0.5, inch), length(0.1, deci), length(0.04, mm)]).toEqual(['under 1/16"', 'under 0.01"', 'under 0.1 mm'])
  })
  test('names sizes the way they are sold, and never rounds one to another', () => {
    expect([size(44.45, inch), size(44.45, deci), size(25, inch), size(1.163 * 25.4, inch)]).toEqual(['1 3/4"', '1.75"', '0.984"', '1.163"'])
    expect([section(44.45, 3.048, inch), section(38, 3, mm)]).toEqual(['1 3/4" × 0.120"', '38 mm × 3 mm'])
    expect([degrees(24), degrees(37.26), degrees(-0.01)]).toEqual(['24°', '37.3°', '0°'])
    expect(checkText({ level: 'info', text: '{0} {1:size} {2:wall}', lengths: [100, 152.4, 3.048] }, inch)).toBe('3 15/16" 6" 0.120"')
  })
})
