/**
 * Reader for the ISO 10303-21 ("Part 21") text encoding that STEP files use.
 *
 * Statements are split once, up front. Each one is only parsed when something asks for it, so a large file whose bulk
 * is geometry we never look at stays cheap.
 */

export class Ref {
  constructor(readonly id: number) {}
}
export class Enum {
  constructor(readonly name: string) {}
}
/** A typed parameter such as LENGTH_MEASURE(25.4). */
export class Typed {
  constructor(
    readonly type: string,
    readonly args: Value[],
  ) {}
}
export type Value = number | string | null | Ref | Enum | Typed | Value[]

/** One entity. A plain entity has a single part; a "complex" one has a part for each supertype. */
export interface Entity {
  id: number
  parts: Typed[]
}

export class StepFile {
  private readonly raw = new Map<number, string>()
  private readonly cache = new Map<number, Entity>()
  private readonly byType = new Map<string, number[]>()

  constructor(text: string) {
    if (!/^\s*(\/\*[\s\S]*?\*\/\s*)*ISO-10303-21/.test(text.slice(0, 4096).replace(/^\uFEFF/, ''))) {
      throw new Error('This is not a STEP file: it does not start with ISO-10303-21.')
    }
    this.split(text)
    if (this.raw.size === 0) throw new Error('This STEP file has no data in it.')
  }

  get size(): number {
    return this.raw.size
  }

  private split(text: string): void {
    const n = text.length
    let start = 0
    let i = 0
    let hasComment = false
    while (i < n) {
      const c = text.charCodeAt(i)
      if (c === 39 /* ' */) {
        const end = text.indexOf("'", i + 1)
        if (end < 0) break
        i = end + 1
      } else if (c === 47 /* / */ && text.charCodeAt(i + 1) === 42 /* * */) {
        const end = text.indexOf('*/', i + 2)
        if (end < 0) break
        hasComment = true
        i = end + 2
      } else if (c === 59 /* ; */) {
        this.statement(text.slice(start, i), hasComment)
        hasComment = false
        i++
        start = i
      } else i++
    }
  }

  private statement(s: string, hasComment: boolean): void {
    if (hasComment) s = s.replace(/'(?:[^']|'')*'|\/\*[\s\S]*?\*\//g, (m) => (m.startsWith("'") ? m : ' '))
    const m = /^\s*#(\d+)\s*=\s*/.exec(s)
    if (!m) return
    const id = Number(m[1])
    const body = s.slice(m[0].length)
    this.raw.set(id, body)
    const t = /^[A-Za-z0-9_]+/.exec(body)
    if (t) this.index(t[0].toUpperCase(), id)
    else {
      // Complex entity: index it under every part name.
      const bare = body.replace(/'(?:[^']|'')*'/g, "''")
      for (const p of bare.matchAll(/([A-Za-z][A-Za-z0-9_]*)\s*\(/g)) this.index(p[1]!.toUpperCase(), id)
    }
  }

  private index(type: string, id: number): void {
    const list = this.byType.get(type)
    if (!list) this.byType.set(type, [id])
    else if (list[list.length - 1] !== id) list.push(id)
  }

  all(type: string): Entity[] {
    return (this.byType.get(type) ?? []).map((id) => this.get(id))
  }

  has(id: number): boolean {
    return this.raw.has(id)
  }

  get(id: number): Entity {
    const hit = this.cache.get(id)
    if (hit) return hit
    const raw = this.raw.get(id)
    if (raw === undefined) throw new Error(`STEP entity #${id} is referenced but missing. The file may be cut short.`)
    const e: Entity = { id, parts: new Parser(raw, id).entity() }
    this.cache.set(id, e)
    return e
  }

  /** Follow a reference value. */
  deref(v: Value | undefined): Entity {
    if (!(v instanceof Ref)) throw new Error('Expected a reference to another STEP entity.')
    return this.get(v.id)
  }
}

