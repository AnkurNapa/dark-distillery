import { useState } from 'react'
import { Scene } from './twin/Scene'
import { AssetCard, InsightList, Kpis } from './ops/panels'
import { SPEEDS, useProcessData } from './sim/useProcessData'
import { useTheme } from './ops/useTheme'
import './styles/global.css'

function clock(min: number): string {
  const h = Math.floor(min / 60) % 24
  const m = Math.floor(min % 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export default function App() {
  const { state, readings, insights, speedIndex, setSpeedIndex, settled, settle } = useProcessData()
  const [selected, setSelected] = useState<string | null>('SS-01')
  const { theme, toggle } = useTheme()

  const decisions = insights.filter((i) => i.kind === 'escalate' && !settled[i.id]).length
  const autos = insights.filter((i) => i.kind === 'auto').length

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="eyebrow">Malt spirit, dark plant</span>
          <h1>
            Dark Distillery <span>/ single operator control</span>
          </h1>
        </div>

        <div className="crew">
          <div className="stat">
            <span className="k">Plant clock</span>
            <span className="v">{clock(state.clock + 6 * 60)}</span>
          </div>
          <div className="stat">
            <span className="k">Running unattended</span>
            <span className="v">{autos} loops</span>
          </div>
          <div className="stat">
            <span className="k">Needs you</span>
            <span className={`v${decisions > 0 ? ' alarm' : ''}`}>
              {decisions === 0 ? 'nothing' : `${decisions} decision${decisions > 1 ? 's' : ''}`}
            </span>
          </div>
          <button
            className="themetoggle"
            type="button"
            onClick={toggle}
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
            title={theme === 'light' ? 'Night shift' : 'Day office'}
          >
            {theme === 'light' ? (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
              </svg>
            ) : (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" />
              </svg>
            )}
            {theme === 'light' ? 'Night' : 'Day'}
          </button>

          <div className="speed">
            {SPEEDS.map((sp, i) => (
              <button
                key={sp.label}
                type="button"
                aria-pressed={i === speedIndex}
                onClick={() => setSpeedIndex(i)}
              >
                {sp.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="body">
        <main className="stage">
          <Scene
            state={state}
            insights={insights}
            selected={selected}
            onSelect={setSelected}
            theme={theme}
          />

          <div className="stage-legend">
            <span><i style={{ background: 'var(--pass)' }} />middle cut</span>
            <span><i style={{ background: 'var(--warn)' }} />feints</span>
            <span><i style={{ background: 'var(--fail)' }} />foreshots or alarm</span>
            <span><i style={{ background: 'var(--auto)' }} />despatch</span>
          </div>

          {selected && <AssetCard s={state} id={selected} onClose={() => setSelected(null)} />}
          <p className="hint">drag to orbit &middot; scroll to zoom &middot; click a vessel</p>
        </main>

        <aside className="rail">
          <div className="rail-head">
            <h2>Live</h2>
            <span className="count">from the historian</span>
          </div>
          <Kpis readings={readings} />

          <div className="rail-head">
            <h2>Proactive</h2>
            <span className="count">{insights.length} open</span>
          </div>
          <InsightList
            insights={insights}
            settled={settled}
            onSettle={settle}
            onFocus={setSelected}
            focused={selected}
          />
        </aside>
      </div>

      <footer className="footer">
        <span>Spirit side, wash still to loading bay</span>
        <span className="disc">
          Simulated plant on the <em>useProcessData</em> seam, not a connection to a live plant. Instrument
          tags are <em>proposed</em> in a site instrument schedule and are not installed. Autonomy
          bands are placeholders and need a HAZOP and a name against every row before any of this
          runs a real still.
        </span>
      </footer>
    </div>
  )
}
