/**
 * Spirit-side plant model, from wash still to tanker bay.
 *
 * This is a simulator, not a connection to a live plant. It exists so the twin, the KPI
 * layer and the proactive agent all read from one seam. Replace `step` with real
 * historian reads (IT-801) and nothing above this file changes.
 *
 * Every state transition is a pure function returning a new state. Nothing mutates.
 */

import {
  abvToDensity20,
  blend,
  clamp,
  lpl,
  monotoneInterp,
  reductionWaterLitres,
} from '../domain/units'

/* ── instrument tags, ISA-style, from a spirit-side instrument schedule ── */
export const TAG = {
  spiritDensity: 'DT-101',
  spiritTransferFlow: 'FT-102',
  vatLevel: 'LT-201',
  vatTemp: 'TT-202',
  vatDensity: 'DT-203',
  blendDensity: 'DT-301',
  blendWater: 'FT-302',
  blendSpirit: 'FT-303',
  loadingFlow: 'FT-401',
  cipCaustic: 'AT-601',
  cipAcid: 'AT-602',
  labReference: 'QI-701',
  historian: 'IT-801',
} as const

export type Tag = (typeof TAG)[keyof typeof TAG]

/* ── run phases of a pot still ─────────────────────────────────────────── */
export type Cut = 'foreshots' | 'middle' | 'feints'
export type StillPhase = 'idle' | 'charging' | 'heating' | 'running' | 'draining'

export interface StillState {
  id: string
  name: string
  phase: StillPhase
  /** minutes since the current phase began */
  phaseMin: number
  /** charge in the pot, litres and strength */
  charge: { litres: number; abv: number }
  /** vapour temperature at the head, degrees C */
  headC: number
  /** steam duty as a fraction of maximum, 0 to 1 */
  steam: number
  /** instantaneous distillate strength leaving the condenser, % ABV */
  distillateAbv: number
  /** instantaneous distillate rate, litres per minute */
  rateLpm: number
  /** which cut the operator or the controller is currently taking */
  cut: Cut
  /** minutes since the run started, across all cuts */
  runMin: number
  /** foam level in the pot, 0 to 1. Above ~0.8 is carryover territory */
  foam: number
  /** the run stops when the vapour falls to this strength */
  endAbv: number
}

export interface Vessel {
  id: string
  name: string
  litres: number
  abv: number
  capacity: number
  tempC: number
}

export interface Vat extends Vessel {
  /** cask or vat fill date, used for the angel share model */
  filledDay: number
  /** cumulative LPL lost to evaporation since fill */
  lostLpl: number
}

export interface BlendState {
  target: { litres: number; abv: number }
  vessel: Vessel
  /** water added so far this blend, litres */
  waterAdded: number
  /** true when the reduction loop is closing on target rather than open loop */
  closedLoop: boolean
  /** last lab confirmation, % ABV, arrives late */
  labAbv: number | null
  labAgeMin: number
}

export interface PlantState {
  /** minutes of plant time since start */
  clock: number
  /** plant day, for the maturation model */
  day: number
  washStill: StillState
  spiritStill: StillState
  lowWines: Vessel
  feints: Vessel
  fms: Vessel
  vats: Vat[]
  blend: BlendState
  hbs: Vessel
  /** LPL loaded out to date */
  despatchedLpl: number
  /** LPL that entered the vat house to date, for the wastage reconciliation */
  intoVatsLpl: number
  cip: { causticPct: number; acidPct: number; flowLpm: number }
  /** deterministic noise seed */
  seed: number
}

/* ── deterministic noise, so a run is reproducible and testable ─────────── */
function nextSeed(seed: number): number {
  return (seed * 1664525 + 1013904223) >>> 0
}
function noise(seed: number, amplitude: number): number {
  return ((seed % 10000) / 10000 - 0.5) * 2 * amplitude
}

/* ── vapour enrichment ─────────────────────────────────────────────────── */
/**
 * Strength of the vapour leaving the pot, given the strength left in it.
 *
 * A pot still enriches: the vapour is always stronger than the charge, and the
 * enrichment factor is largest when the charge is weak. These anchors are the
 * behaviour of a single pot with a modest reflux, which is what a malt spirit
 * still is. Interpolated with the same monotone scheme used for density so the
 * curve has no kinks to trip a cut prediction.
 *
 * Modelling it this way rather than as decay against a clock is what makes the
 * run conserve alcohol: the pot gives up what leaves it and nothing more.
 */
