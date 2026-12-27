import { useEffect, useMemo, useRef, useState } from 'react'
import { length, section } from '../core/format'
import type { Part } from '../core/project'
import { activeBender } from '../core/tooling'
import { BendsDialog } from './BendsDialog'
import { ExportDialog, SettingsDialog, ToolingDialog } from './Dialogs'
import { Inspector } from './Inspector'
import { useApp } from './store'
import { Viewer } from './Viewer'

export function App(): React.JSX.Element {
  const s = useApp()
  const [over, setOver] = useState(false)
  const pick = useRef<HTMLInputElement>(null)

  useEffect(() => {
    // Files dropped anywhere are opened here instead of replacing the page.
    let depth = 0
    const files = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files')
    const enter = (e: DragEvent): void => {
      if (files(e)) setOver(++depth > 0)
    }
    const leave = (e: DragEvent): void => {
      if (files(e)) setOver(--depth > 0)
    }
    const move = (e: DragEvent): void => e.preventDefault()
    const drop = (e: DragEvent): void => {
      e.preventDefault()
      depth = 0
      setOver(false)
      const f = e.dataTransfer?.files[0]
      if (f) void useApp.getState().open(f)
    }
    addEventListener('dragenter', enter)
    addEventListener('dragleave', leave)
    addEventListener('dragover', move)
    addEventListener('drop', drop)
    return () => {
      removeEventListener('dragenter', enter)
      removeEventListener('dragleave', leave)
      removeEventListener('dragover', move)
      removeEventListener('drop', drop)
    }
  }, [])

  const bender = activeBender(s.tooling)
  return (
    <div className="app">
      <header className="bar">
        <h1>Tubewright</h1>
        {s.project && <span className="file">{s.project.name}</span>}
        {s.project && (
          <button
            className="quiet"
            onClick={() => {
              if (!Object.keys(s.project!.perTube).length || confirm('Close this project? Save it first from Print and export if you want to keep your changes.')) s.close()
            }}
          >
            Close
          </button>
        )}
        <nav>
          <a href="https://github.com/hackworth/tubewright" target="_blank" rel="noreferrer" aria-label="GitHub" title="GitHub">
            <GitHubMark />
          </a>
          <button onClick={() => pick.current?.click()}>Open</button>
          {s.settings.method === 'weld' ? (
            <button onClick={() => s.show('bends')}>Bends you can buy</button>
          ) : (
            <button onClick={() => s.show('tooling')}>Bender and dies{bender ? `: ${bender.name}` : ''}</button>
          )}
          <button onClick={() => s.show('settings')}>Settings</button>
          {s.project && (
            <button className="primary" disabled={!s.derived?.groups.length} onClick={() => s.show('export')}>
              Print and export
            </button>
          )}
        </nav>
        <input
          ref={pick}
          type="file"
          accept=".step,.stp,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void s.open(f)
            e.target.value = ''
          }}
        />
      </header>

      {s.error && (
        <div className="alert" role="alert">
          {s.error}
          <button className="quiet" onClick={s.dismiss}>
            Dismiss
          </button>
        </div>
      )}
      {s.project?.warnings.map((w) => (
        <div className="alert" key={w}>
          {w}
        </div>
      ))}

      {s.project ? (
        <main className="work">
          <PartList />
          <Viewer />
          <Inspector />
        </main>
      ) : (
        s.ready && !s.busy && <Welcome onOpen={() => pick.current?.click()} />
      )}

      {s.busy && (
        <div className="busy" role="status">
          {s.busy}
        </div>
      )}
      {over && <div className="drop">Drop a STEP file to open it</div>}
      {s.dialog === 'tooling' && <ToolingDialog />}
      {s.dialog === 'bends' && <BendsDialog />}
      {s.dialog === 'export' && s.derived && <ExportDialog />}
      {s.dialog === 'settings' && <SettingsDialog />}
    </div>
  )
}

/** GitHub's own mark, from Octicons (MIT). */
function GitHubMark(): React.JSX.Element {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943" />
    </svg>
  )
}

function Welcome({ onOpen }: { onOpen: () => void }): React.JSX.Element {
  const openDemo = useApp((s) => s.openDemo)
  return (
    <main className="welcome">
      <div>
        <h2>From CAD model to cut, bent and notched tube</h2>
        <p>
          Draw your frame in any CAD program and export it as STEP. Tubewright finds the tubes, checks them against your bender
          and dies, and gives you bend sheets, notch templates and a cut list.
        </p>
        <p>No bender? It can also break exhaust headers down into U-bends to buy, and show you how to cut and weld them.</p>
        <div className="welcome-actions">
          <button className="primary" onClick={onOpen}>
            Open a STEP file
          </button>
          <button onClick={() => void openDemo('cage')}>Demo cage</button>
          <button onClick={() => void openDemo('header')}>Demo header</button>
        </div>
        <p className="muted">Your files are read in this browser and never uploaded.</p>
      </div>
      <Unrolled />
    </main>
  )
}

