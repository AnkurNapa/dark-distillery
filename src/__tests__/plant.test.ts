import { describe, expect, it } from 'vitest'
import { CUT_POLICY, advanceStill, createPlant, cutForRun, readings, step, vapourAbv } from '../sim/plant'
import { lpl } from '../domain/units'

describe('vapour enrichment', () => {
  it('always enriches: vapour is stronger than the pot', () => {
    for (let x = 1; x < 100; x += 1) expect(vapourAbv(x)).toBeGreaterThanOrEqual(x)
  })

  it('rises monotonically with pot strength', () => {
    let prev = -1
    for (let x = 0; x <= 100; x += 1) {
      const v = vapourAbv(x)
      expect(v).toBeGreaterThanOrEqual(prev)
      prev = v
    }
  })

  it('enriches a weak pot proportionally more than a strong one', () => {
    expect(vapourAbv(5) / 5).toBeGreaterThan(vapourAbv(60) / 60)
  })
})

describe('still depletion', () => {
  it('never takes more alcohol out than the pot holds', () => {
    let st = createPlant().spiritStill
    let out = 0
    const start = st.charge.litres * (st.charge.abv / 100)
    for (let i = 0; i < 2000 && st.phase === 'running'; i++) {
      const t = advanceStill(st, 2)
      out += t.distillate.litres * (t.distillate.abv / 100)
      st = t.still
    }
    const left = st.charge.litres * (st.charge.abv / 100)
    expect(out + left).toBeLessThanOrEqual(start + 1e-6)
    expect(out).toBeGreaterThan(0)
  })

  it('conserves alcohol across the whole run to within rounding', () => {
    let st = createPlant().spiritStill
    const start = st.charge.litres * (st.charge.abv / 100)
    let out = 0
    for (let i = 0; i < 4000 && st.phase === 'running'; i++) {
      const t = advanceStill(st, 2)
      out += t.distillate.litres * (t.distillate.abv / 100)
      st = t.still
    }
    const left = st.charge.litres * (st.charge.abv / 100)
    expect(out + left).toBeCloseTo(start, 4)
  })

  it('weakens the pot every tick and ends the run by itself', () => {
    let st = createPlant().spiritStill
    let prev = st.charge.abv
    let ended = false
    for (let i = 0; i < 4000; i++) {
      const t = advanceStill(st, 2)
      st = t.still
      if (st.phase !== 'running') { ended = true; break }
      expect(st.charge.abv).toBeLessThanOrEqual(prev + 1e-9)
      prev = st.charge.abv
    }
    expect(ended).toBe(true)
  })

  it('takes the middle cut above the cut-off and never below it', () => {
    let st = createPlant().spiritStill
    for (let i = 0; i < 4000 && st.phase === 'running'; i++) {
      st = advanceStill(st, 2).still
      if (st.cut === 'middle') {
        expect(st.distillateAbv).toBeGreaterThanOrEqual(CUT_POLICY.middleCutOffAbv)
      }
    }
  })
})

describe('cut policy', () => {
  it('holds foreshots for the opening minutes regardless of strength', () => {
    expect(cutForRun(5, 82)).toBe('foreshots')
    expect(cutForRun(CUT_POLICY.foreshotsMin - 1, 82)).toBe('foreshots')
  })

  it('takes the middle cut above the cut-off and feints below it', () => {
    expect(cutForRun(60, CUT_POLICY.middleCutOffAbv + 1)).toBe('middle')
    expect(cutForRun(60, CUT_POLICY.middleCutOffAbv - 1)).toBe('feints')
  })
})

