import { describe, expect, it } from 'vitest'
import {
  abvToDensity20,
  blend,
  bulkFromLpl,
  correctDensityTo20,
  density20ToAbv,
  giveawayLpl,
  lpl,
  readingToAbv,
  reductionWaterLitres,
  wastagePct,
} from '../domain/units'

describe('density and strength', () => {
  it('returns the published anchor densities at 20 C', () => {
    expect(abvToDensity20(0)).toBeCloseTo(0.998203, 5)
    expect(abvToDensity20(40)).toBeCloseTo(0.935177, 5)
    expect(abvToDensity20(100)).toBeCloseTo(0.789243, 5)
  })

  it('round trips density to strength and back within 0.1 % ABV', () => {
    for (let abv = 0; abv <= 100; abv += 2.5) {
      const back = density20ToAbv(abvToDensity20(abv))
      expect(Math.abs(back - abv)).toBeLessThan(0.1)
    }
  })

  it('is monotonic: density always falls as strength rises', () => {
    let prev = Infinity
    for (let abv = 0; abv <= 100; abv += 1) {
      const rho = abvToDensity20(abv)
      expect(rho).toBeLessThan(prev)
      prev = rho
    }
  })

  it('clamps outside the physical range instead of extrapolating', () => {
    expect(abvToDensity20(-10)).toBeCloseTo(abvToDensity20(0), 6)
    expect(density20ToAbv(0.5)).toBe(100)
    expect(density20ToAbv(1.2)).toBe(0)
  })
})

describe('temperature correction', () => {
  it('is a no-op at 20 C', () => {
    const rho = abvToDensity20(63)
    expect(correctDensityTo20(rho, 20)).toBeCloseTo(rho, 6)
  })

  it('reads warm spirit as stronger than it is until corrected', () => {
    /* a warm sample is less dense, which reads as more alcohol */
    const trueAbv = 63
    const rho20 = abvToDensity20(trueAbv)
    const observedWarm = rho20 + -0.00069 * 8 /* roughly 28 C for spirit strength */
    const uncorrected = density20ToAbv(observedWarm)
    const corrected = readingToAbv(observedWarm, 28)
    expect(uncorrected).toBeGreaterThan(trueAbv)
    expect(Math.abs(corrected - trueAbv)).toBeLessThan(Math.abs(uncorrected - trueAbv))
  })

  it('corrects an 8 degree error to under 0.5 % ABV', () => {
    const trueAbv = 63
    const rho20 = abvToDensity20(trueAbv)
    const observed = rho20 + 0.00069 * 8 /* a cold sample this time */
    expect(Math.abs(readingToAbv(observed, 12) - trueAbv)).toBeLessThan(0.5)
  })
})

describe('alcohol accounting', () => {
  it('conserves LPL through a blend', () => {
    const a = { litres: 1000, abv: 70 }
    const b = { litres: 500, abv: 40 }
    const m = blend(a, b)
    expect(m.litres).toBe(1500)
    expect(lpl(m.litres, m.abv)).toBeCloseTo(lpl(a.litres, a.abv) + lpl(b.litres, b.abv), 6)
  })

  it('conserves LPL through a reduction', () => {
    const water = reductionWaterLitres(1000, 63, 42.8)
    const after = blend({ litres: 1000, abv: 63 }, { litres: water, abv: 0 })
    expect(after.abv).toBeCloseTo(42.8, 6)
    expect(lpl(after.litres, after.abv)).toBeCloseTo(lpl(1000, 63), 6)
  })

  it('adds no water when already at or below target', () => {
    expect(reductionWaterLitres(1000, 42.8, 42.8)).toBe(0)
    expect(reductionWaterLitres(1000, 40, 42.8)).toBe(0)
  })

  it('bulkFromLpl inverts lpl', () => {
    expect(bulkFromLpl(lpl(2500, 63.4), 63.4)).toBeCloseTo(2500, 6)
    expect(bulkFromLpl(100, 0)).toBe(0)
  })

  it('prices giveaway as the LPL shipped above target', () => {
    /* 30000 L at 43.2 % against a 42.8 % target is 0.4 % of 30000 = 120 LPL */
    expect(giveawayLpl(30000, 43.2, 42.8)).toBeCloseTo(120, 6)
    expect(giveawayLpl(30000, 42.5, 42.8)).toBe(0)
  })

  it('reports wastage as a percentage of LPL in', () => {
    expect(wastagePct(10000, 9800)).toBeCloseTo(2, 6)
    expect(wastagePct(0, 0)).toBe(0)
  })
})