const VAPOUR: ReadonlyArray<readonly [pot: number, vapour: number]> = [
  [0, 0],
  [1, 17],
  [2, 28],
  [5, 45],
  [10, 60],
  [20, 72],
  [30, 78],
  [40, 82],
  [60, 87],
  [80, 91],
  [100, 100],
]
const VAP_X = VAPOUR.map(([p]) => p)
const VAP_Y = VAPOUR.map(([, v]) => v)

export function vapourAbv(potAbv: number): number {
  return clamp(monotoneInterp(VAP_X, VAP_Y, clamp(potAbv, 0, 100)), 0, 100)
}

/** Cut policy: the strength bands the plant is asked to hold. */
export const CUT_POLICY = {
  /** foreshots run until strength has settled and the run is clean */
  foreshotsMin: 18,
  /** take the middle cut while strength stays above this */
  middleCutOffAbv: 62,
  /** stop collecting feints below this */
  feintsCutOffAbv: 20,
  /** the outturn strength the plant is trying to land */
  targetOutturnAbv: 69.5,
} as const

/** minutes a still sits draining and recharging between runs */
const DRAIN_MIN = 45
/** receiver fill fraction that triggers the transfer to the vat house */
const RECEIVER_TRANSFER_AT = 0.85
/** one road tanker */
const TANKER_LITRES = 24000

export function cutForRun(runMin: number, strengthAbv: number): Cut {
  if (runMin < CUT_POLICY.foreshotsMin) return 'foreshots'
  if (strengthAbv >= CUT_POLICY.middleCutOffAbv) return 'middle'
  return 'feints'
}

/* ── running a still ───────────────────────────────────────────────────── */
export interface StillTick {
  still: StillState
  distillate: { litres: number; abv: number }
}

/**
 * Advance a still by dtMin, taking distillate off the pot.
 *
 * Rayleigh distillation: the pot gives up alcohol at the vapour strength and is
 * left weaker, so the next moment's vapour is weaker again. The run ends itself
 * when the vapour reaches the still's cut-off or the pot runs dry. Alcohol out can
 * never exceed alcohol in, which an earlier decay-against-the-clock model allowed.
 */
export function advanceStill(st: StillState, dtMin: number, jitter = 0): StillTick {
  if (st.phase !== 'running' || dtMin <= 0) {
    return { still: st, distillate: { litres: 0, abv: 0 } }
  }

  const potLpl = lpl(st.charge.litres, st.charge.abv)
  const vapour = clamp(vapourAbv(st.charge.abv) + jitter * 0.12, 0, 100)

  /* never draw more bulk than the pot can supply at that strength */
  const maxByAlcohol = vapour > 0 ? potLpl / (vapour / 100) : 0
  const litres = Math.max(0, Math.min(st.rateLpm * dtMin, maxByAlcohol, st.charge.litres))
  const outLpl = lpl(litres, vapour)

  const leftLitres = Math.max(0, st.charge.litres - litres)
  const leftLpl = Math.max(0, potLpl - outLpl)
  const leftAbv = leftLitres > 0 ? clamp((leftLpl / leftLitres) * 100, 0, 100) : 0

  const runMin = st.runMin + dtMin
  const spent = vapour <= st.endAbv || leftLitres < 400

  return {
    still: {
      ...st,
      runMin,
      phaseMin: st.phaseMin + dtMin,
      charge: { litres: leftLitres, abv: leftAbv },
      distillateAbv: vapour,
      cut: cutForRun(runMin, vapour),
      headC: 78 + vapour * 0.11 + jitter * 0.2,
      phase: spent ? 'draining' : 'running',
    },
    distillate: { litres, abv: vapour },
  }
}

export interface RunProjection {
  /** minutes until the vapour reaches the middle cut cut-off */
  minsToCutOff: number
  /** strength of the receiver once the middle cut is complete */
  outturnAbv: number
  /** bulk litres of middle cut still to come */
  toComeLitres: number
}

/**
 * Run the still model forward from where it is now.
 * The prediction the operator sees is this simulation, not a separate formula,
 * so what is forecast and what happens cannot drift apart.
 */
