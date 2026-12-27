import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { nodes } from '../core/path'
import type { Joint, Part } from '../core/project'
import { mad, type V3 } from '../core/vec'
import { pieceSpots } from '../core/weld'
import { cutLine, referenceLine, tubeMesh, weldLine } from './mesh'
import { useApp } from './store'

const COLORS = {
  light: { tube: 0xb4bcc2, dim: 0xc9cfd3, hover: 0x8d9ad6, pick: 0x3a53c4, mate: 0x9fb0e8, fail: 0xc9665d, other: 0x9aa3a9, scribe: 0xffffff, cut: 0x1d2c78 },
  dark: { tube: 0x7d878f, dim: 0x5b646b, hover: 0x7f8edb, pick: 0x6f86ff, mate: 0x5668b5, fail: 0xc2655c, other: 0x5d676e, scribe: 0xffffff, cut: 0xdfe5ff },
}

class Scene {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 1, 1e6)
  private readonly controls: OrbitControls
  private readonly tubes = new Map<string, { part: Part; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> }>()
  private readonly marks = new THREE.Group()
  private others?: THREE.LineSegments
  private readonly watcher: ResizeObserver
  private labels: { at: THREE.Vector3; el: HTMLElement }[] = []
  private readonly box = new THREE.Box3()
  private down?: { x: number; y: number }
  private readonly scheme = matchMedia('(prefers-color-scheme: dark)')
  private paint: () => void = () => {}
  private readonly repaint = (): void => this.paint()

  constructor(
    private readonly host: HTMLElement,
    private readonly overlay: HTMLElement,
    private readonly onPick: (id?: string) => void,
    private readonly onHover: (id?: string) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio))
    host.prepend(this.renderer.domElement)
    this.camera.up.set(0, 0, 1)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.addEventListener('change', this.draw)
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a9299, 2.1), this.camera, this.marks)
    const key = new THREE.DirectionalLight(0xffffff, 1.9)
    key.position.set(-0.6, 0.9, 1)
    this.camera.add(key)
    this.watcher = new ResizeObserver(this.resize)
    this.watcher.observe(host)
    this.scheme.addEventListener('change', this.repaint)
    const c = this.renderer.domElement
    c.addEventListener('pointerdown', (e) => (this.down = { x: e.clientX, y: e.clientY }))
    c.addEventListener('pointerup', (e) => {
      // A drag turns the view. Only a click picks.
      if (this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 4) this.onPick(this.pick(e))
      this.down = undefined
    })
    c.addEventListener('pointermove', (e) => {
      if (e.buttons || e.pointerType === 'touch') return
      const id = this.pick(e)
      c.style.cursor = id ? 'pointer' : ''
      this.onHover(id)
    })
    c.addEventListener('pointerleave', () => this.onHover(undefined))
  }

  private pick(e: PointerEvent): string | undefined {
    const r = this.renderer.domElement.getBoundingClientRect()
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera)
    return ray.intersectObjects([...this.tubes.values()].map((t) => t.mesh), false)[0]?.object.name
  }

  private readonly resize = (): void => {
    const { clientWidth: w, clientHeight: h } = this.host
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.draw()
  }

  private readonly draw = (): void => {
    this.renderer.render(this.scene, this.camera)
    const { clientWidth: w, clientHeight: h } = this.host
    for (const l of this.labels) {
      const p = l.at.clone().project(this.camera)
      l.el.style.transform = `translate(-50%, -50%) translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px)`
      l.el.style.display = p.z < 1 ? '' : 'none'
    }
  }

  /** Swap in new parts, reusing the ones that have not changed shape. */
  setParts(parts: Map<string, Part>): void {
    for (const [id, t] of this.tubes)
      if (!parts.has(id)) {
        this.scene.remove(t.mesh)
        t.mesh.geometry.dispose()
        this.tubes.delete(id)
      }
    for (const [id, part] of parts) {
      const m = tubeMesh(part)
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(m.position, 3))
      g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3))
      g.setIndex(new THREE.BufferAttribute(m.index, 1))
      const old = this.tubes.get(id)
      if (old) {
        old.mesh.geometry.dispose()
        old.mesh.geometry = g
        old.part = part
      } else {
        const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ metalness: 0.25, roughness: 0.55 }))
        mesh.name = id
        this.scene.add(mesh)
        this.tubes.set(id, { part, mesh })
      }
    }
  }

  setOthers(edges: V3[][]): void {
    if (this.others) {
      this.scene.remove(this.others)
      this.others.geometry.dispose()
    }
    const pts: number[] = []
    for (const e of edges) for (let i = 1; i < e.length; i++) pts.push(...e[i - 1]!, ...e[i]!)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
    this.others = new THREE.LineSegments(g, new THREE.LineBasicMaterial())
    this.scene.add(this.others)
  }

  setLook(selected: string | undefined, hovered: string | undefined, joint?: Joint): void {
    this.paint = () => {
      const c = this.scheme.matches ? COLORS.dark : COLORS.light
      const part = selected ? this.tubes.get(selected)?.part : undefined
      const inJoint = new Map(joint?.ends.map((e) => [e.id, e.end]))
      const spread = joint ? 2.2 * Math.max(...joint.ends.map((e) => this.tubes.get(e.id)?.part.od ?? 0)) : 0
      const mates = new Set([...(part?.a.targets ?? []), ...(part?.b.targets ?? [])])
      for (const [id, t] of this.tubes) {
        const failed = !t.part.skipped && t.part.checks.some((k) => k.level === 'fail')
        // Fade what is in the way of the selected tube.
        const moved = inJoint.get(id)
        const out = moved && t.part[moved].frame.out
        // Slide each tube back out of the joint, so its notch can be seen.
        if (out) t.mesh.position.set(-out[0] * spread, -out[1] * spread, -out[2] * spread)
        else t.mesh.position.set(0, 0, 0)
        const opacity = joint ? (moved || joint.past.includes(id) ? 1 : 0.08) : id === selected || id === hovered ? 1 : part ? (mates.has(id) ? 0.55 : 0.2) : t.part.skipped ? 0.25 : 1
        t.mesh.material.transparent = opacity < 1
        t.mesh.material.depthWrite = opacity === 1
        t.mesh.material.opacity = opacity
        t.mesh.material.needsUpdate = true
        t.mesh.material.color.set(
          id === selected ? c.pick : id === hovered ? c.hover : joint ? c.tube : mates.has(id) ? c.mate : failed ? c.fail : part ? c.dim : c.tube,
        )
      }
      if (this.others) (this.others.material as THREE.LineBasicMaterial).color.set(c.other)

      this.marks.traverse((o) => o instanceof THREE.Line && (o.geometry.dispose(), (o.material as THREE.Material).dispose()))
      this.marks.clear()
      for (const l of this.labels) l.el.remove()
      this.labels = []
      const label = (p: V3, text: string, kind: string): void => {
        const el = document.createElement('div')
        el.className = `tag ${kind}`
        el.textContent = text
        this.overlay.append(el)
        this.labels.push({ at: new THREE.Vector3(...p), el })
      }
      joint?.ends.forEach((e, i) => {
        const t = this.tubes.get(e.id)?.part
        if (t) label(mad(t[e.end].frame.p, t[e.end].frame.out, -spread - 2.5 * t.od), `${i + 1}`, 'bend')
      })
      const line = (pts: V3[], color: number): void => {
        const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p)))
        this.marks.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color })))
      }
      // Where the pieces of a welded tube meet.
      if (!joint)
        for (const { part: t } of this.tubes.values())
          if (t.weld && !t.skipped && (!part || part === t)) for (const s of t.weld.welds) line(weldLine(t, s), c.cut)
      if (part && !joint) {
        line(referenceLine(part), c.scribe)
        for (const end of ['a', 'b'] as const) line(cutLine(part, end), c.cut)
        const all = nodes(part.path)
        if (part.weld) {
          label(all[0]!, 'A', 'end')
          label(all[all.length - 1]!, 'B', 'end')
          for (const s of pieceSpots(part.segs, part.weld, part.a.profile.max)) label(s.out ? mad(s.p, s.out, part.od * 0.9) : s.p, `${s.number}`, 'bend')
        } else
        all.forEach((p, i) => {
          if (i === 0) label(p, 'A', 'end')
          else if (i === all.length - 1) label(p, 'B', 'end')
          else label(p, `${part.plan.fromB ? part.plan.steps.length - i + 1 : i}`, 'bend')
        })
      }
      this.draw()
    }
    this.paint()
  }

  fit(id?: string): void {
    this.box.makeEmpty()
    const one = id ? this.tubes.get(id) : undefined
    for (const t of one ? [one] : this.tubes.values()) this.box.expandByObject(t.mesh)
    if (this.box.isEmpty() && this.others) this.box.expandByObject(this.others)
    if (this.box.isEmpty()) return
    const s = this.box.getBoundingSphere(new THREE.Sphere())
    const dir = this.camera.position.clone().sub(this.controls.target)
    if (dir.lengthSq() < 1e-6 || !one) dir.set(1.1, -1.5, 0.8)
    const half = Math.tan((this.camera.fov * Math.PI) / 360) * Math.min(1, this.camera.aspect)
    const d = s.radius / Math.sin(Math.atan(half))
    this.controls.target.copy(s.center)
    this.camera.position.copy(s.center).addScaledVector(dir.normalize(), d * (this.camera.aspect > 1 ? 0.92 : 1))
    this.camera.near = Math.max(0.5, d / 500)
    this.camera.far = d * 20
    this.camera.updateProjectionMatrix()
    this.controls.update()
    this.draw()
  }

  /** Move in on a joint, keeping the direction it is seen from. */
  focus(joint: Joint): void {
    const parts = joint.ends.flatMap((e) => this.tubes.get(e.id)?.part ?? [])
    const first = joint.ends[0] && this.tubes.get(joint.ends[0].id)?.part[joint.ends[0].end].frame.p
    if (!first) return
    const reach = 6.5 * Math.max(...parts.map((p) => p.od))
    const dir = this.camera.position.clone().sub(this.controls.target).normalize()
    this.controls.target.set(...first)
    const half = Math.tan((this.camera.fov * Math.PI) / 360) * Math.min(1, this.camera.aspect)
    this.camera.position.copy(this.controls.target).addScaledVector(dir, reach / Math.sin(Math.atan(half)))
    this.controls.update()
    this.draw()
  }

  dispose(): void {
    this.watcher.disconnect()
    this.scheme.removeEventListener('change', this.repaint)
    this.controls.dispose()
    for (const t of this.tubes.values()) {
      t.mesh.geometry.dispose()
      t.mesh.material.dispose()
    }
    for (const l of this.labels) l.el.remove()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}

