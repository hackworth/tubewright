import { nearestBendClock } from '../core/bending'
import { ENDS, type EndId } from '../core/cope'
import { checkText, degrees, girth, length, section, size, type Units, weight } from '../core/format'
import { along, at, nodes } from '../core/path'
import type { Derived, Group, Part, Settings } from '../core/project'
import type { Die } from '../core/tooling'
import { add, cross, dot, mul, sub, unit, type V3 } from '../core/vec'
import { fitText, type Page, Pen, type Pt, wrap } from './drawing'
import { wrapAcross, wrapCurve } from './flat'
import { band, cutRow, drawLayout, kindName } from './layout'
import { insideArc, type Layout, outsideArc, pieceSpots } from '../core/weld'

const PAPER = { letter: [215.9, 279.4], a4: [210, 297] } as const
const MARGIN = 12

export interface Ctx {
  project: string
  settings: Settings
  derived: Derived
}

const nameOf = (c: Ctx, id: string): string => c.derived.parts.get(id)?.name ?? 'a skipped tube'
const list = (names: string[]): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

/** What to do at one end, as sentences. */
export function describeEnd(c: Ctx, part: Part, end: EndId): string[] {
  const e = part[end]
  const u = c.settings
  const out: string[] = []
  const spare = (end === 'a') === !part.plan.fromB ? part.plan.extraStart : part.plan.extraTail
  if (e.mode === 'square') {
    out.push(
      e.receives.length ? `Cut square. Runs through, and ${list(e.receives.map((id) => nameOf(c, id)))} lands on it.` : 'Cut square.',
    )
  } else if (e.mode === 'miter') out.push(`Miter to ${nameOf(c, e.targets[0]!)}. Use the wrap template.`)
  else if (e.mode === 'drawn')
    out.push(e.targets.length ? `Notch to ${nameOf(c, e.targets[0]!)}, as drawn in CAD.` : 'Notch as drawn in CAD. Use the wrap template.')
  else out.push(`Notch to ${list(e.targets.map((id) => nameOf(c, id)))}.${e.saw ? '' : ' Use the wrap template.'}`)
  if (e.saw) {
    const s = e.saw
    const off = s.offset > 0.25 ? `, ${length(s.offset, u)} off center` : ''
    out.push(
      `Hole saw: ${size(s.size, u)}, set ${degrees(Math.abs(s.angle) < 0.05 ? 0 : s.angle)} off square${off}. Its axis crosses the tube ${length(Math.abs(s.fromLongPoint), u)} ${s.fromLongPoint < 0 ? 'past' : 'back from'} the long point${Math.abs(s.angle) < 0.05 ? `, in line with ${degrees(s.clock, 0)}` : `, leaning toward ${degrees(s.clock, 0)}`}.`,
    )
  }
  if (spare > 0.05) out.push(`Trim ${length(spare, u)} off this end after bending, then ${e.mode === 'square' ? 'square it up' : 'notch it'}.`)
  return out
}

// ---- small picture of the part ---------------------------------------------------------------------------------------

/** Pick a view that shows the most of the tube: square on to a flat part, turned a little for one bent in 3D. */
function view(part: Part): { x: V3; y: V3 } {
  const pts = nodes(part.path)
  const c = mul(pts.reduce((a, b) => add(a, b), [0, 0, 0] as V3), 1 / pts.length)
  const spread = (axis: V3): number => pts.reduce((n, p) => n + dot(sub(p, c), axis) ** 2, 0)
  // Look down the direction the points vary least in. A coarse search is plenty for a picture.
  let look: V3 = [0, 0, 1]
  let least = Infinity
  for (let i = 0; i <= 36; i++)
    for (let j = 0; j < 72; j++) {
      const a = (i / 36) * (Math.PI / 2)
      const b = (j / 72) * 2 * Math.PI
      const axis: V3 = [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)]
      const s = spread(axis)
      if (s < least - 1e-6) [least, look] = [s, axis]
    }
  const flat = Math.sqrt(least / pts.length) < part.od * 0.5
  let x = unit(sub(pts[pts.length - 1]!, pts[0]!))
  x = unit(sub(x, mul(look, dot(x, look))))
  let y = cross(look, x)
  if (!flat) {
    // Tilt, so bends toward and away from the viewer show up.
    look = unit(add(look, add(mul(x, 0.45), mul(y, 0.35))))
    x = unit(sub(x, mul(look, dot(x, look))))
    y = cross(look, x)
  }
  // Keep up as up, turning the view rather than flipping it so the part is never shown mirrored.
  return y[2] < -1e-6 ? { x: mul(x, -1), y: mul(y, -1) } : { x, y }
}