export const typeOf = (e: Entity): string => e.parts[0]!.type
export const part = (e: Entity, type: string): Typed | undefined => e.parts.find((p) => p.type === type)
export const isRef = (v: Value | undefined): v is Ref => v instanceof Ref
export const num = (v: Value | undefined): number => {
  if (typeof v === 'number') return v
  if (v instanceof Typed) return num(v.args[0])
  throw new Error('Expected a number in the STEP file.')
}
export const list = (v: Value | undefined): Value[] => (Array.isArray(v) ? v : [])
export const str = (v: Value | undefined): string => (typeof v === 'string' ? v : '')
export const isTrue = (v: Value | undefined): boolean => v instanceof Enum && v.name === 'T'

class Parser {
  private i = 0
  constructor(
    private readonly s: string,
    private readonly id: number,
  ) {}

  entity(): Typed[] {
    this.ws()
    if (this.s[this.i] === '(') {
      this.i++
      const parts: Typed[] = []
      for (;;) {
        this.ws()
        if (this.s[this.i] === ')') return parts
        parts.push(this.typed())
      }
    }
    return [this.typed()]
  }

  private fail(): never {
    throw new Error(`Could not read STEP entity #${this.id}.`)
  }

  private ws(): void {
    while (this.i < this.s.length && this.s.charCodeAt(this.i) <= 32) this.i++
  }

  private typed(): Typed {
    const m = /[A-Za-z0-9_!]+/y
    m.lastIndex = this.i
    const r = m.exec(this.s)
    if (!r) this.fail()
    this.i = m.lastIndex
    this.ws()
    if (this.s[this.i] !== '(') this.fail()
    return new Typed(r[0].toUpperCase(), this.list())
  }

  private list(): Value[] {
    this.i++ // (
    const out: Value[] = []
    for (;;) {
      this.ws()
      const c = this.s[this.i]
      if (c === undefined) this.fail()
      if (c === ')') {
        this.i++
        return out
      }
      if (c === ',') {
        this.i++
        continue
      }
      out.push(this.value(c))
    }
  }

  private value(c: string): Value {
    if (c === '(') return this.list()
    if (c === '$' || c === '*') {
      this.i++
      return null
    }
    if (c === "'") {
      let end = this.i + 1
      for (;;) {
        end = this.s.indexOf("'", end)
        if (end < 0) this.fail()
        if (this.s[end + 1] !== "'") break
        end += 2
      }
      const v = this.s.slice(this.i + 1, end)
      this.i = end + 1
      return decodeString(v)
    }
    if (c === '"') {
      const end = this.s.indexOf('"', this.i + 1)
      if (end < 0) this.fail()
      const v = this.s.slice(this.i + 1, end)
      this.i = end + 1
      return v
    }
    const token = /#\s*\d+|\.[A-Za-z0-9_]+\.|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y
    token.lastIndex = this.i
    const r = token.exec(this.s)
    if (r) {
      this.i = token.lastIndex
      if (c === '#') return new Ref(Number(r[0].slice(1)))
      if (c === '.' && r[0].endsWith('.') && r[0].length > 1) return new Enum(r[0].slice(1, -1).toUpperCase())
      return Number(r[0])
    }
    return this.typed()
  }
}

/** Undo the string escapes defined by Part 21: '' for a quote, and \X\, \X2\ and \S\ for other characters. */
function decodeString(s: string): string {
  if (s.includes("''")) s = s.replaceAll("''", "'")
  if (!s.includes('\\')) return s
  return s
    .replace(/\\X2\\([0-9A-Fa-f]+)\\X0\\/g, (_, h: string) =>
      (h.match(/.{4}/g) ?? []).map((x) => String.fromCharCode(parseInt(x, 16))).join(''),
    )
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S\\(.)/g, (_, ch: string) => String.fromCharCode(ch.charCodeAt(0) + 128))
    .replaceAll('\\\\', '\\')
}
