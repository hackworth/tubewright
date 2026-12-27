import { create } from 'zustand'
import {
  type Derived,
  defaultSettings,
  defaultTube,
  derive,
  looksImperial,
  type EndSetting,
  type Joint,
  type Settings,
  type TubeSetting,
} from '../core/project'
import type { Import, ImportedTube } from '../core/step/import'
import { starterTooling, tidyTooling, type Tooling } from '../core/tooling'
import { load, save } from './storage'

export interface Project extends Import {
  name: string
  perTube: Record<string, TubeSetting>
}

interface State {
  project?: Project
  settings: Settings
  tooling: Tooling
  derived?: Derived
  selected?: string
  hovered?: string
  busy?: string
  error?: string
  /** Joint being looked at, pulled apart in the 3D view. */
  joint?: string
  dialog?: 'tooling' | 'bends' | 'export' | 'settings'
  /** Die to have open when the tooling dialog appears. */
  editDie?: string
  ready: boolean
  select: (id?: string) => void
  hover: (id?: string) => void
  show: (dialog?: State['dialog'], editDie?: string) => void
  dismiss: () => void
  open: (file: File) => Promise<void>
  openDemo: (which: 'cage' | 'header') => Promise<void>
  /** Look at a joint, or stop. */
  lookAt: (joint?: string) => void
  /** Set the order tubes are notched in at a joint. Without `ends`, go back to automatic. */
  setOrder: (joint: Joint, ends?: Joint['ends']) => void
  close: () => void
  setTube: (id: string, change: Partial<TubeSetting>) => void
  setEnd: (id: string, end: 'a' | 'b', change: Partial<EndSetting>) => void
  setSettings: (change: Partial<Settings>) => void
  setTooling: (tooling: Tooling) => void
}

const FILE_VERSION = 1
interface SavedProject {
  app: 'tubewright'
  version: number
  project: Project
  settings: Settings
}

const readStep = (data: ArrayBuffer): Promise<Import> =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ ok: true; result: Import } | { ok: false; error: string }>) => {
      worker.terminate()
      if (e.data.ok) resolve(e.data.result)
      else reject(new Error(e.data.error))
    }
    worker.onerror = (e) => {
      worker.terminate()
      // No message means the reader itself did not load, which is what happens to a page left open across a release.
      reject(new Error(e.message ? 'The file could not be read.' : 'Tubewright has been updated since you opened this page. Reload it, then open the file again.'))
    }
    worker.postMessage(data, [data])
  })

/** Carry choices over when the same model is exported again, matching tubes by name. */
function carryOver(old: Project | undefined, name: string, tubes: ImportedTube[]): Record<string, TubeSetting> {
  if (old?.name !== name) return {}
  const to = new Map<string, string>()
  for (const t of old.tubes) {
    const match = tubes.find((n) => n.name === t.name && Math.abs(n.od - t.od) < 0.1)
    if (match) to.set(t.id, match.id)
  }
  const out: Record<string, TubeSetting> = {}
  for (const [id, set] of Object.entries(old.perTube)) {
    const now = to.get(id)
    if (!now) continue
    const end = (e: EndSetting): EndSetting => ({ ...e, targets: e.targets.flatMap((t) => to.get(t) ?? []) })
    out[now] = { ...set, a: end(set.a), b: end(set.b) }
  }
  return out
}