function picture(pen: Pen, part: Part, x: number, y: number, w: number, h: number): void {
  const v = view(part)
  const line: V3[] = []
  for (const s of part.segs) {
    const n = s.kind === 'line' ? 1 : 24
    for (let i = line.length ? 1 : 0; i <= n; i++) line.push(at(s, (s.len * i) / n).p)
  }
  const flat = line.map((p) => [dot(p, v.x), -dot(p, v.y)] as const)
  const xs = flat.map((p) => p[0])
  const ys = flat.map((p) => p[1])
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const pad = 14
  const k = Math.min((w - pad * 2) / Math.max(1, x1 - x0 + part.od), (h - pad * 2) / Math.max(1, y1 - y0 + part.od))
  const map = (p: Pt): Pt => [x + w / 2 + (p[0] - (x0 + x1) / 2) * k, y + h / 2 + (p[1] - (y0 + y1) / 2) * k]
  const pts = flat.map(map)
  const thick = Math.max(1.6, part.od * k)
  // A dark stroke with a lighter one on top reads as a tube with edges.
  pen.poly(pts, { width: thick, gray: 0.25 })
  pen.poly(pts, { width: thick - 0.7, gray: 0.9 })
  pen.poly(pts, { width: 0.15, gray: 0.4, dash: [4, 1, 1, 1] })
  const label = (p: Pt, away: Pt, text: string): void => {
    const d = [p[0] - away[0], p[1] - away[1]]
    const l = Math.hypot(d[0]!, d[1]!) || 1
    const r = thick / 2 + 5
    pen.text(p[0] + (d[0]! / l) * r, p[1] + (d[1]! / l) * r + 1.3, text, 4, { bold: true, align: 'center' })
  }
  label(pts[0]!, pts[1]!, 'A')
  label(pts[pts.length - 1]!, pts[pts.length - 2]!, 'B')
  if (part.weld) {
    const flatten = (q: V3): Pt => map([dot(q, v.x), -dot(q, v.y)])
    for (const s of part.weld.welds) {
      const f = along(part.segs, s)
      const [a, b] = [flatten(f.p), flatten(add(f.p, f.d))]
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const [nx, ny] = [(-(b[1] - a[1]) / l) * (thick / 2 + 1), ((b[0] - a[0]) / l) * (thick / 2 + 1)]
      pen.line(a[0] - nx, a[1] - ny, a[0] + nx, a[1] + ny, { width: 0.6 })
    }
    for (const q of pieceSpots(part.segs, part.weld, part.a.profile.max)) {
      const here = flatten(q.p)
      const out = q.out ? flatten(add(q.p, q.out)) : undefined
      const flatOut = out && Math.hypot(out[0] - here[0], out[1] - here[1]) > 0.25 * k
      const next = flatten(add(q.p, q.d))
      label(here, flatOut ? [2 * here[0] - out[0], 2 * here[1] - out[1]] : [here[0] + (next[1] - here[1]), here[1] - (next[0] - here[0])], `${q.number}`)
    }
    return
  }
  // Bend numbers go on the outside of each corner.
  const corners = nodes(part.path).map((p) => map([dot(p, v.x), -dot(p, v.y)]))
  for (let i = 1; i < corners.length - 1; i++) {
    const [before, here, after] = [corners[i - 1]!, corners[i]!, corners[i + 1]!]
    const toward = (p: Pt): Pt => {
      const l = Math.hypot(p[0] - here[0], p[1] - here[1]) || 1
      return [(p[0] - here[0]) / l, (p[1] - here[1]) / l]
    }
    const [p, q] = [toward(before), toward(after)]
    label(here, [here[0] + p[0] + q[0], here[1] + p[1] + q[1]], `${part.plan.fromB ? part.plan.steps.length - i + 1 : i}`)
  }
}

// ---- bend sheet ------------------------------------------------------------------------------------------------------

const header = (pen: Pen, width: number, title: string, right: string, project: string): void => {
  pen.text(MARGIN, 19, fitText(title, 7, width - 2 * MARGIN - 50), 7, { bold: true })
  pen.text(width - MARGIN, 15, right, 3.2, { align: 'right', gray: 0.35 })
  pen.text(width - MARGIN, 19.5, fitText(project, 3.2, 70), 3.2, { align: 'right', gray: 0.35 })
  pen.line(MARGIN, 23, width - MARGIN, 23, { width: 0.6 })
}

/** What the marks on the sheet mean. Getting this wrong puts every bend in the wrong place. */
export function markNote(die: Die, u: Units): string {
  const off = die.markOffset
  if (Math.abs(off) < 0.01)
    return `Marks are where each bend starts.${die.estimated?.includes('markOffset') ? ' No mark offset has been set for this die, so allow for where your bender starts its bend.' : ''}`
  const where = `${length(Math.abs(off), u)} ${off < 0 ? 'before' : 'after'} the start of its bend`
  return die.markAt ? `Line each mark up with ${die.markAt}. It is ${where}.` : `Each mark is ${where}.`
}

