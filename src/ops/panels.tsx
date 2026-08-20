/**
 * Operator surfaces: what the one person on shift actually reads.
 *
 * Rule applied throughout: no number appears without the tag it came from.
 * A control room that cannot answer "where did that come from" does not get trusted,
 * and an untrusted number gets ignored on the night it matters.
 */

import type { Insight, InsightKind, Severity } from '../agent/insights'
import { CUT_POLICY, TAG, type PlantState, type Reading } from '../sim/plant'
import { lpl } from '../domain/units'

const KIND_LABEL: Record<InsightKind, string> = {
  predict: 'Predicted',
  recommend: 'Recommend',
  auto: 'Automatic',
  escalate: 'Decide',
}

function fmt(n: number, dp = 0): string {
  return n.toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp })
}

function eta(min?: number): string {
  if (min === undefined || !Number.isFinite(min)) return ''
  if (min < 90) return `${Math.round(min)} min`
  if (min < 2880) return `${(min / 60).toFixed(1)} h`
  return `${Math.round(min / 1440)} d`
}

/* ── KPI tiles ─────────────────────────────────────────────────────────── */
export function Kpis({ readings }: { readings: Reading[] }) {
  const pick = ['DT-101', 'LT-201', 'DT-301', 'TT-202']
  const shown = pick
    .map((t) => readings.find((r) => r.tag === t))
    .filter((r): r is Reading => Boolean(r))

  return (
    <div className="kpis">
      {shown.map((r) => (
        <div className="kpi" key={String(r.tag)}>
          <div className="k">{r.label}</div>
          <div className="v">
            {fmt(r.value, r.unit === '% ABV' || r.unit === 'C' ? 2 : 0)}
            <small>{r.unit}</small>
          </div>
          <div className="src">{r.tag}</div>
        </div>
      ))}
    </div>
  )
}

/* ── proactive stack ───────────────────────────────────────────────────── */
export function InsightList({
  insights,
  settled,
  onSettle,
  onFocus,
  focused,
}: {
  insights: Insight[]
  settled: Record<string, 'accepted' | 'overridden'>
  onSettle: (id: string, how: 'accepted' | 'overridden') => void
  onFocus: (asset: string) => void
  focused: string | null
}) {
  if (insights.length === 0) {
    return <p className="quiet">Plant is inside every band. Nothing needs you.</p>
  }

  return (
    <div className="insights">
      {insights.map((i) => (
        <button
          key={i.id}
          className={`ins s-${i.severity as Severity}${focused === i.asset ? ' on' : ''}`}
          onClick={() => onFocus(i.asset)}
          type="button"
        >
          <div className="ins-top">
            <span className={`kind k-${i.kind}`}>{KIND_LABEL[i.kind]}</span>
            <span className="ins-asset" style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 9.5, color: 'var(--text-faint)' }}>
              {i.asset}
            </span>
            {i.etaMin !== undefined && <span className="eta">{eta(i.etaMin)}</span>}
          </div>

          <h3>{i.title}</h3>
          <p>{i.detail}</p>

          {i.action && <div className="action">{i.action}</div>}
          {i.cost && <div className="cost">Cost of doing nothing: {i.cost}</div>}

          <div className="ev">
            {i.evidence.map((e) => (
              <span key={e}>{e}</span>
            ))}
            {i.confidence !== undefined && <span>confidence {(i.confidence * 100).toFixed(0)}%</span>}
          </div>

          {i.kind === 'escalate' &&
            (settled[i.id] ? (
              <div className="settled">
                {settled[i.id] === 'accepted' ? 'Accepted' : 'Overridden'} and logged to {TAG.historian}
              </div>
            ) : (
              <div className="decide">
                <button
                  type="button"
                  className="primary"
                  onClick={(e) => {
                    e.stopPropagation()
                    onSettle(i.id, 'accepted')
                  }}
                >
                  Accept
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onSettle(i.id, 'overridden')
                  }}
                >
                  Override
                </button>
              </div>
            ))}
        </button>
      ))}
    </div>
  )
}

/* ── asset detail over the twin ────────────────────────────────────────── */
interface Field {
  k: string
  v: string
}

