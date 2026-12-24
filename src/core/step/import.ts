import { findTubes, type FoundTube, placePath } from '../recognize'
import { applyPt, type V3 } from '../vec'
import { readBodies } from './assembly'
import { StepFile } from './p21'

export interface ImportedTube extends FoundTube {
  id: string
  name: string
}
export interface OtherBody {
  name: string
  /** Edges, for showing the body as context. */
  edges: V3[][]
}
export interface Import {
  tubes: ImportedTube[]
  others: OtherBody[]
  warnings: string[]
}

/** Read a STEP file and pull out the tubes. Everything is in millimetres. */
export function importStep(text: string): Import {
  const { bodies, warnings } = readBodies(new StepFile(text))
  const tubes: ImportedTube[] = []
  const others: OtherBody[] = []
  const cache = new Map<number, FoundTube[]>()
  let failed = 0
  for (const b of bodies) {
    let found = cache.get(b.body.id)
    if (!found) {
      try {
        found = findTubes(b.geometry.faces(b.body))
      } catch {
        found = []
        failed++
      }
      cache.set(b.body.id, found)
    }
    if (found.length === 0) {
      try {
        const edges = b.geometry.wireframe(b.body).map((e) => e.map((p) => applyPt(b.place, p)))
        others.push({ name: b.name || 'Unnamed body', edges })
      } catch {
        // Already counted above.
      }
    }
    for (const t of found) tubes.push({ ...t, id: '', name: b.name, path: placePath(b.place, t.path) })
  }
  if (bodies.length === 0) warnings.push('There are no solid bodies in this file. Export solids, not a sketch or a mesh.')
  if (failed) warnings.push(`${failed} ${failed === 1 ? 'body' : 'bodies'} could not be read.`)

  // Names from CAD are often shared or missing, and every tube needs one that is safe to write on the part.
  const count = new Map<string, number>()
  for (const t of tubes) count.set(t.name, (count.get(t.name) ?? 0) + 1)
  const next = new Map<string, number>()
  tubes.forEach((t, i) => {
    t.id = `t${i + 1}`
    const base = t.name || 'Tube'
    if (!t.name || count.get(t.name)! > 1) {
      const n = (next.get(base) ?? 0) + 1
      next.set(base, n)
      t.name = `${base} ${n}`
    }
  })
  return { tubes, others, warnings }
}