function bendSheet(c: Ctx, group: Group): Page {
  const { part } = group
  const welding = c.settings.method === 'weld' && part.path.bends.length > 0
  const u: Units = c.settings
  const [width, height] = PAPER[c.settings.paper]
  const pen = new Pen()
  const inner = width - 2 * MARGIN
  const dies = [...new Set(part.dies)]
  const several = dies.length > 1
  const others = group.ids.slice(1).map((id) => nameOf(c, id))
  header(pen, width, part.name, `Make ${group.ids.length}`, c.project)

  let y = 30
  const facts: [string, string][] = [
    ['Tube', section(part.od, part.wall, u)],
    [welding ? 'Finished length' : 'Cut length', length(part.plan.cut, u)],
    ...(welding
      ? ([['Pieces', `${part.weld?.pieces.length ?? '-'}`], ['Welds', `${part.weld?.welds.length ?? '-'}`]] as [string, string][])
      : part.plan.steps.length
      ? ([
          several ? ['Dies', `${dies.length}, see below`] : ['Die', dies[0]?.name ?? 'No match'],
          ['Finished length', length(part.plan.finished, u)],
        ] as [string, string][])
      : []),
    ['Weight (steel)', weight(part.mass, u)],
  ]
  facts.forEach(([k, v], i) => {
    const x = MARGIN + (inner / facts.length) * i
    pen.text(x, y, k, 2.8, { gray: 0.4 })
    pen.text(x, y + 5.5, fitText(v, 4.2, inner / facts.length - 2), 4.2, { bold: true })
  })
  y += 10
  if (others.length) {
    for (const l of wrap(`Also: ${others.join(', ')}`, 3.2, inner)) pen.text(MARGIN, (y += 4.4), l, 3.2)
    y += 2
  }
  if (group.mirrorOf) {
    pen.text(MARGIN, (y += 4.4), `Mirror image of ${group.mirrorOf.name}.`, 3.2, { bold: true })
    y += 2
  }

  const picH = part.plan.steps.length ? 78 : 40
  picture(pen, part, MARGIN, y, inner, picH)
  y += picH + 4

  if (welding) y = weldTable(c, group, pen, y, inner)
  else if (part.plan.steps.length && !part.dies) {
    pen.text(MARGIN, y, part.radii.some((g) => g.die) ? 'No bend instructions, because there is no die for some of these bends.' : 'No bend instructions, because no die matches this tube.', 3.8, { bold: true })
    y += 4
  } else if (part.plan.steps.length) {
    const from = part.plan.fromB ? 'B' : 'A'
    const { cut, steps } = part.plan
    // The straight stock with every mark on it.
    const X = (mm: number): number => MARGIN + (inner * mm) / cut
    pen.rect(MARGIN, y, inner, 6, { width: 0.35, fill: 0.95 })
    pen.text(MARGIN + 1.5, y + 4.3, from, 3.6, { bold: true })
    pen.text(width - MARGIN - 1.5, y + 4.3, from === 'A' ? 'B' : 'A', 3.6, { bold: true, align: 'right' })
    let lastX = -Infinity
    let row = 0
    for (const [i, s] of steps.entries()) {
      const x = X(Math.min(cut, Math.max(0, s.mark)))
      row = x - lastX < 20 ? (row + 1) % 3 : 0
      lastX = x
      pen.line(x, y - 2, x, y + 8 + row * 4, { width: 0.5 })
      pen.text(x, y - 3, `${i + 1}`, 3.6, { bold: true, align: 'center' })
      const align = x > width - MARGIN - 12 ? 'right' : x < MARGIN + 12 ? 'left' : 'center'
      pen.text(x, y + 12 + row * 4, length(s.mark, u), 3.2, { align })
    }
    y += 28

    pen.text(MARGIN, y, `Measure every mark from end ${from}. Load the tube with end ${from} forward.`, 3.4, { bold: true })
    // Dies can start their bends in different places, so each one says how to use its marks.
    const said = new Set(dies.map((d) => markNote(d, u)))
    for (const text of said.size > 1 ? dies.map((d) => `${size(d.clr, u)} CLR die: ${markNote(d, u)}`) : said)
      for (const l of wrap(text, 3.2, inner)) pen.text(MARGIN, (y += 4.4), l, 3.2)
    y += 4
    const cols = (several ? [0, 0.08, 0.24, 0.42, 0.62, 0.78, 0.9] : [0, 0.09, 0.29, 0.5, 0.7, 0.87]).map((f) => MARGIN + inner * f)
    const head = ['Bend', ...(several ? ['Die'] : []), 'Mark at', 'Turn tube', 'Around the tube', 'Bend to', 'Finished']
    const bold = several ? [0, 2, 5] : [0, 1, 4]
    head.forEach((h, i) => pen.text(cols[i]!, y + 4, h, 2.9, { gray: 0.4 }))
    y += 6
    pen.line(MARGIN, y, width - MARGIN, y, { width: 0.3 })
    steps.forEach((s, i) => {
      y += 7
      const turned = Math.abs(s.rotate) < 0.05
      const cells = [
        `${i + 1}`,
        ...(several ? [`${size(s.clr, u)} CLR`] : []),
        length(s.mark, u),
        turned ? (i ? 'No turn' : 'Start') : `${degrees(Math.abs(s.rotate))} ${s.rotate > 0 ? 'clockwise' : 'counter-cw'}`,
        turned ? '-' : girth((Math.PI * part.od * Math.abs(s.rotate)) / 360, u),
        degrees(s.bendTo),
        degrees(s.angle),
      ]
      cells.forEach((t, k) => pen.text(cols[k]!, y, t, k && bold.includes(k) ? 4 : 3.6, {
        // A die that differs from the one before stands out, because that is when to stop and change it.
        bold: bold.includes(k) || (several && k === 1 && i > 0 && s.die !== steps[i - 1]!.die),
      }))
      pen.line(MARGIN, y + 2.2, width - MARGIN, y + 2.2, { width: 0.12, gray: 0.6 })
    })
    y += 7
    for (const l of wrap(
      `Turns are from the bend before, looking down the tube from end ${from}. "Around the tube" is the same turn measured on the outside with a tape. Scribe the reference line along the inside of the first bend from end A before you start: both notches are clocked from it.`,
      2.9,
      inner,
    ))
      pen.text(MARGIN, (y += 3.8), l, 2.9, { gray: 0.3 })
    y += 5
  }

  for (const end of ENDS) {
    pen.text(MARGIN, (y += 5), `End ${end.toUpperCase()}`, 3.8, { bold: true })
    for (const s of describeEnd(c, part, end)) for (const l of wrap(s, 3.3, inner - 16)) {
      pen.text(MARGIN + 16, y, l, 3.3)
      y += 4.3
    }
  }

  const notes = part.checks.filter((k) => k.level !== 'info')
  if (notes.length) {
    y += 4
    pen.text(MARGIN, (y += 2), 'Check before cutting', 3.8, { bold: true })
    for (const k of notes)
      for (const [i, l] of wrap(checkText(k, u), 3.3, inner - 5).entries()) {
        if (y > height - MARGIN) break
        y += 4.4
        if (!i) pen.rect(MARGIN, y - 2.3, 2.4, 2.4, { width: 0.25 })
        pen.text(MARGIN + 5, y, l, 3.3)
      }
  }
  return { title: part.name, width, height, items: pen.items }
}

