import { describe, expect, it } from 'vitest'
import { BANDS, buildInsights, minutesToCutOff, projectedOutturnAbv } from '../agent/insights'
import { CUT_POLICY, createPlant, projectRun, step, type PlantState } from '../sim/plant'

const base = createPlant()

describe('cut prediction', () => {
  it('predicts a cut-off the plant model actually reaches', () => {
    const eta = minutesToCutOff(base)
    expect(eta).toBeGreaterThan(0)
    /* walk the real plant forward by the predicted time and check the cut has gone */
    let s = base
    for (let m = 0; m < eta + 4; m += 2) s = step(s, 2)
    expect(s.spiritStill.distillateAbv).toBeLessThanOrEqual(CUT_POLICY.middleCutOffAbv + 0.5)
  })

  it('projects middle cut volume still to come', () => {
    expect(projectRun(base.spiritStill, base.fms).toComeLitres).toBeGreaterThan(0)
  })

  it('shortens the prediction as the run progresses', () => {
    const a = minutesToCutOff(base)
    const b = minutesToCutOff(step(base, 30))
    expect(b).toBeLessThan(a)
  })

  it('projects an outturn between the cut-off and the current receiver strength', () => {
    const p = projectedOutturnAbv(base)
    expect(p).toBeGreaterThan(CUT_POLICY.middleCutOffAbv)
    expect(p).toBeLessThan(90)
  })
})

describe('insights', () => {
  it('every insight cites at least one piece of evidence', () => {
    for (const i of buildInsights(base)) {
      expect(i.evidence.length).toBeGreaterThan(0)
    }
  })

  it('every escalation tells the operator what to do', () => {
    let s: PlantState = createPlant()
    const seen: string[] = []
    for (let k = 0; k < 200; k++) {
      s = step(s, 5)
      for (const i of buildInsights(s)) {
        if (i.kind === 'escalate' && !seen.includes(i.id)) {
          seen.push(i.id)
          expect(i.action, `escalation ${i.id} has no action`).toBeTruthy()
        }
      }
    }
    expect(seen.length).toBeGreaterThan(0)
  })

  it('sorts the most severe first', () => {
    const rank = { critical: 0, act: 1, watch: 2, info: 3 }
    let s: PlantState = createPlant()
    for (let k = 0; k < 40; k++) s = step(s, 10)
    const list = buildInsights(s)
    for (let i = 1; i < list.length; i++) {
      expect(rank[list[i].severity]).toBeGreaterThanOrEqual(rank[list[i - 1].severity])
    }
  })

  it('escalates the cut rather than acting when the outturn leaves the band', () => {
    /* a strong charge caught early in the middle cut projects an outturn above the band */
    const strong: PlantState = {
      ...base,
      spiritStill: { ...base.spiritStill, charge: { litres: 12400, abv: 35 }, runMin: 30 },
      fms: { ...base.fms, litres: 400, abv: 78 },
    }
    expect(strong.spiritStill.charge.abv).toBeGreaterThan(base.spiritStill.charge.abv)
    const out = projectedOutturnAbv(strong)
    expect(out).toBeGreaterThan(BANDS.outturnAbv.max)

    const list = buildInsights({ ...strong, spiritStill: { ...strong.spiritStill, cut: 'middle' } })
    expect(list.some((i) => i.id === 'cut-escalate')).toBe(true)
    expect(list.some((i) => i.id === 'cut-auto')).toBe(false)
  })

  it('never auto-acts on foam above the self-correct limit', () => {
    const foaming: PlantState = { ...base, washStill: { ...base.washStill, foam: 0.9 } }
    const foam = buildInsights(foaming).find((i) => i.id === 'foam')
    expect(foam?.kind).toBe('escalate')
    expect(foam?.action).toBeTruthy()
  })

  it('prices the blend giveaway when the vessel is over target', () => {
    const over: PlantState = {
      ...base,
      blend: {
        ...base.blend,
        vessel: { ...base.blend.vessel, litres: 30000, abv: 43.6 },
        target: { litres: 30000, abv: 42.8 },
      },
    }
    const g = buildInsights(over).find((i) => i.id === 'giveaway')
    expect(g).toBeTruthy()
    expect(g?.cost).toMatch(/LPL/)
    expect(g?.kind).toBe('recommend') /* 0.8 % is outside the trim band */
  })
})
