/** Flat drawings in millimetres, with y running down the page. The preview and the PDF are both made from these. */
export interface Stroke {
  /** Line width in mm. 0 draws no line. */
  width?: number
  /** 0 is black, 1 is white. */
  gray?: number
  dash?: number[]
  /** Fill for closed shapes, same scale as `gray`. */
  fill?: number
}
export type Pt = readonly [number, number]
export type Item =
  | ({ kind: 'poly'; pts: Pt[]; closed?: boolean } & Stroke)
  | { kind: 'text'; x: number; y: number; text: string; size: number; bold?: boolean; align?: 'left' | 'center' | 'right'; turn?: number; gray?: number }

export interface Page {
  title: string
  width: number
  height: number
  items: Item[]
}

export class Pen {
  readonly items: Item[] = []
  line(x1: number, y1: number, x2: number, y2: number, s: Stroke = {}): void {
    this.items.push({ kind: 'poly', pts: [[x1, y1], [x2, y2]], ...s })
  }
  poly(pts: Pt[], s: Stroke & { closed?: boolean } = {}): void {
    if (pts.length > 1) this.items.push({ kind: 'poly', pts, ...s })
  }
  rect(x: number, y: number, w: number, h: number, s: Stroke = {}): void {
    this.poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], { ...s, closed: true })
  }
  /** `size` is the letter height in mm, roughly from baseline to the top of a capital, times 1.4. `y` is the baseline. */
  text(x: number, y: number, text: string, size: number, o: { bold?: boolean; align?: 'left' | 'center' | 'right'; turn?: number; gray?: number } = {}): void {
    this.items.push({ kind: 'text', x, y, text: printable(text), size, ...o })
  }
}

/** The PDF's built-in fonts only cover Western European characters. */
const printable = (s: string): string => s.replace(/[−‐-―]/g, '-').replace(/[‘’]/g, "'").replace(/[^\x20-\x7e\xa0-\xff]/g, '?')

/** Break text to a width. Uses an average letter width, which is close enough for notes. */
export function wrap(text: string, size: number, width: number): string[] {
  const max = Math.max(8, Math.floor(width / (size * 0.5)))
  const out: string[] = []
  let line = ''
  for (const w of text.split(/\s+/)) {
    if (line && line.length + 1 + w.length > max) {
      out.push(line)
      line = w
    } else line = line ? `${line} ${w}` : w
  }
  if (line) out.push(line)
  return out
}
export function fitText(text: string, size: number, width: number): string {
  const max = Math.max(4, Math.floor(width / (size * 0.52)))
  return text.length > max ? `${text.slice(0, max - 3)}...` : text
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const hex = (g: number): string => {
  const v = Math.round(g * 255).toString(16).padStart(2, '0')
  return `#${v}${v}${v}`
}
const n = (x: number): string => x.toFixed(3).replace(/\.?0+$/, '')

/** SVG markup at true size. */
export function toSvg(page: Page): string {
  const body = page.items.map((i) => {
    if (i.kind === 'text') {
      const anchor = { left: 'start', center: 'middle', right: 'end' }[i.align ?? 'left']
      const turn = i.turn ? ` transform="rotate(${n(i.turn)} ${n(i.x)} ${n(i.y)})"` : ''
      return `<text x="${n(i.x)}" y="${n(i.y)}" font-size="${n(i.size)}" text-anchor="${anchor}"${i.bold ? ' font-weight="700"' : ''} fill="${hex(i.gray ?? 0)}"${turn}>${esc(i.text)}</text>`
    }
    const pts = i.pts.map((p) => `${n(p[0])},${n(p[1])}`).join(' ')
    const width = i.width ?? 0.25
    const look = `fill="${i.fill === undefined ? 'none' : hex(i.fill)}" stroke="${width ? hex(i.gray ?? 0) : 'none'}" stroke-width="${n(width)}"${i.dash ? ` stroke-dasharray="${i.dash.join(' ')}"` : ''}`
    return `<${i.closed ? 'polygon' : 'polyline'} points="${pts}" ${look}/>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(page.width)}mm" height="${n(page.height)}mm" viewBox="0 0 ${n(page.width)} ${n(page.height)}" font-family="Helvetica, Arial, sans-serif" stroke-linejoin="round" stroke-linecap="round"><rect width="100%" height="100%" fill="#fff"/>${body.join('')}</svg>`
}

export async function toPdf(pages: Page[], title: string): Promise<Uint8Array<ArrayBuffer>> {
  const { jsPDF } = await import('jspdf')
  const first = pages[0]
  if (!first) throw new Error('There is nothing to print.')
  const orient = (p: Page): 'l' | 'p' => (p.width > p.height ? 'l' : 'p')
  const doc = new jsPDF({ unit: 'mm', format: [first.width, first.height], orientation: orient(first), compress: true })
  doc.setProperties({ title, creator: 'Tubewright' })
  // Ask PDF viewers not to shrink the page. Templates have to print at true size.
  doc.viewerPreferences({ PrintScaling: 'None' })
  doc.setLineJoin('round')
  doc.setLineCap('round')
  pages.forEach((page, k) => {
    if (k) doc.addPage([page.width, page.height], orient(page))
    for (const i of page.items) {
      if (i.kind === 'text') {
        const g = Math.round((i.gray ?? 0) * 255)
        doc.setFont('helvetica', i.bold ? 'bold' : 'normal')
        doc.setFontSize((i.size * 72) / 25.4)
        doc.setTextColor(g, g, g)
        // jsPDF aligns before it rotates, which puts turned text in the wrong place, so work out the start point here.
        const w = i.align && i.align !== 'left' ? doc.getTextWidth(i.text) * (i.align === 'center' ? 0.5 : 1) : 0
        const a = ((i.turn ?? 0) * Math.PI) / 180
        doc.text(i.text, i.x - w * Math.cos(a), i.y - w * Math.sin(a), { angle: -(i.turn ?? 0) })
        continue
      }
      const width = i.width ?? 0.25
      const g = Math.round((i.gray ?? 0) * 255)
      doc.setDrawColor(g, g, g)
      doc.setLineWidth(width || 0.01)
      doc.setLineDashPattern(i.dash ?? [], 0)
      if (i.fill !== undefined) {
        const f = Math.round(i.fill * 255)
        doc.setFillColor(f, f, f)
      }
      const [start, ...rest] = i.pts
      let from = start!
      const deltas = rest.map((p) => {
        const d = [p[0] - from[0], p[1] - from[1]]
        from = p
        return d
      })
      const style = i.fill === undefined ? 'S' : width ? 'FD' : 'F'
      doc.lines(deltas, start![0], start![1], [1, 1], style, !!i.closed)
    }
  })
  return new Uint8Array(doc.output('arraybuffer'))
}