/** The pieces of a welded tube in order, and how far to turn each one. */
function weldTable(c: Ctx, group: Group, pen: Pen, y: number, inner: number): number {
  const { part } = group
  const u: Units = c.settings
  if (!part.weld) {
    pen.text(MARGIN, y, 'No cutting plan, because some of these bends are not on your list.', 3.8, { bold: true })
    return y + 4
  }
  const plans = group.ids.map((id) => c.derived.parts.get(id)!.weld!)
  pen.text(MARGIN, y, `Pieces are marked ${list(plans.map((p) => p.code))}, then the number below. Start at end A.`, 3.4, { bold: true })
  y += 4
  const cols = [0, 0.09, 0.28, 0.42, 0.53, 0.67, 0.85].map((f) => MARGIN + inner * f)
  const head = ['Piece', 'Cut from', 'Straight, A side', 'Bend', 'Straight, B side', 'Turn', 'Around the tube']
  head.forEach((h, i) => pen.text(cols[i]!, y + 4, h, 2.9, { gray: 0.4 }))
  y += 6
  pen.line(MARGIN, y, MARGIN + inner, y, { width: 0.3 })
  let bends = 0
  part.weld.pieces.forEach((p, i) => {
    y += 7
    const bend = p.kind === 'bend'
    const none = Math.abs(p.turn) < 0.05
    const from = [...new Set(plans.map((q) => q.pieces[i]?.layout))].join(', ')
    const cells = [
      `${p.number}`,
      bend ? `Bend layout ${from}` : 'Straight tube',
      p.before ? length(p.before, u) : '-',
      bend ? degrees(p.angle) : '-',
      p.after ? length(p.after, u) : '-',
      !bend ? '-' : none ? (bends ? 'No turn' : 'Start') : `${degrees(Math.abs(p.turn))} ${p.turn > 0 ? 'clockwise' : 'counter-cw'}`,
      !bend || none ? '-' : girth((Math.PI * part.od * Math.abs(p.turn)) / 360, u),
    ]
    if (bend) bends++
    cells.forEach((t, k) => pen.text(cols[k]!, y, t, k === 5 ? 4 : 3.6, { bold: k === 0 || k === 5 }))
    pen.line(MARGIN, y + 2.2, MARGIN + inner, y + 2.2, { width: 0.12, gray: 0.6 })
  })
  y += 7
  for (const l of wrap(
    'Mark a line along the back of every bend, which is the outside of the curve. Each turn is how far that line sits round from the back of the bend before, looking down the tube from end A. "Around the tube" is the same turn measured on the outside with a tape. Carry the line along any straight piece in between. Before you take a joint apart to weld it, put three marks across it so it goes back the same way.',
    2.9,
    inner,
  ))
    pen.text(MARGIN, (y += 3.8), l, 2.9, { gray: 0.3 })
  return y + 5
}

// ---- cutting bought bends --------------------------------------------------------------------------------------------