export function projectRun(
  still: StillState,
  receiver: { litres: number; abv: number },
): RunProjection {
  let st: StillState = { ...still, phase: 'running' }
  let litres = receiver.litres
  let alcohol = lpl(receiver.litres, receiver.abv)
  let toCome = 0
  let mins = 0
  const dt = 2

  while (mins < 1200) {
    const { still: next, distillate } = advanceStill(st, dt)
    if (next.distillateAbv <= CUT_POLICY.middleCutOffAbv) break
    if (next.cut === 'middle') {
      litres += distillate.litres
      alcohol += lpl(distillate.litres, distillate.abv)
      toCome += distillate.litres
    }
    if (next.phase !== 'running') break
    st = next
    mins += dt
  }

  return {
    minsToCutOff: mins,
    outturnAbv: litres > 0 ? (alcohol / litres) * 100 : 0,
    toComeLitres: toCome,
  }
}

/* ── initial state ─────────────────────────────────────────────────────── */
export function createPlant(seed = 20260819): PlantState {
  const vats: Vat[] = Array.from({ length: 12 }, (_, i) => {
    const fill = 0.35 + ((i * 7) % 10) / 16
    return {
      id: `VAT-${String(i + 1).padStart(2, '0')}`,
      name: `Vat ${i + 1}`,
      capacity: 45000,
      litres: Math.round(45000 * fill),
      abv: 63.2 + ((i * 3) % 7) * 0.22,
      tempC: 26 + ((i * 5) % 6) * 0.4,
      filledDay: -(120 + i * 46),
      lostLpl: 0,
    }
  })

  const intoVatsLpl = vats.reduce((a, v) => a + lpl(v.litres, v.abv), 0) * 1.031

  return {
    clock: 0,
    day: 0,
    washStill: {
      id: 'WS-01',
      name: 'Wash Still',
      phase: 'running',
      phaseMin: 96,
      charge: { litres: 16800, abv: 7.4 },
      headC: 94.1,
      steam: 0.72,
      distillateAbv: vapourAbv(7.4),
      rateLpm: 41,
      cut: 'middle',
      runMin: 96,
      foam: 0.34,
      endAbv: 1.5,
    },
    spiritStill: {
      id: 'SS-01',
      name: 'Spirit Still',
      phase: 'running',
      phaseMin: 74,
      charge: { litres: 12400, abv: 27.8 },
      headC: 86.4,
      steam: 0.64,
      distillateAbv: vapourAbv(27.8),
      rateLpm: 23,
      cut: cutForRun(74, vapourAbv(27.8)),
      runMin: 74,
      foam: 0.12,
      endAbv: CUT_POLICY.feintsCutOffAbv,
    },
    lowWines: { id: 'LW-01', name: 'Low Wines', litres: 9400, abv: 22.6, capacity: 30000, tempC: 24 },
    feints: { id: 'HF-01', name: 'Heads & Feints', litres: 3100, abv: 41.2, capacity: 20000, tempC: 23 },
    fms: { id: 'FMS-01', name: 'Spirit Receiver', litres: 2870, abv: 69.8, capacity: 12000, tempC: 22.4 },
    vats,
    blend: {
      target: { litres: 30000, abv: 42.8 },
      vessel: { id: 'BL-01', name: 'Blending Vessel', litres: 18400, abv: 44.1, capacity: 40000, tempC: 24.2 },
      waterAdded: 6200,
      closedLoop: true,
      labAbv: null,
      labAgeMin: 0,
    },
    hbs: { id: 'HBS-01', name: 'HBS Storage', litres: 62000, abv: 42.9, capacity: 120000, tempC: 25.1 },
    despatchedLpl: 0,
    intoVatsLpl,
    cip: { causticPct: 2.1, acidPct: 1.4, flowLpm: 0 },
    seed,
  }
}

/* ── one tick ──────────────────────────────────────────────────────────── */
/**
 * Advance the plant by dtMin minutes of plant time.
 * Pure: takes a state, returns a new state.
 *
 * The stills run a batch cycle. A still that reaches the feints cut-off drains,
 * recharges from the tanks feeding it and starts again, which is what keeps a dark
 * plant a plant rather than a single run that quietly ends at 3am.
 */
