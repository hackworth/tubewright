/**
 * Builds the demo model and the test fixtures with OpenCascade, so the tests check this project against a CAD kernel it
 * shares no code with. The output is committed. To run it again:
 *
 *   npm install --no-save replicad replicad-opencascadejs
 *   node scripts/make-fixtures.mjs
 */
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(join(process.env.KERNEL_DIR ?? root, 'x.js'))
const load = (id) => import(pathToFileURL(require.resolve(id)).href)
const r = await load('replicad')
const kernel = await load('replicad-opencascadejs')
const init = kernel.default?.default ?? kernel.default
const wasm = require.resolve('replicad-opencascadejs').replace(/\.[cm]?js$/, '.wasm')
r.setOC(await init({ locateFile: () => wasm }))

const sub = (a, b) => a.map((x, i) => x - b[i])
const add = (a, b, k = 1) => a.map((x, i) => x + b[i] * k)
const len = (a) => Math.hypot(...a)
const unit = (a) => a.map((x) => x / len(a))
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0)

/** Lines through the nodes, joined by arcs. `radii` is one radius for all of them, or a list with one each. */
function spine(nodes, radii) {
  const edges = []
  let at = nodes[0]
  for (let i = 1; i < nodes.length - 1; i++) {
    const d1 = unit(sub(nodes[i], nodes[i - 1]))
    const d2 = unit(sub(nodes[i + 1], nodes[i]))
    const angle = Math.acos(dot(d1, d2))
    const clr = Array.isArray(radii) ? radii[i - 1] : radii
    const t = clr * Math.tan(angle / 2)
    const p = add(nodes[i], d1, -t)
    const q = add(nodes[i], d2, t)
    const toCenter = unit(sub(d2, d1))
    const mid = add(nodes[i], toCenter, clr / Math.cos(angle / 2) - clr)
    // Bends that touch have no straight between them.
    if (len(sub(p, at)) > 1e-4) edges.push(r.makeLine(at, p))
    edges.push(r.makeThreePointArc(p, mid, q))
    at = q
  }
  edges.push(r.makeLine(at, nodes[nodes.length - 1]))
  return r.assembleWire(edges)
}

function rod(nodes, clr, radius) {
  const dir = unit(sub(nodes[1], nodes[0]))
  if (nodes.length === 2) return r.makeCylinder(radius, len(sub(nodes[1], nodes[0])), nodes[0], dir)
  const ring = r.assembleWire([r.makeCircle(radius, nodes[0], dir)])
  return r.genericSweep(ring, spine(nodes, clr), { frenet: false })
}

/** A tube whose centerline runs through `nodes`. */
export const tube = (nodes, { od, wall, clr = 0 }) => rod(nodes, clr, od / 2).cut(rod(nodes, clr, od / 2 - wall))

async function save(path, shapes, units = 'mm') {
  const blob = r.exportSTEP(shapes, { unit: units, modelUnit: units })
  const text = (await blob.text()).replace(/FILE_NAME\([\s\S]*?\);/, "FILE_NAME('fixture.step','2026-01-01T00:00:00',(''),(''),'','','');")
  writeFileSync(join(root, path), text)
  console.log(path, `${Math.round(text.length / 1024)} KB`)
}

mkdirSync(join(root, 'test/fixtures'), { recursive: true })

// ---- demo: a small buggy cage, drawn centerline to centerline in inches -----------------------------------------------
{
  const main = { od: 1.75, wall: 0.12, clr: 6 }
  const light = { od: 1.5, wall: 0.095, clr: 4.5 }
  const side = (s) => (p) => [p[0], p[1] * s, p[2]]
  const shapes = [
    {
      name: 'Main hoop',
      shape: tube([[0, -25, 0], [0, -25, 28], [0, -17, 46], [0, 17, 46], [0, 25, 28], [0, 25, 0]], main),
    },
  ]
  for (const [label, s] of [['left', 1], ['right', -1]]) {
    const m = side(s)
    shapes.push(
      { name: `Down bar ${label}`, shape: tube([[0, 12, 46], [28, 13, 44.5], [46, 20, 16], [48, 20.5, 0]].map(m), main) },
      { name: `Sill ${label}`, shape: tube([[0, 25, 3], [47.625, 20.40625, 3]].map(m), main) },
      { name: `Door bar ${label}`, shape: tube([[0, 25, 18], [14, 27, 11], [34, 25, 11], [46.5, 20.125, 12]].map(m), { ...light, clr: [4.5, 6] }) },
      { name: `Rear brace ${label}`, shape: tube([[0, 19, 41.5], [-38, 19, 2]].map(m), light) },
      { name: `Hoop foot ${label}`, shape: r.makeBaseBox(4, 4, 0.1875).translate(0, 25 * s, -0.1875) },
      { name: `Front foot ${label}`, shape: r.makeBaseBox(4, 4, 0.1875).translate(48, 20.5 * s, -0.1875) },
    )
  }
  shapes.push(
    { name: 'Dash bar', shape: tube([[40.947368, -18.035088, 24], [40.947368, 18.035088, 24]], main) },
    { name: 'Hoop diagonal', shape: tube([[0, -25, 6], [0, 21, 37]], light) },
    { name: 'Rear cross', shape: tube([[-38, -19, 2], [-38, 19, 2]], light) },
  )
  await save('public/demo-cage.step', shapes, 'inch')
}