/** Center a drawing in a box, at a set scale or as big as it will go. */
function place(pts: Pt[], x: number, y: number, w: number, h: number, scale?: number): { k: number; map: (p: Pt) => Pt } {
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const k = scale ?? Math.min(w / (x1 - x0), h / (y1 - y0))
  return { k, map: (p) => [x + w / 2 + (p[0] - (x0 + x1) / 2) * k, y + h / 2 + (p[1] - (y0 + y1) / 2) * k] }
}
const legsShown = (l: Layout, most: number): [number, number] => [
  Math.min(l.kind.legs[0], most, Math.max(...l.cuts.map((c) => c.legStart)) + 12),
  Math.min(l.kind.legs[1], most, Math.max(...l.cuts.map((c) => c.legEnd)) + 12),
]

interface Sheet {
  /** The angles it covers. */
  part: [number, number]
  width: number
  height: number
  legs: [number, number]
}
/** The paper to draw a bend on at true size: one sheet, or two that meet at the middle of the bend. */
function sheetsFor(c: Ctx, l: Layout): Sheet[] | undefined {
  const paper = PAPER[c.settings.paper]
  const { kind } = l
  const fit = (part: [number, number]): Sheet | undefined => {
    // Show as much leg as there is room for. A longer one is cut by measuring.
    for (let most = 160; most >= 15; most -= 5)
      for (const [width, height] of [[paper[0], paper[1]], [paper[1], paper[0]]] as const) {
        const legs = legsShown(l, most)
        const pts = band(kind, ...part, part[0] <= 0 ? legs[0] : 0, part[1] >= kind.angle ? legs[1] : 0)
        const span = (i: 0 | 1): number => Math.max(...pts.map((p) => p[i])) - Math.min(...pts.map((p) => p[i]))
        if (span(0) <= width - 14 && span(1) <= height - 74) return { part, width, height, legs }
      }
    return undefined
  }
  const whole = fit([0, kind.angle])
  if (whole) return [whole]
  const [a, b] = [fit([0, kind.angle / 2]), fit([kind.angle / 2, kind.angle])]
  return a && b && [a, b]
}

/** True-size pictures to lay a bend on. */
function layoutPages(c: Ctx): Page[] {
  const u: Units = c.settings
  const pages: Page[] = []
  c.derived.layouts.forEach((l, n) => {
    const { kind } = l
    const sheets = sheetsFor(c, l) ?? []
    const whole = sheets.length === 1
    sheets.forEach((f, i) => {
      const { part } = f
      const pen = new Pen()
      const title = `Bend layout ${n + 1}${whole ? '' : `, ${i ? 'second' : 'first'} half`}, true size`
      pen.text(MARGIN, 14, title, 5, { bold: true })
      pen.text(f.width - MARGIN, 14, fitText(c.project, 3.2, 60), 3.2, { align: 'right', gray: 0.35 })
      const long = l.cuts.flatMap((x) => [x.legStart > f.legs[0] && part[0] <= 0 ? x.legStart : 0, x.legEnd > f.legs[1] && part[1] >= kind.angle ? x.legEnd : 0]).filter(Boolean)
      const words = [
        `${section(kind.od, kind.wall, u)}, ${size(kind.clr, u)} CLR ${kindName(kind, u)}. Cut ${l.count} like this.`,
        'Lay the bend on the drawing and carry each heavy line on to the tube. Cut square to the tube, on the gray side of the line. The dashed lines are where the bend starts and stops.',
        ...(long.length ? [`Too long to show: cut the leg ${list(long.map((x) => length(x, u)))} from the dashed line.`] : []),
        ...(whole ? [] : ['Fold one sheet on the dotted line and match it up with the other.']),
      ]
      let y = 15.5
      for (const t of words) for (const s of wrap(t, 3, f.width - 2 * MARGIN)) pen.text(MARGIN, (y += 4), s, 3)
      const pts = band(kind, ...part, part[0] <= 0 ? f.legs[0] : 0, part[1] >= kind.angle ? f.legs[1] : 0)
      const top = Math.max(y + 5, 36)
      const { map } = place(pts, 7, top, f.width - 14, f.height - top - 20, 1)
      drawLayout(pen, l, map, 1, { text: 4.2, legs: f.legs, part })
      if (!whole) {
        const mid = band(kind, kind.angle / 2 - 1e-9, kind.angle / 2)
        pen.poly([map(mid[0]!), map(mid[mid.length - 1]!)], { width: 0.35, dash: [0.4, 1.2] })
      }
      scaleBar(pen, f.height)
      pages.push({ title, width: f.width, height: f.height, items: pen.items })
    })
  })
  return pages
}

// ---- wrap templates --------------------------------------------------------------------------------------------------

interface Piece {
  label: string
  width: number
  height: number
  draw: (pen: Pen, x: number, y: number) => void
}

const TAB = 9
const SKIRT = 26 // how far the template carries on below the deepest part of the cut