export function step(s: PlantState, dtMin: number): PlantState {
  const seed = nextSeed(s.seed)
  const jitter = noise(seed, 1)

  let lowWines: Vessel = s.lowWines
  let feints: Vessel = s.feints
  let fms: Vessel = s.fms
  let vats: Vat[] = s.vats
  let intoVatsLpl = s.intoVatsLpl
  let despatchedLpl = s.despatchedLpl

  /* ── wash still ──────────────────────────────────────────────────── */
  let washStill: StillState = { ...s.washStill, phaseMin: s.washStill.phaseMin + dtMin }
  if (washStill.phase === 'running') {
    const tick = advanceStill(washStill, dtMin, jitter)
    washStill = {
      ...tick.still,
      foam: clamp(washStill.foam + (washStill.steam - 0.68) * dtMin * 0.02 + jitter * 0.004, 0, 1),
      headC: 92 + tick.distillate.abv * 0.08 + jitter * 0.15,
    }
    lowWines = mergeInto(lowWines, tick.distillate)
    if (washStill.phase === 'draining') washStill = { ...washStill, phaseMin: 0, rateLpm: 0 }
  } else if (washStill.phase === 'draining' && washStill.phaseMin >= DRAIN_MIN) {
    /* a fresh wash arrives from the fermenting side, which this model does not simulate */
    washStill = {
      ...washStill,
      phase: 'running',
      phaseMin: 0,
      runMin: 0,
      charge: { litres: 16800, abv: clamp(7.4 + jitter * 0.3, 6, 9) },
      foam: 0.2,
      distillateAbv: vapourAbv(7.4),
      rateLpm: 41,
    }
  }

  /* ── spirit still ────────────────────────────────────────────────── */
  let spiritStill: StillState = { ...s.spiritStill, phaseMin: s.spiritStill.phaseMin + dtMin }
  if (spiritStill.phase === 'running') {
    const tick = advanceStill(spiritStill, dtMin, jitter)
    spiritStill = { ...tick.still, foam: clamp(spiritStill.foam + jitter * 0.002, 0, 1) }
    if (tick.still.cut === 'middle') fms = mergeInto(fms, tick.distillate)
    else feints = mergeInto(feints, tick.distillate)
    if (spiritStill.phase === 'draining') spiritStill = { ...spiritStill, phaseMin: 0, rateLpm: 0 }
  } else if (spiritStill.phase === 'draining' && spiritStill.phaseMin >= DRAIN_MIN) {
    /* recharge: low wines carrying the feints forward, which is where the
       recycled heads and feints rejoin the process */
    /* feints go back first, they are the reason the tank exists */
    const takeHf = Math.min(feints.litres, 4500)
    const takeLw = Math.min(lowWines.litres, 8000)
    const charge = blend(
      { litres: takeLw, abv: lowWines.abv },
      { litres: takeHf, abv: feints.abv },
    )
    if (charge.litres > 2000) {
      lowWines = { ...lowWines, litres: lowWines.litres - takeLw }
      feints = { ...feints, litres: feints.litres - takeHf }
      spiritStill = {
        ...spiritStill,
        phase: 'running',
        phaseMin: 0,
        runMin: 0,
        charge,
        cut: 'foreshots',
        distillateAbv: vapourAbv(charge.abv),
        rateLpm: 23,
      }
    }
  }

  /* ── receiver to vat house, measured on FT-102 ───────────────────── */
  if (fms.litres >= fms.capacity * RECEIVER_TRANSFER_AT) {
    const target = vats.reduce((lowest, v) =>
      v.litres / v.capacity < lowest.litres / lowest.capacity ? v : lowest,
    )
    const room = target.capacity - target.litres
    const moved = Math.min(fms.litres * 0.9, room)
    if (moved > 0) {
      const merged = blend(
        { litres: target.litres, abv: target.abv },
        { litres: moved, abv: fms.abv },
      )
      intoVatsLpl += lpl(moved, fms.abv)
      vats = vats.map((v) =>
        v.id === target.id ? { ...v, litres: merged.litres, abv: merged.abv } : v,
      )
      fms = { ...fms, litres: fms.litres - moved }
    }
  }

  /* ── vat house: angel share ──────────────────────────────────────── */
  const day = s.day + dtMin / 1440
  vats = vats.map((v) => {
    const annualPct = 3.6 + (v.tempC - 26) * 0.55
    const alcohol = lpl(v.litres, v.abv)
    const lossLpl = alcohol * (annualPct / 100) * (dtMin / (365 * 1440))
    const remaining = Math.max(0, alcohol - lossLpl)
    /* evaporation takes water faster than alcohol at these strengths, so bulk
       falls faster than LPL and the vat slowly gains strength */
    const litres = Math.max(0, v.litres - (v.abv > 0 ? (lossLpl / (v.abv / 100)) * 1.28 : 0))
    const abv = litres > 0 ? clamp((remaining / litres) * 100, 0, 100) : 0
    return { ...v, litres, abv, lostLpl: v.lostLpl + lossLpl, tempC: v.tempC + jitter * 0.02 }
  })

  /* ── blending and reduction ──────────────────────────────────────── */
  const bl = s.blend
  const needWater = reductionWaterLitres(bl.vessel.litres, bl.vessel.abv, bl.target.abv)
  const rate = clamp(needWater * 0.04, 0, 26) * (bl.closedLoop ? 1 : 1.14)
  const blVessel = blend(
    { litres: bl.vessel.litres, abv: bl.vessel.abv },
    { litres: rate * dtMin, abv: 0 },
  )
  const blendState: BlendState = {
    ...bl,
    vessel: { ...bl.vessel, litres: blVessel.litres, abv: blVessel.abv },
    waterAdded: bl.waterAdded + rate * dtMin,
    labAgeMin: bl.labAgeMin + dtMin,
  }

  /* ── despatch: a tanker leaves when there is enough to fill one ──── */
  let hbs = s.hbs
  if (hbs.litres >= TANKER_LITRES) {
    despatchedLpl += lpl(TANKER_LITRES, hbs.abv)
    hbs = { ...hbs, litres: hbs.litres - TANKER_LITRES }
  }

  return {
    ...s,
    clock: s.clock + dtMin,
    day,
    washStill,
    spiritStill,
    lowWines,
    feints,
    fms,
    vats,
    blend: blendState,
    hbs,
    despatchedLpl,
    intoVatsLpl,
    seed,
  }
}

