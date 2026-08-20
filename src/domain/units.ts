/**
 * Spirit measurement, in base units.
 *
 * Base units used everywhere in this app:
 *   density      g/cm3
 *   temperature  degrees Celsius
 *   volume       litres (bulk)
 *   alcohol      LPL, litres of pure alcohol
 *   mass         kg
 *
 * ACCURACY NOTE, read before trusting a number out of this file.
 * Duty-grade strength determination uses the OIML R22 alcoholometric tables and a
 * verified reference instrument. What follows is a monotone interpolation over the
 * published density of ethanol-water at 20 C, good to roughly +/- 0.1 % ABV across
 * the working range. That is fine for a process twin and for showing an operator
 * where a cut is heading. It is not fine as an excise record. On an Indian
 * site the duty record remains the excise officer's gauge and proving.
 */

/** Density of ethanol-water at 20 C, g/cm3, by % ABV. Reference anchors. */
const RHO_20: ReadonlyArray<readonly [abv: number, rho: number]> = [
  [0, 0.998203],
  [10, 0.985407],
  [20, 0.968639],
  [30, 0.950671],
  [40, 0.935177],
  [50, 0.913838],
  [60, 0.891134],
  [70, 0.867665],
  [80, 0.843436],
  [90, 0.817968],
  [100, 0.789243],
]

/**
 * Fritsch-Carlson monotone cubic interpolation.
 * Plain linear interpolation over 10 % steps of a curved function costs about
 * 0.4 % ABV at the ends, which is enough to move a cut decision. Monotone cubic
 * keeps the curve shape without introducing overshoot between anchors.
 */
export function monotoneInterp(xs: number[], ys: number[], x: number): number {
  const n = xs.length
  if (x <= xs[0]) return ys[0]
  if (x >= xs[n - 1]) return ys[n - 1]

  let i = 0
  while (i < n - 2 && x > xs[i + 1]) i++

  const h = xs[i + 1] - xs[i]
  const delta: number[] = []
  for (let k = 0; k < n - 1; k++) delta.push((ys[k + 1] - ys[k]) / (xs[k + 1] - xs[k]))

  const slope = (k: number): number => {
    if (k === 0) return delta[0]
    if (k === n - 1) return delta[n - 2]
    if (delta[k - 1] * delta[k] <= 0) return 0
    return (2 * delta[k - 1] * delta[k]) / (delta[k - 1] + delta[k])
  }

  const m0 = slope(i)
  const m1 = slope(i + 1)
  const t = (x - xs[i]) / h
  const t2 = t * t
  const t3 = t2 * t

  return (
    ys[i] * (2 * t3 - 3 * t2 + 1) +
    h * m0 * (t3 - 2 * t2 + t) +
    ys[i + 1] * (-2 * t3 + 3 * t2) +
    h * m1 * (t3 - t2)
  )
}

const ABVS = RHO_20.map(([a]) => a)
const RHOS = RHO_20.map(([, r]) => r)
/** density falls as ABV rises, so invert the axis to keep the interpolator monotone increasing */
const RHOS_ASC = [...RHOS].reverse()
const ABVS_DESC = [...ABVS].reverse()

/** Density at 20 C for a given strength. */
export function abvToDensity20(abv: number): number {
  return monotoneInterp(ABVS, RHOS, clamp(abv, 0, 100))
}

/** Strength from a density already corrected to 20 C. */
export function density20ToAbv(rho20: number): number {
  return clamp(monotoneInterp(RHOS_ASC, ABVS_DESC, rho20), 0, 100)
}

/**
 * Thermal expansion coefficient of ethanol-water, g/cm3 per degree C.
 * Water is around -0.0002 near 20 C, high-strength spirit around -0.0009.
 * Interpolating on strength is the practical field approximation and is why
 * TT-202 exists: without temperature there is no strength, only a density reading.
 */
function expansionCoeff(approxAbv: number): number {
  const a = clamp(approxAbv, 0, 100) / 100
  return -(0.00021 + a * 0.00069)
}

/**
 * Correct an observed density to 20 C.
 * Two passes: the coefficient depends on strength, and strength depends on the
 * corrected density, so estimate once and refine.
 */
export function correctDensityTo20(rhoObserved: number, tempC: number): number {
  const dT = tempC - 20
  let rho20 = rhoObserved - expansionCoeff(50) * dT
  for (let i = 0; i < 2; i++) {
    rho20 = rhoObserved - expansionCoeff(density20ToAbv(rho20)) * dT
  }
  return rho20
}

/** The full field path: what DT-101 plus TT-202 actually give you. */
export function readingToAbv(rhoObserved: number, tempC: number): number {
  return density20ToAbv(correctDensityTo20(rhoObserved, tempC))
}

/** Litres of pure alcohol. The only quantity that conserves through a transfer. */
export function lpl(bulkLitres: number, abv: number): number {
  return bulkLitres * (abv / 100)
}

/** Bulk litres that carry a given LPL at a given strength. */
export function bulkFromLpl(litresPureAlcohol: number, abv: number): number {
  if (abv <= 0) return 0
  return litresPureAlcohol / (abv / 100)
}

/**
 * ABV giveaway: shipping stronger than the label requires.
 * Returned as LPL given away, which is the number that costs money.
 */
export function giveawayLpl(bulkLitres: number, actualAbv: number, targetAbv: number): number {
  return Math.max(0, lpl(bulkLitres, actualAbv) - lpl(bulkLitres, targetAbv))
}

/**
 * Loss against a permitted wastage allowance, as a percentage of LPL in.
 * Rajasthan permits a percentage allowance; spirit lost beyond it attracts duty,
 * which is why continuous vat measurement is a commercial control and not a nicety.
 */
export function wastagePct(lplIn: number, lplOut: number): number {
  if (lplIn <= 0) return 0
  return ((lplIn - lplOut) / lplIn) * 100
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

/** Linear blend of two spirit parcels, conserving LPL. */
export function blend(
  a: { litres: number; abv: number },
  b: { litres: number; abv: number },
): { litres: number; abv: number } {
  const litres = a.litres + b.litres
  if (litres <= 0) return { litres: 0, abv: 0 }
  return { litres, abv: ((lpl(a.litres, a.abv) + lpl(b.litres, b.abv)) / litres) * 100 }
}

/**
 * Water needed to reduce a parcel to a target strength, conserving LPL.
 * This is the calculation the DT-301 loop replaces with a measurement.
 */
export function reductionWaterLitres(
  litres: number,
  fromAbv: number,
  toAbv: number,
): number {
  if (toAbv <= 0 || toAbv >= fromAbv) return 0
  return bulkFromLpl(lpl(litres, fromAbv), toAbv) - litres
}
