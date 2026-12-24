import { zipSync } from 'fflate'
import { ENDS } from '../core/cope'
import { cutListCsv, partCsv } from './csv'
import { toPdf } from './drawing'
import { tubeDxf, wrapDxf } from './dxf'
import { type Ctx, packet } from './sheets'

export const safeName = (s: string): string => s.replace(/[^\p{L}\p{N} ._-]+/gu, '_').replace(/^\.+/, '').trim().slice(0, 80) || 'part'

/** Everything for the whole project in one zip. */
export async function bundle(c: Ctx): Promise<Uint8Array<ArrayBuffer>> {
  const text = new TextEncoder()
  const files: Record<string, Uint8Array> = {}
  const groups = c.derived.groups
  files['Shop packet.pdf'] = await toPdf(packet(c, groups), c.project)
  files['Cut list.csv'] = text.encode(cutListCsv(c.derived, c.settings))
  const used = new Set<string>()
  for (const g of groups) {
    const base = safeName(g.part.name)
    let name = base
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} (${i})`
    used.add(name.toLowerCase())
    files[`Parts/${name}/${name}.csv`] = text.encode(partCsv(g.part, c.settings))
    files[`Parts/${name}/${name} flat.dxf`] = text.encode(tubeDxf(g.part, c.settings))
    for (const end of ENDS)
      if (g.part[end].mode !== 'square')
        files[`Parts/${name}/${name} end ${end.toUpperCase()} wrap.dxf`] = text.encode(wrapDxf(g.part, end, c.settings))
  }
  return zipSync(files) as Uint8Array<ArrayBuffer>
}