describe('plant step', () => {
  it('does not mutate the state it is given', () => {
    const s = createPlant()
    const snapshot = JSON.stringify(s)
    step(s, 10)
    expect(JSON.stringify(s)).toBe(snapshot)
  })

  it('is deterministic for a given seed', () => {
    const a = step(step(createPlant(7), 10), 10)
    const b = step(step(createPlant(7), 10), 10)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })

  it('routes middle cut to the receiver and everything else to feints', () => {
    let s = createPlant()
    const fms0 = s.fms.litres
    const feints0 = s.feints.litres
    s = step(s, 5)
    if (s.spiritStill.cut === 'middle') {
      expect(s.fms.litres).toBeGreaterThan(fms0)
      expect(s.feints.litres).toBeCloseTo(feints0, 6)
    } else {
      expect(s.feints.litres).toBeGreaterThan(feints0)
      expect(s.fms.litres).toBeCloseTo(fms0, 6)
    }
  })

  it('loses alcohol from the vat house to the angel share', () => {
    /* stock also rises as the receiver transfers in, so the invariant to test is
       cumulative loss against LPL received, not the standing balance */
    let s = createPlant()
    const lossAt = (p: typeof s) =>
      p.intoVatsLpl - p.vats.reduce((a, v) => a + lpl(v.litres, v.abv), 0)
    const before = lossAt(s)
    for (let i = 0; i < 60; i++) s = step(s, 1440) /* 60 days */
    expect(lossAt(s)).toBeGreaterThan(before)
    expect(s.vats.every((v) => v.lostLpl > 0)).toBe(true)
  })

  it('never lets a single vat gain alcohol without a transfer into it', () => {
    let s = createPlant()
    /* vat 12 is the fullest, so the transfer logic will not pick it */
    const idx = s.vats.reduce((best, v, i, all) =>
      v.litres / v.capacity > all[best].litres / all[best].capacity ? i : best, 0)
    const before = lpl(s.vats[idx].litres, s.vats[idx].abv)
    for (let i = 0; i < 30; i++) s = step(s, 1440)
    expect(lpl(s.vats[idx].litres, s.vats[idx].abv)).toBeLessThan(before)
  })

  it('lets vat strength creep up as the angel share takes water faster', () => {
    let s = createPlant()
    const abv0 = s.vats[0].abv
    for (let i = 0; i < 60; i++) s = step(s, 1440)
    expect(s.vats[0].abv).toBeGreaterThan(abv0)
    expect(s.vats[0].abv).toBeLessThan(100)
  })

  it('moves the blend towards target rather than past it', () => {
    let s = createPlant()
    const start = s.blend.vessel.abv
    for (let i = 0; i < 200; i++) s = step(s, 5)
    expect(s.blend.vessel.abv).toBeLessThan(start)
    expect(s.blend.vessel.abv).toBeGreaterThanOrEqual(s.blend.target.abv - 0.5)
  })

  it('keeps every vessel strength physically possible', () => {
    let s = createPlant()
    for (let i = 0; i < 300; i++) s = step(s, 3)
    for (const v of [s.fms, s.feints, s.lowWines, s.hbs, s.blend.vessel, ...s.vats]) {
      expect(v.abv).toBeGreaterThanOrEqual(0)
      expect(v.abv).toBeLessThanOrEqual(100)
      expect(v.litres).toBeGreaterThanOrEqual(0)
    }
  })
})

describe('readings', () => {
  it('every reading names the tag it came from', () => {
    for (const r of readings(createPlant())) {
      expect(r.source).toContain(String(r.tag))
      expect(r.unit.length).toBeGreaterThan(0)
    }
  })
})

describe('batch cycle', () => {
  it('drains and recharges the spirit still instead of running forever', () => {
    let s = createPlant()
    const phases = new Set<string>()
    const runMins: number[] = []
    for (let i = 0; i < 900; i++) {
      s = step(s, 5)
      phases.add(s.spiritStill.phase)
      runMins.push(s.spiritStill.runMin)
    }
    expect(phases.has('draining')).toBe(true)
    expect(phases.has('running')).toBe(true)
    /* run time must reset at least once, which only happens on a recharge */
    expect(runMins.some((m, i) => i > 0 && m < runMins[i - 1])).toBe(true)
  })

  it('transfers the receiver to the vat house and books the LPL in', () => {
    let s = createPlant()
    const before = s.intoVatsLpl
    for (let i = 0; i < 2000; i++) s = step(s, 5)
    expect(s.intoVatsLpl).toBeGreaterThan(before)
    expect(s.fms.litres).toBeLessThan(s.fms.capacity)
  })

  it('never lets a vessel exceed its capacity', () => {
    let s = createPlant()
    for (let i = 0; i < 3000; i++) {
      s = step(s, 5)
      for (const v of [s.fms, s.feints, s.lowWines, s.hbs, s.blend.vessel, ...s.vats]) {
        expect(v.litres).toBeLessThanOrEqual(v.capacity + 1e-6)
      }
    }
  })

  it('despatches from HBS and never goes negative', () => {
    let s = createPlant()
    for (let i = 0; i < 400; i++) s = step(s, 5)
    expect(s.despatchedLpl).toBeGreaterThan(0)
    expect(s.hbs.litres).toBeGreaterThanOrEqual(0)
  })

  it('carries feints forward into the next charge rather than dumping them', () => {
    let s = createPlant()
    let recharged = false
    let prevRun = s.spiritStill.runMin
    for (let i = 0; i < 900 && !recharged; i++) {
      const feintsBefore = s.feints.litres
      s = step(s, 5)
      if (s.spiritStill.runMin < prevRun) {
        /* a recharge just happened: feints must have been drawn down into the charge */
        expect(s.feints.litres).toBeLessThan(feintsBefore)
        expect(s.spiritStill.charge.abv).toBeGreaterThan(s.lowWines.abv)
        recharged = true
      }
      prevRun = s.spiritStill.runMin
    }
    expect(recharged).toBe(true)
  })
})