export function assetDetail(
  s: PlantState,
  id: string,
): { name: string; fields: Field[]; tags: string[] } | null {
  const vessel = (v: { name: string; litres: number; abv: number; capacity: number; tempC: number }) => ({
    name: v.name,
    fields: [
      { k: 'Bulk', v: `${fmt(v.litres)} L` },
      { k: 'Strength', v: `${v.abv.toFixed(2)} % ABV` },
      { k: 'Alcohol', v: `${fmt(lpl(v.litres, v.abv))} LPL` },
      { k: 'Fill', v: `${((v.litres / v.capacity) * 100).toFixed(0)} %` },
      { k: 'Temperature', v: `${v.tempC.toFixed(1)} C` },
    ],
    tags: [] as string[],
  })

  if (id === 'WS-01') {
    return {
      name: s.washStill.name,
      fields: [
        { k: 'Phase', v: s.washStill.phase },
        { k: 'Run time', v: eta(s.washStill.runMin) },
        { k: 'Charge', v: `${fmt(s.washStill.charge.litres)} L at ${s.washStill.charge.abv.toFixed(1)} %` },
        { k: 'Distillate', v: `${s.washStill.distillateAbv.toFixed(1)} % ABV` },
        { k: 'Rate', v: `${s.washStill.rateLpm.toFixed(0)} L/min` },
        { k: 'Head', v: `${s.washStill.headC.toFixed(1)} C` },
        { k: 'Steam', v: `${(s.washStill.steam * 100).toFixed(0)} %` },
        { k: 'Foam index', v: s.washStill.foam.toFixed(2) },
      ],
      tags: [],
    }
  }

  if (id === 'SS-01') {
    return {
      name: s.spiritStill.name,
      fields: [
        { k: 'Cut', v: s.spiritStill.cut },
        { k: 'Run time', v: eta(s.spiritStill.runMin) },
        { k: 'Charge', v: `${fmt(s.spiritStill.charge.litres)} L at ${s.spiritStill.charge.abv.toFixed(1)} %` },
        { k: 'Distillate', v: `${s.spiritStill.distillateAbv.toFixed(2)} % ABV` },
        { k: 'Cut-off', v: `${CUT_POLICY.middleCutOffAbv} % ABV` },
        { k: 'Rate', v: `${s.spiritStill.rateLpm.toFixed(0)} L/min` },
        { k: 'Head', v: `${s.spiritStill.headC.toFixed(1)} C` },
      ],
      tags: [TAG.spiritDensity],
    }
  }

  if (id === 'FMS-01') return { ...vessel(s.fms), tags: [TAG.spiritDensity, TAG.spiritTransferFlow] }
  if (id === 'LW-01') return vessel(s.lowWines)
  if (id === 'HF-01') return vessel(s.feints)
  if (id === 'HBS-01') return vessel(s.hbs)

  if (id === 'BL-01') {
    const d = vessel(s.blend.vessel)
    return {
      name: d.name,
      fields: [
        ...d.fields,
        { k: 'Target', v: `${s.blend.target.abv} % ABV` },
        { k: 'Water added', v: `${fmt(s.blend.waterAdded)} L` },
        { k: 'Loop', v: s.blend.closedLoop ? 'closed on density' : 'open, calculated' },
      ],
      tags: [TAG.blendDensity, TAG.blendWater, TAG.blendSpirit],
    }
  }

  if (id === 'TB-01') {
    return {
      name: 'Loading Bay',
      fields: [
        { k: 'Despatched', v: `${fmt(s.despatchedLpl)} LPL` },
        { k: 'Source', v: 'HBS-01' },
        { k: 'Record', v: "officer's gauge and proving" },
      ],
      tags: [TAG.loadingFlow],
    }
  }

  const vat = s.vats.find((v) => v.id === id)
  if (vat) {
    const d = vessel(vat)
    return {
      name: `${vat.name} (${vat.id})`,
      fields: [
        ...d.fields,
        { k: 'Held', v: `${Math.round(-vat.filledDay)} days` },
        { k: 'Angel share', v: `${fmt(vat.lostLpl, 1)} LPL lost` },
      ],
      tags: [TAG.vatLevel, TAG.vatTemp, TAG.vatDensity],
    }
  }

  if (id === 'VAT-HOUSE') {
    const total = s.vats.reduce((a, v) => a + lpl(v.litres, v.abv), 0)
    return {
      name: 'Vat House',
      fields: [
        { k: 'Vats', v: String(s.vats.length) },
        { k: 'Stock', v: `${fmt(total)} LPL` },
        { k: 'Received', v: `${fmt(s.intoVatsLpl)} LPL` },
        { k: 'Loss to date', v: `${fmt(s.intoVatsLpl - total)} LPL` },
      ],
      tags: [TAG.vatLevel, TAG.vatTemp, TAG.vatDensity],
    }
  }

  return null
}

export function AssetCard({
  s,
  id,
  onClose,
}: {
  s: PlantState
  id: string
  onClose: () => void
}) {
  const d = assetDetail(s, id)
  if (!d) return null
  return (
    <aside className="asset">
      <button className="close" onClick={onClose} aria-label="Close">
        &times;
      </button>
      <div className="id">{id}</div>
      <h2>{d.name}</h2>
      <dl>
        {d.fields.map((f) => (
          <div key={f.k} style={{ display: 'contents' }}>
            <dt>{f.k}</dt>
            <dd>{f.v}</dd>
          </div>
        ))}
      </dl>
      {d.tags.length > 0 && (
        <div className="tags">
          {d.tags.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
      )}
    </aside>
  )
}