/** Merge a parcel into a vessel, conserving LPL and respecting capacity. */
function mergeInto(v: Vessel, parcel: { litres: number; abv: number }): Vessel {
  const room = Math.max(0, v.capacity - v.litres)
  const taken = Math.min(parcel.litres, room)
  if (taken <= 0) return v
  const m = blend({ litres: v.litres, abv: v.abv }, { litres: taken, abv: parcel.abv })
  return { ...v, litres: m.litres, abv: m.abv }
}

/* ── derived readings, what the instruments would actually report ──────── */
export interface Reading {
  tag: Tag | string
  label: string
  value: number
  unit: string
  /** where this number comes from, so the operator can trace it */
  source: string
}

export function readings(s: PlantState): Reading[] {
  const fmsRho = abvToDensity20(s.fms.abv)
  const vatTotalLpl = s.vats.reduce((a, v) => a + lpl(v.litres, v.abv), 0)
  return [
    {
      tag: TAG.spiritDensity,
      label: 'New make strength',
      value: s.fms.abv,
      unit: '% ABV',
      source: `${TAG.spiritDensity} density ${fmsRho.toFixed(4)} g/cm3 corrected to 20 C`,
    },
    {
      tag: TAG.spiritTransferFlow,
      label: 'Spirit receiver stock',
      value: s.fms.litres,
      unit: 'L',
      source: `${TAG.spiritTransferFlow} mass flow integrated since last transfer`,
    },
    {
      tag: TAG.vatLevel,
      label: 'Vat house stock',
      value: vatTotalLpl,
      unit: 'LPL',
      source: `${TAG.vatLevel} level and ${TAG.vatDensity} strength across 12 vats`,
    },
    {
      tag: TAG.vatTemp,
      label: 'Warehouse mean',
      value: s.vats.reduce((a, v) => a + v.tempC, 0) / s.vats.length,
      unit: 'C',
      source: `${TAG.vatTemp} mean of 12 vat thermowells`,
    },
    {
      tag: TAG.blendDensity,
      label: 'Blend strength',
      value: s.blend.vessel.abv,
      unit: '% ABV',
      source: `${TAG.blendDensity} inline density on the reduction line`,
    },
    {
      tag: TAG.loadingFlow,
      label: 'Despatched today',
      value: s.despatchedLpl,
      unit: 'LPL',
      source: `${TAG.loadingFlow} mass flow at the loading arm`,
    },
  ]
}