export const useApp = create<State>((set, get) => {
  /** Work the parts out again after any change that affects them. */
  const update = (change: Partial<State>): void => {
    const next = { ...get(), ...change }
    const derived = next.project && derive(next.project.tubes, next.project.perTube, next.settings, next.tooling)
    set({ ...change, derived })
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const remember = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const { project, settings, tooling } = get()
      void save('state', { project, settings, tooling })
    }, 400)
  }

  const start = async (name: string, data: ArrayBuffer): Promise<void> => {
    set({ busy: `Reading ${name}`, error: undefined })
    try {
      const result = await readStep(data)
      const base = name.replace(/\.(step|stp)$/i, '')
      const { settings } = get()
      const units = settings.autoUnits && result.tubes.length ? (looksImperial(result.tubes) ? 'in' : 'mm') : settings.units
      update({
        settings: { ...settings, units },
        project: { ...result, name: base, perTube: carryOver(get().project, base, result.tubes) },
        selected: undefined,
        hovered: undefined,
        joint: undefined,
      })
      remember()
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) })
    } finally {
      set({ busy: undefined })
    }
  }

  void load<{ project?: Project; settings: Settings; tooling: Tooling }>('state').then((s) => {
    try {
      if (s && !get().project)
        update({ project: s.project, settings: { ...defaultSettings(), ...s.settings }, tooling: s.tooling ? tidyTooling(s.tooling) : starterTooling() })
    } catch {
      // Saved by an older version in a shape this one cannot use. Start fresh.
      set({ project: undefined, derived: undefined })
    }
    set({ ready: true })
  })

  return {
    settings: defaultSettings(),
    tooling: starterTooling(),
    ready: false,
    select(selected) {
      const { joint, derived } = get()
      // Picking another tube in the same joint keeps it pulled apart.
      const stay = derived?.joints.find((j) => j.id === joint)?.ends.some((e) => e.id === selected)
      set({ selected, joint: stay ? joint : undefined })
    },
    hover: (hovered) => set({ hovered }),
    show: (dialog, editDie) => set({ dialog, editDie }),
    dismiss: () => set({ error: undefined }),
    async open(file) {
      if (/\.json$/i.test(file.name)) {
        try {
          const s = JSON.parse(await file.text()) as SavedProject
          if (s.app !== 'tubewright' || !Array.isArray(s.project?.tubes)) throw new Error('That is not a Tubewright project file.')
          if (s.version > FILE_VERSION) throw new Error('That project was saved by a newer version of Tubewright.')
          update({ project: s.project, settings: { ...defaultSettings(), ...s.settings }, selected: undefined, joint: undefined, error: undefined })
          remember()
        } catch (e) {
          set({ error: e instanceof SyntaxError ? 'That is not a Tubewright project file.' : (e as Error).message })
        }
        return
      }
      if (!/\.(step|stp)$/i.test(file.name)) {
        set({ error: 'Open a .step or .stp file. Most CAD programs have it under Export or Save as.' })
        return
      }
      await start(file.name, await file.arrayBuffer())
    },
    async openDemo(which) {
      const r = await fetch(`./demo-${which}.step`)
      update({ settings: { ...get().settings, method: which === 'header' ? 'weld' : 'bend' } })
      await start(`Demo ${which}.step`, await r.arrayBuffer())
    },
    lookAt: (joint) => set({ joint }),
    setOrder(joint, ends) {
      const { project } = get()
      if (!project) return
      const perTube = { ...project.perTube }
      for (const [i, e] of (ends ?? joint.ends).entries()) {
        const tube = perTube[e.id] ?? defaultTube()
        const { rank: _, ...end } = tube[e.end]
        // Hand-picked notches would override the order. A miter or square cut is a different choice, so it stays.
        const mode = end.mode === 'cope' || end.mode === 'drawn' ? 'auto' : end.mode
        perTube[e.id] = { ...tube, [e.end]: ends ? { ...end, mode, rank: i } : end }
      }
      update({ project: { ...project, perTube } })
      remember()
    },
    close() {
      set({ project: undefined, derived: undefined, selected: undefined, joint: undefined, dialog: undefined })
      remember()
    },
    setTube(id, change) {
      const { project } = get()
      if (!project) return
      update({ project: { ...project, perTube: { ...project.perTube, [id]: { ...(project.perTube[id] ?? defaultTube()), ...change } } } })
      remember()
    },
    setEnd(id, end, change) {
      const now = get().project?.perTube[id] ?? defaultTube()
      get().setTube(id, { [end]: { ...now[end], ...change } })
    },
    setSettings(change) {
      update({ settings: { ...get().settings, ...change } })
      remember()
    },
    setTooling(tooling) {
      update({ tooling })
      remember()
    },
  }
})

export function projectFile(): string {
  const { project, settings } = useApp.getState()
  // Drop digits that are only rounding noise, to keep the file small.
  return JSON.stringify({ app: 'tubewright', version: FILE_VERSION, project, settings }, (_, v: unknown) =>
    typeof v === 'number' && !Number.isInteger(v) ? Number(v.toFixed(9)) : v,
  )
}


export function download(name: string, data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