export function Viewer(): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const overlay = useRef<HTMLDivElement>(null)
  const scene = useRef<Scene>(undefined)
  const fitted = useRef<unknown>(undefined)
  const project = useApp((s) => s.project)
  const derived = useApp((s) => s.derived)
  const selected = useApp((s) => s.selected)
  const hovered = useApp((s) => s.hovered)
  const jointId = useApp((s) => s.joint)
  const welded = !!(selected && derived?.parts.get(selected)?.weld?.pieces.length)
  const joint = derived?.joints.find((j) => j.id === jointId)
  const select = useApp((s) => s.select)
  const hover = useApp((s) => s.hover)

  useEffect(() => {
    const s = new Scene(host.current!, overlay.current!, select, hover)
    scene.current = s
    fitted.current = undefined
    return () => {
      s.dispose()
      scene.current = undefined
    }
  }, [select, hover])

  useEffect(() => {
    if (!derived || !scene.current) return
    scene.current.setParts(derived.parts)
    if (fitted.current !== project?.tubes) {
      scene.current.setOthers(project?.others.flatMap((o) => o.edges) ?? [])
      scene.current.fit()
      fitted.current = project?.tubes
    }
  }, [derived, project])

  useEffect(() => scene.current?.setLook(selected, hovered, joint), [derived, selected, hovered, joint])

  const jointRef = useRef(joint)
  jointRef.current = joint
  // Move the camera when a joint is opened, but not each time its order changes.
  useEffect(() => {
    if (jointRef.current) scene.current?.focus(jointRef.current)
  }, [jointId])

  return (
    <div className="viewer" ref={host}>
      <div className="tags" ref={overlay} aria-hidden="true" />
      <div className="viewer-tools">
        {selected && <button onClick={() => scene.current?.fit(selected)}>Zoom to tube</button>}
        <button onClick={() => scene.current?.fit()}>Fit all</button>
      </div>
      {joint && <p className="viewer-key">Pulled apart to show the notches. Numbers are the order they are fitted in.</p>}
      {selected && !joint && (
        <p className="viewer-key">
          {welded ? 'Rings are welds. Numbers are the pieces, counted from end A.' : 'The white line is the reference line: 0° for every bend and notch.'}
        </p>
      )}
    </div>
  )
}