function wrapPieces(c: Ctx, group: Group, end: EndId, maxWidth: number): Piece[] {
  const { part } = group
  const e = part[end]
  if (e.mode === 'square') return []
  const u = c.settings
  // Paper wraps at its own mid-thickness, not at the surface of the tube.
  const curve = wrapCurve(part, end, (part.od + u.paperThickness) / 2)
  const around = curve[curve.length - 1]![0]
  const depth = e.profile.max - e.profile.min
  const h = depth + SKIRT
  const label = `${part.name}, end ${end.toUpperCase()}`
  const inside = nearestBendClock(part.path, end)
  const full = around + TAB
  const strips = full <= maxWidth ? 1 : Math.ceil((around + TAB) / (maxWidth - TAB))
  const step = strips === 1 ? full : (around + TAB) / strips

  return Array.from({ length: strips }, (_, k): Piece => {
    const u0 = k * step
    const u1 = Math.min(around, u0 + step)
    const last = k === strips - 1
    const w = (last ? u1 - u0 : step) + TAB
    return {
      label,
      width: w,
      height: h + 8,
      draw(pen, x, y0) {
        const y = y0 + 6
        const X = (a: number): number => x + a - u0
        // Interpolate where a strip starts and stops part-way between samples.
        const on = (a: number): number => {
          const i = Math.min(curve.length - 2, Math.max(0, Math.floor((a / around) * (curve.length - 1))))
          const [p, q] = [curve[i]!, curve[i + 1]!]
          return p[1] + ((q[1] - p[1]) * (a - p[0])) / (q[0] - p[0])
        }
        const cut: Pt[] = [
          [X(u0), y - on(u0)],
          ...curve.filter((p) => p[0] > u0 && p[0] < u1).map((p): Pt => [X(p[0]), y - p[1]]),
          [X(u1), y - on(u1)],
        ]
        pen.poly([[X(u0), y], ...cut, [X(u1), y]], { closed: true, width: 0, fill: 0.88 })
        pen.line(X(u0), y, X(u1), y, { width: 0.2, dash: [2, 1.5] })
        pen.text(X(u0) + 1, y - 1.2, `${strips > 1 ? `Strip ${k + 1} of ${strips}. ` : ''}Long point of the cut. Gray comes off.`, 2.5, { gray: 0.35 })

        const base = y + h
        for (const q of [0, 90, 180, 270, 360]) {
          const a = around * (q === 360 ? 1 : q === 0 ? 0 : wrapAcross(end, q))
          if (a < u0 - 1e-6 || a > u1 + 1e-6) continue
          const ref = q % 360 === 0
          pen.line(X(a), y - on(a), X(a), base, ref ? { width: 0.6 } : { width: 0.15, gray: 0.45 })
          if (!ref) pen.text(X(a) + 0.8, base - 1.5, `${q}°`, 2.5, { gray: 0.35 })
        }
        if (inside !== undefined && inside > 0.5 && inside < 359.5) {
          const a = around * wrapAcross(end, inside)
          if (a >= u0 && a <= u1) {
            pen.line(X(a), base - SKIRT + 5, X(a), base, { width: 0.35, dash: [3, 1, 0.6, 1] })
            pen.text(X(a) - 0.8, base - 5.5, 'inside of last bend', 2.3, { turn: -90, gray: 0.25 })
          }
        }
        pen.poly(cut, { width: 0.45 })
        pen.line(X(u0), base, X(u1), base, { width: 0.3 })
        if (k) pen.line(X(u0), y - on(u0), X(u0), base, { width: 0.3 })
        // Overlap for tape.
        const tx = X(u1)
        pen.poly([[tx, y - on(u1)], [tx + TAB, y - on(u1) + 2], [tx + TAB, base - 2], [tx, base]], { width: 0.15, gray: 0.5, dash: [1, 1] })
        pen.text(tx + TAB / 2 + 1, base - 3, last ? 'tape under' : `join strip ${k + 2}`, 2.3, { turn: -90, gray: 0.45 })

        // Keep the notes clear of the bend line.
        const left = X(u0) + 2 + (inside !== undefined && inside > 0.5 && wrapAcross(end, inside) < 0.5 && strips === 1 ? around / 2 : 0)
        const tw = Math.min(56, (strips === 1 ? around / 2 : u1 - u0) - 5)
        const lines: [string, boolean][] = [
          [fitText(label, 3, tw), true],
          [group.ids.length > 1 ? `Use on ${group.ids.length} parts` : '', false],
          ['Reference line on both edges', false],
          [`Bottom edge to long point: ${length(h, u)}`, false],
        ]
        const visible = lines.filter((l) => l[0])
        const wide = Math.min(tw, Math.max(...visible.map(([t, bold]) => t.length * (bold ? 1.65 : 1.25))) + 1)
        pen.rect(left, base - 20.5, wide, visible.length * 3.8 + 1, { width: 0, fill: 1 })
        visible.forEach(([t, bold], i) => pen.text(left + 0.5, base - 17 + i * 3.8, t, bold ? 3 : 2.5, { bold }))
      },
    }
  })
}