// ---- joints where several tubes land on the same spot, in inches --------------------------------------------------
{
  const chord = { od: 1.75, wall: 0.12 }
  const brace = { od: 1.5, wall: 0.095 }
  const light = { od: 1.25, wall: 0.065 }
  const member = (name, a, b, size) => ({ name, shape: tube([a, b], size) })
  await save('test/fixtures/crowded-joint.step', [
    member('Chord', [-30, 0, 0], [30, 0, 0], chord),
    // Four tubes meet at one point on the chord.
    member('Post', [0, 0, 0], [0, 0, 24], brace),
    member('Brace left', [0, 0, 0], [-20, 0, 24], brace),
    member('Brace right', [0, 0, 0], [20, 0, 24], brace),
    member('Outrigger', [0, 0, 0], [0, 20, 12], light),
    member('Top rail', [-20, 0, 24], [20, 0, 24], brace),
    // Three tubes meet at a free corner with nothing running through it.
    member('Cross tube', [-20, 0, 24], [-20, 20, 24], brace),
  ], 'inch')
}

// ---- demo: a header for a small four, in inches, to be made from bought U-bends -----------------------------------------
{
  const primary = { od: 1.625, wall: 0.065, clr: 2.5 }
  // The two sides are mirror images about the middle of the head.
  const middle = 6.6
  const side = (s) => (p) => [middle + (p[0] - middle) * s, p[1], p[2]]
  const outer = [[0, 0, 0], [0, 3.4, 0], [5.725, 5, -10.5], [5.725, 5, -20]]
  const inner = [[4.4, 0, 0], [4.4, 5.6, 0], [2.9, 7.6, -5.5], [5.725, 6.75, -11.5], [5.725, 6.75, -20]]
  await save('public/demo-header.step', [
    { name: 'Primary 1', shape: tube(outer, primary) },
    { name: 'Primary 2', shape: tube(inner, primary) },
    { name: 'Primary 3', shape: tube(inner.map(side(-1)), primary) },
    { name: 'Primary 4', shape: tube(outer.map(side(-1)), primary) },
    { name: 'Head flange', shape: r.makeBaseBox(16.4, 0.375, 2.6).translate(middle, 0, -1.3) },
  ], 'inch')
}

// ---- bends that touch, with no straight between them ---------------------------------------------------------------------
{
  // Corner to corner is exactly the two setbacks, so the arcs meet.
  const back = (deg) => 63.5 * Math.tan((deg * Math.PI) / 360)
  const [a, b, c] = [[0, 0, 0], [100, 0, 0], [100, back(90) + back(60), 0]]
  const out = [Math.cos(Math.PI / 6) * 0.6, 0.5, Math.cos(Math.PI / 6) * 0.8]
  await save('test/fixtures/touching.step', [{ name: 'Touching', shape: tube([a, b, c, add(c, out, 200)], { od: 41.275, wall: 1.651, clr: 63.5 }) }])
}

// ---- a tube bent in three planes ---------------------------------------------------------------------------------------
await save('test/fixtures/three-plane.step', [
  { name: 'Three plane', shape: tube([[0, 0, 0], [300, 0, 0], [300, 250, 0], [300, 250, 400], [100, 420, 500]], { od: 38.1, wall: 2.41, clr: 114.3 }) },
])

// ---- one tube bent on two dies ------------------------------------------------------------------------------------------
await save('test/fixtures/two-radii.step', [
  { name: 'Two radii', shape: tube([[0, 0, 0], [350, 0, 0], [350, 350, 0], [350, 350, 400], [100, 420, 600]], { od: 44.45, wall: 3.048, clr: [152.4, 114.3, 152.4] }) },
])

// ---- solid bars, as people often draw them to keep a frame model light ---------------------------------------------------
await save('test/fixtures/solid-bars.step', [
  { name: 'Post', shape: rod([[0, 0, 0], [0, 0, 500]], 0, 20) },
  { name: 'Rail', shape: rod([[0, 0, 250], [400, 0, 250]], 0, 16) },
])

// ---- copes cut by the kernel, to compare with ours ---------------------------------------------------------------------
{
  const angled = (deg, offset, od, R) => {
    const a = (deg * Math.PI) / 180
    const branch = tube([[300 * Math.cos(a), offset, 300 * Math.sin(a)], [0, offset, 0]], { od, wall: 3 })
    return branch.cut(r.makeCylinder(R, 800, [-400, 0, 0], [1, 0, 0]))
  }
  const target = (R) => tube([[-400, 0, 0], [400, 0, 0]], { od: 2 * R, wall: 3 })
  for (const [name, deg, offset, od, R] of [
    ['cope-90', 90, 0, 44.45, 22.225],
    ['cope-50-offset', 50, 6, 38.1, 22.225],
  ])
    await save(`test/fixtures/${name}.step`, [
      { name: 'Branch', shape: angled(deg, offset, od, R) },
      { name: 'Header', shape: target(R) },
    ])
  // Landing on the outside of a bend.
  const nodes = [[-300, 0, -300], [0, 0, 0], [300, 0, -300]]
  const branch = tube([[0, 0, 300], [0, 0, -63]], { od: 38.1, wall: 3 })
  await save('test/fixtures/cope-on-bend.step', [
    { name: 'Branch', shape: branch.cut(rod(nodes, 152.4, 22.225)) },
    { name: 'Header', shape: tube(nodes, { od: 44.45, wall: 3, clr: 152.4 }) },
  ])
}

// ---- every tube welded into one solid ----------------------------------------------------------------------------------
{
  const at = (x) => tube([[x, 0, 0], [x, 0, 400]], { od: 30, wall: 2 })
  const rail = tube([[-200, 0, 0], [200, 0, 0]], { od: 40, wall: 2 })
  await save('test/fixtures/fused.step', [{ name: 'Weldment', shape: rail.fuse(at(-100)).fuse(at(100)) }])
}