/** A notched tube beside the same notch rolled out flat, which is the idea the whole app rests on. */
function Unrolled(): React.JSX.Element {
  const w = 300
  // A square T joint on a slightly bigger tube.
  const wave = (x: number): number => 6 + 88 * Math.sqrt(1.06 - Math.sin((x / w) * 2 * Math.PI) ** 2)
  const pts = Array.from({ length: 121 }, (_, i) => [(i * w) / 120, wave((i * w) / 120)] as const)
  return (
    <svg className="unrolled" viewBox="-10 0 330 250" role="img" aria-label="A notch drawn as a flat wrap template">
      <path className="paper" d={`M0,210 L${pts.map((p) => p.join()).join(' L')} L${w},210 Z`} />
      {[0, 1, 2, 3, 4].map((i) => (
        <line key={i} className={i % 4 ? 'thin' : 'scribe'} x1={(i * w) / 4} x2={(i * w) / 4} y1={wave((i * w) / 4)} y2={210} />
      ))}
      <polyline className="cut" points={pts.map((p) => p.join()).join(' ')} />
      {['0°', '90°', '180°', '270°', '360°'].map((t, i) => (
        <text key={t} x={(i * w) / 4} y={230} textAnchor="middle">
          {t}
        </text>
      ))}
    </svg>
  )
}

const worst = (p: Part): 'fail' | 'warn' | undefined =>
  p.checks.some((c) => c.level === 'fail') ? 'fail' : p.checks.some((c) => c.level === 'warn') ? 'warn' : undefined

function PartList(): React.JSX.Element {
  const project = useApp((s) => s.project)!
  const derived = useApp((s) => s.derived)!
  const settings = useApp((s) => s.settings)
  const selected = useApp((s) => s.selected)
  const hovered = useApp((s) => s.hovered)
  const select = useApp((s) => s.select)
  const hover = useApp((s) => s.hover)
  const list = useRef<HTMLElement>(null)
  const sets = useMemo(() => {
    const m = new Map<string, Part[]>()
    for (const p of derived.parts.values()) {
      if (p.skipped) continue
      const k = section(p.od, p.wall, settings)
      m.set(k, [...(m.get(k) ?? []), p])
    }
    return [...m].sort((a, b) => b[1][0]!.od - a[1][0]!.od)
  }, [derived, settings])
  const skipped = [...derived.parts.values()].filter((p) => p.skipped)

  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const item = (id: string, name: string, detail: string, state?: 'fail' | 'warn' | 'off'): React.JSX.Element => (
    <li key={id}>
      <button
        className={`${id === hovered ? 'hot ' : ''}${state === 'off' ? 'off' : ''}`}
        aria-current={id === selected}
        onClick={() => select(id === selected ? undefined : id)}
        onMouseEnter={() => hover(id)}
        onMouseLeave={() => hover(undefined)}
      >
        <span>{name}</span>
        <small>{detail}</small>
        {(state === 'fail' || state === 'warn') && <em className={state}>{state === 'fail' ? 'Cannot make' : 'Check'}</em>}
      </button>
    </li>
  )
  return (
    <nav className="parts" ref={list} aria-label="Tubes">
      {project.tubes.length === 0 && (
        <p className="note">No round tubes were found in this file. Tubes have to be solid bodies with a constant diameter.</p>
      )}
      {sets.map(([name, parts]) => (
        <section key={name}>
          <h3>{name}</h3>
          <ul>
            {parts.map((p) => {
              const welded = settings.method === 'weld' && p.weld && p.weld.pieces.length > 1
              const n = welded ? p.weld!.pieces.length : p.plan.steps.length
              const what = welded ? 'piece' : 'bend'
              return item(p.id, p.name, `${length(p.plan.cut, settings)}${n ? `, ${n} ${what}${n === 1 ? '' : 's'}` : ''}`, worst(p))
            })}
          </ul>
        </section>
      ))}
      {skipped.length > 0 && (
        <section>
          <h3>Left out</h3>
          <ul>{skipped.map((t) => item(t.id, t.name, section(t.od, t.wall, settings), 'off'))}</ul>
        </section>
      )}
    </nav>
  )
}