function scaleBar(pen: Pen, height: number): void {
  const y = height - 9
  pen.line(MARGIN, y, MARGIN + 100, y, { width: 0.3 })
  for (let i = 0; i <= 10; i++) pen.line(MARGIN + i * 10, y, MARGIN + i * 10, y - (i % 5 ? 1.5 : 3), { width: 0.25 })
  pen.text(MARGIN + 103, y, '100 mm. Measure it. If it is off, print again at 100% scale.', 2.6, { gray: 0.2 })
}

function templatePages(c: Ctx, groups: Group[]): Page[] {
  const [pw, ph] = PAPER[c.settings.paper]
  const pages: Page[] = []
  const portrait: Piece[] = []
  const landscape: Piece[] = []
  for (const g of groups)
    for (const end of ENDS) {
      const full = Math.PI * (g.part.od + c.settings.paperThickness) + TAB
      if (full <= pw - 2 * MARGIN) portrait.push(...wrapPieces(c, g, end, pw - 2 * MARGIN))
      else landscape.push(...wrapPieces(c, g, end, ph - 2 * MARGIN))
    }
  const lay = (pieces: Piece[], width: number, height: number): void => {
    let pen: Pen | undefined
    let y = 0
    let x = MARGIN
    let rowH = 0
    const open = (): Pen => {
      const p = new Pen()
      p.text(MARGIN, 10, `Notch templates, true size: ${fitText(c.project, 3.2, 90)}`, 3.2, { gray: 0.35 })
      scaleBar(p, height)
      pages.push({ title: 'Notch templates', width, height, items: p.items })
      y = 14
      x = MARGIN
      rowH = 0
      return p
    }
    for (const p of pieces) {
      pen ??= open()
      if (x > MARGIN && x + p.width > width - MARGIN + 0.01) {
        x = MARGIN
        y += rowH + 5
        rowH = 0
      }
      if (y + p.height > height - 15 && (y > 14 || x > MARGIN)) pen = open()
      p.draw(pen, x, y)
      x += p.width + 6
      rowH = Math.max(rowH, p.height)
    }
  }
  lay(portrait, pw, ph)
  lay(landscape, ph, pw)
  return pages
}

// ---- cut list --------------------------------------------------------------------------------------------------------

function cutList(c: Ctx, groups: Group[]): Page[] {
  const u: Units = c.settings
  const [width, height] = PAPER[c.settings.paper]
  const inner = width - 2 * MARGIN
  const pages: Page[] = []
  let pen = new Pen()
  let y = 0
  const open = (): void => {
    pen = new Pen()
    header(pen, width, 'Cut list', pages.length ? `Page ${pages.length + 1}` : '', c.project)
    pages.push({ title: 'Cut list', width, height, items: pen.items })
    y = 30
  }
  const room = (need: number): void => {
    if (y + need > height - MARGIN) open()
  }
  open()
  const cannot = groups.filter((g) => g.part.checks.some((k) => k.level === 'fail')).map((g) => g.part.name)
  if (cannot.length) {
    for (const l of wrap(`Do not cut yet. These cannot be made as they are: ${cannot.join(', ')}.`, 3.6, inner)) {
      pen.text(MARGIN, y, l, 3.6, { bold: true })
      y += 5
    }
    y += 3
  }
  const welding = c.settings.method === 'weld'
  if (welding && c.derived.buy.length) {
    pen.text(MARGIN, y, 'Buy', 4.2, { bold: true })
    y += 1
    for (const b of c.derived.buy) {
      room(7)
      pen.text(MARGIN, (y += 5.4), `${b.count} ×`, 3.8, { bold: true })
      pen.text(MARGIN + 13, y, `${section(b.kind.od, b.kind.wall, u)}, ${size(b.kind.clr, u)} CLR ${kindName(b.kind, u)}`, 3.8)
    }
    for (const s of c.derived.stock) {
      room(7)
      pen.text(MARGIN, (y += 5.4), `${s.bars.length} ×`, 3.8, { bold: true })
      pen.text(MARGIN + 13, y, `${section(s.od, s.wall, u)} straight tube, ${length(c.settings.stock, u)} long. ${length(s.total, u)} is used.`, 3.8)
    }
    y += 11
  }
  const cols = [0, 0.38, 0.45, 0.63, 0.79, 0.88].map((f) => MARGIN + inner * f)
  const head = ['Part', 'Qty', 'Tube', welding ? 'Length' : 'Cut length', welding ? 'Pieces' : 'Bends', 'Notches']
  head.forEach((h, i) => pen.text(cols[i]!, y, h, 2.9, { gray: 0.4 }))
  y += 2
  pen.line(MARGIN, y, width - MARGIN, y, { width: 0.3 })
  for (const g of groups) {
    room(8)
    y += 5.6
    const p = g.part
    const notches = ENDS.filter((e) => p[e].mode !== 'square').length
    const cells = [
      fitText(g.ids.length > 1 ? `${p.name} +${g.ids.length - 1}` : p.name, 3.4, inner * 0.36),
      `${g.ids.length}`,
      section(p.od, p.wall, u),
      length(p.plan.cut, u),
      `${welding ? (p.weld?.pieces.length ?? '-') : p.plan.steps.length || '-'}`,
      `${notches || '-'}`,
    ]
    cells.forEach((t, i) => pen.text(cols[i]!, y, t, 3.4, { bold: i === 0 || i === 3 }))
    pen.line(MARGIN, y + 1.8, width - MARGIN, y + 1.8, { width: 0.1, gray: 0.65 })
  }
  y += 10
  c.derived.layouts.forEach((l, n) => {
    const rows = l.cuts.map((_, i) => cutRow(l, i, u, outsideArc, insideArc))
    const names = rows.map((row) => wrap(row[0]!, 3.3, 26))
    const tall = Math.max(38, 17 + names.reduce((t, x) => t + 1.6 + x.length * 4.2, 0))
    room(tall + 4)
    pen.text(MARGIN, y, `Bend layout ${n + 1}`, 4.2, { bold: true })
    pen.text(MARGIN + 32, y, `Cut ${l.count} like this. ${size(l.kind.od, u)}, ${size(l.kind.clr, u)} CLR ${kindName(l.kind, u)}. ${l.left < 1 ? 'Nothing left over.' : `${degrees(l.left, 0)} of bend left over.`}${sheetsFor(c, l) ? '' : ' Too big to print at true size.'}`, 3.2)
    const legs = legsShown(l, Infinity)
    const { k, map } = place(band(l.kind, 0, l.kind.angle, ...legs), MARGIN, y + 4.5, 44, 32.5)
    drawLayout(pen, l, map, k, { text: 2.5, legs })
    const at = [50, 78, 100, 126, 160].map((x) => MARGIN + x)
    let row = y + 7
    ;['Piece', 'Leg to keep', 'Angle', 'Along the outside', 'Along the inside'].forEach((h, i) => pen.text(at[i]!, row, h, 2.7, { gray: 0.4 }))
    pen.line(at[0]!, row + 1.8, width - MARGIN, row + 1.8, { width: 0.2 })
    rows.forEach((cells, i) => {
      row += 5.6
      cells.slice(1).forEach((t, q) => pen.text(at[q + 1]!, row, t, 3.3))
      names[i]!.forEach((t, q) => pen.text(at[0]!, row + q * 4.2, t, 3.3, { bold: true }))
      row += (names[i]!.length - 1) * 4.2
    })
    y += tall + 6
  })
  if (c.derived.layouts.length) {
    room(18)
    for (const l of wrap('Angles and tape distances start where the bend starts, at the left of each picture. A leg is measured from there or from where the bend stops, away from the bend. Cut every end square to the tube. The gaps between pieces allow for the saw and for dressing the faces flat.', 2.9, inner)) pen.text(MARGIN, (y += 3.8), l, 2.9, { gray: 0.3 })
    y += 9
  }
  for (const s of c.derived.stock) {
    room(24)
    pen.text(MARGIN, y, section(s.od, s.wall, u), 4.2, { bold: true })
    pen.text(
      width - MARGIN,
      y,
      `${s.bars.length} × ${length(c.settings.stock, u)}, ${length(s.total, u)} used in all`,
      3.2,
      { align: 'right' },
    )
    y += 3
    for (const b of s.bars) {
      room(12)
      let x = MARGIN
      const k = inner / c.settings.stock
      pen.rect(MARGIN, y, inner, 7, { width: 0.2, gray: 0.5 })
      for (const p of b.pieces) {
        pen.rect(x, y, p.length * k, 7, { width: 0.3, fill: 0.92 })
        const w = p.length * k
        if (w > 12) {
          pen.text(x + 1.2, y + 3, fitText(p.label, 2.4, w - 2), 2.4)
          pen.text(x + 1.2, y + 6, fitText(length(p.length, u), 2.4, w - 2), 2.4, { bold: true })
        }
        x += (p.length + c.settings.kerf) * k
      }
      y += 9
    }
    for (const p of s.tooLong) {
      room(6)
      pen.text(MARGIN, (y += 4), `${p.label} needs ${length(p.length, u)}, which is longer than your stock.`, 3.3, { bold: true })
      y += 2
    }
    y += 6
  }
  return pages
}

export type Section = 'cutlist' | 'bends' | 'templates'

/** Every page of the shop packet, in order. */
export function packet(c: Ctx, groups: Group[], sections: Section[] = ['cutlist', 'bends', 'templates']): Page[] {
  // A bend is shared between tubes, so its layout belongs to the job and not to any one part.
  const whole = groups.length === c.derived.groups.length
  return [
    ...(sections.includes('cutlist') ? cutList(c, groups) : []),
    ...(sections.includes('bends') ? groups.map((g) => bendSheet(c, g)) : []),
    ...(sections.includes('templates') ? [...(whole ? layoutPages(c) : []), ...templatePages(c, groups)] : []),
  ]
}
