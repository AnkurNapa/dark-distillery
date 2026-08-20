/**
 * The proactive layer.
 *
 * Four behaviours, in order of how much authority they take:
 *   predict   say what is about to happen, with a time and a confidence
 *   recommend name the action and the cost of not taking it
 *   auto      act inside an agreed band and log that it did
 *   escalate  stop and ask the one operator, because it is outside the band
 *
 * Every insight carries its evidence as instrument tags. If a recommendation cannot
 * name the tag it came from, it does not get shown. That rule is what makes the
 * thing defensible at a stock take and trustworthy on a night shift.
 */

import { CUT_POLICY, type PlantState, TAG, projectRun } from '../sim/plant'
import { giveawayLpl, lpl, wastagePct } from '../domain/units'

export type InsightKind = 'predict' | 'recommend' | 'auto' | 'escalate'
export type Severity = 'info' | 'watch' | 'act' | 'critical'

export interface Insight {
  id: string
  kind: InsightKind
  severity: Severity
  /** which asset to highlight in the twin */
  asset: string
  title: string
  detail: string
  /** the instrument tags this conclusion rests on */
  evidence: string[]
  /** what to do about it */
  action?: string
  /** what it costs to do nothing, in the operator's units */
  cost?: string
  /** minutes until it matters, when that is knowable */
  etaMin?: number
  /** 0 to 1 */
  confidence?: number
}

/**
 * The autonomy bands. Inside these the plant acts on its own and tells you.
 * Outside them it stops and asks. This is the whole safety argument for running
 * a distillery with one person on shift, so it is a single explicit table rather
 * than logic scattered through the rules.
 *
 * These are placeholder bands for a demo plant. On a real site every row here is
 * a decision that needs a name against it and a HAZOP behind it.
 */
export const BANDS = {
  /** steam duty the controller may trim without asking */
  steamTrim: { min: 0.45, max: 0.85 },
  /** cut switch is automatic while the outturn lands in this strength window */
  outturnAbv: { min: 67.5, max: 71.5 },
  /** foam level the wash still may self-correct from */
  foamSelfCorrect: 0.72,
  /** reduction loop may trim water while blend strength is within this of target */
  blendTrimAbv: 0.35,
  /** vat house projected wastage that triggers escalation, % of LPL in */
  wastageAllowancePct: 1.75,
  /** spirit receiver fill fraction that forces a transfer decision */
  receiverFull: 0.85,
} as const

/**
 * Minutes until the spirit still vapour falls to the middle cut cut-off.
 * Both of these run the same still model the plant runs, so the forecast and the
 * outcome cannot quietly disagree.
 */
export function minutesToCutOff(s: PlantState): number {
  return projectRun(s.spiritStill, s.fms).minsToCutOff
}

/** Projected strength of the receiver once this middle cut finishes. */
export function projectedOutturnAbv(s: PlantState): number {
  return projectRun(s.spiritStill, s.fms).outturnAbv
}

function sev(order: Severity): number {
  return { critical: 0, act: 1, watch: 2, info: 3 }[order]
}

export function buildInsights(s: PlantState): Insight[] {
  const out: Insight[] = []

  /* ── 1. the spirit cut ─────────────────────────────────────────────── */
  const eta = minutesToCutOff(s)
  const outturn = projectedOutturnAbv(s)
  const inBand = outturn >= BANDS.outturnAbv.min && outturn <= BANDS.outturnAbv.max

  if (s.spiritStill.cut === 'middle' && Number.isFinite(eta)) {
    out.push({
      id: 'cut-eta',
      kind: 'predict',
      severity: eta < 20 ? 'act' : 'watch',
      asset: 'SS-01',
      title: `Middle cut ends in ${Math.round(eta)} min`,
      detail:
        `Distillate is at ${s.spiritStill.distillateAbv.toFixed(1)} % ABV and falling. ` +
        `At the current decay it reaches the ${CUT_POLICY.middleCutOffAbv} % cut-off in ` +
        `${Math.round(eta)} minutes. Projected outturn for the run is ${outturn.toFixed(2)} % ABV ` +
        `against a ${CUT_POLICY.targetOutturnAbv} % target.`,
      evidence: [TAG.spiritDensity],
      etaMin: eta,
      confidence: 0.86,
    })

    if (inBand) {
      out.push({
        id: 'cut-auto',
        kind: 'auto',
        severity: 'info',
        asset: 'SS-01',
        title: 'Cut switch will run unattended',
        detail:
          `Projected outturn ${outturn.toFixed(2)} % ABV sits inside the agreed band of ` +
          `${BANDS.outturnAbv.min} to ${BANDS.outturnAbv.max} % ABV, so the controller will make ` +
          `the switch to feints on the ${TAG.spiritDensity} reading and log it. No operator action.`,
        evidence: [TAG.spiritDensity, TAG.historian],
        confidence: 0.86,
      })
    } else {
      out.push({
        id: 'cut-escalate',
        kind: 'escalate',
        severity: 'critical',
        asset: 'SS-01',
        title: 'Cut decision is outside the band, operator required',
        detail:
          `Projected outturn ${outturn.toFixed(2)} % ABV falls outside ${BANDS.outturnAbv.min} to ` +
          `${BANDS.outturnAbv.max} % ABV. The controller will not switch the cut on its own. ` +
          `Either accept a run off target or move the cut-off strength for this run.`,
        evidence: [TAG.spiritDensity],
        action: 'Accept projected outturn, or set a one-run cut-off and sign it',
        cost: `${Math.abs(outturn - CUT_POLICY.targetOutturnAbv).toFixed(2)} % ABV off target on the whole run`,
        etaMin: eta,
        confidence: 0.86,
      })
    }
  }

  /* ── 2. wash still foaming ─────────────────────────────────────────── */
  const foam = s.washStill.foam
  if (foam > 0.55) {
    const overBand = foam > BANDS.foamSelfCorrect
    out.push({
      id: 'foam',
      kind: overBand ? 'escalate' : 'auto',
      severity: overBand ? 'critical' : 'act',
      asset: 'WS-01',
      title: overBand
        ? 'Foam above the self-correct limit, carryover risk'
        : 'Trimming steam to hold foam down',
      detail: overBand
        ? `Foam index ${foam.toFixed(2)} is above the ${BANDS.foamSelfCorrect} limit the controller ` +
          `may act on alone. Carryover puts wash solids into the low wines and the burnt note ` +
          `carries through every later cut.`
        : `Foam index ${foam.toFixed(2)} is rising. Steam duty is being trimmed from ` +
          `${s.washStill.steam.toFixed(2)} inside the ${BANDS.steamTrim.min} to ${BANDS.steamTrim.max} band.`,
      evidence: ['WS-01 steam flow', 'WS-01 head temperature'],
      action: overBand ? 'Cut steam manually and hold the run, or accept carryover risk' : undefined,
      cost: overBand ? 'A carryover event contaminates the low wines charge for this and the next run' : undefined,
      confidence: 0.72,
    })
  }

  /* ── 3. vat house against the wastage allowance ────────────────────── */
  const vatLpl = s.vats.reduce((a, v) => a + lpl(v.litres, v.abv), 0)
  const lossPct = wastagePct(s.intoVatsLpl, vatLpl)
  const daysHeld = Math.max(1, -Math.min(...s.vats.map((v) => v.filledDay)))
  const annualisedPct = (lossPct / daysHeld) * 365
  if (annualisedPct > BANDS.wastageAllowancePct * 0.8) {
    const over = annualisedPct > BANDS.wastageAllowancePct
    out.push({
      id: 'wastage',
      kind: over ? 'recommend' : 'predict',
      severity: over ? 'act' : 'watch',
      asset: 'VAT-HOUSE',
      title: over
        ? `Projected wastage ${annualisedPct.toFixed(2)} % is over the allowance`
        : `Wastage tracking to ${annualisedPct.toFixed(2)} % against a ${BANDS.wastageAllowancePct} % allowance`,
      detail:
        `Vat house holds ${Math.round(vatLpl).toLocaleString()} LPL against ` +
        `${Math.round(s.intoVatsLpl).toLocaleString()} LPL received. Loss to date is ` +
        `${lossPct.toFixed(2)} %, which annualises to ${annualisedPct.toFixed(2)} %. ` +
        `Warehouse mean is ${(s.vats.reduce((a, v) => a + v.tempC, 0) / s.vats.length).toFixed(1)} C.`,
      evidence: [TAG.vatLevel, TAG.vatTemp, TAG.vatDensity],
      action: over
        ? 'Pull the warmest vats forward in the blending plan and evidence the loss before stock take'
        : undefined,
      cost: over
        ? `Spirit lost beyond the allowance attracts duty. ${Math.round(
            ((annualisedPct - BANDS.wastageAllowancePct) / 100) * s.intoVatsLpl,
          ).toLocaleString()} LPL a year exposed at current rate`
        : undefined,
      confidence: 0.81,
    })
  }

  /* ── 4. blending giveaway ──────────────────────────────────────────── */
  const b = s.blend
  const drift = b.vessel.abv - b.target.abv
  if (drift > 0.05) {
    const give = giveawayLpl(b.vessel.litres, b.vessel.abv, b.target.abv)
    const withinTrim = drift <= BANDS.blendTrimAbv
    out.push({
      id: 'giveaway',
      kind: withinTrim ? 'auto' : 'recommend',
      severity: withinTrim ? 'info' : 'act',
      asset: 'BL-01',
      title: withinTrim
        ? `Reduction loop trimming, ${drift.toFixed(2)} % above target`
        : `Blend is ${drift.toFixed(2)} % ABV over target`,
      detail:
        `${TAG.blendDensity} reads ${b.vessel.abv.toFixed(2)} % ABV against a ` +
        `${b.target.abv} % target on ${Math.round(b.vessel.litres).toLocaleString()} L. ` +
        (b.closedLoop
          ? 'Water addition is on closed loop against inline density.'
          : 'Water addition is open loop on a calculated ratio, which is where giveaway comes from.'),
      evidence: [TAG.blendDensity, TAG.blendWater, TAG.blendSpirit],
      action: withinTrim ? undefined : 'Hold the transfer and let the loop close before releasing',
      cost: `${give.toFixed(0)} LPL given away on this vessel alone`,
      confidence: 0.93,
    })
  }

  /* ── 5. lab confirmation is stale ──────────────────────────────────── */
  if (b.labAgeMin > 90) {
    out.push({
      id: 'lab-stale',
      kind: 'recommend',
      severity: 'watch',
      asset: 'LAB',
      title: `No lab confirmation for ${Math.round(b.labAgeMin / 60)} h`,
      detail:
        `Inline density is only as good as its last check against the reference meter. ` +
        `${TAG.labReference} has not confirmed the ${TAG.blendDensity} reading this shift.`,
      evidence: [TAG.labReference, TAG.blendDensity],
      action: 'Draw a sample and verify the inline meter against the benchtop',
      cost: 'An unverified inline reading has no standing at a stock take',
      confidence: 1,
    })
  }

  /* ── 6. spirit receiver filling ────────────────────────────────────── */
  const fill = s.fms.litres / s.fms.capacity
  if (fill > BANDS.receiverFull * 0.8) {
    const minsToFull = s.spiritStill.rateLpm > 0
      ? (s.fms.capacity * BANDS.receiverFull - s.fms.litres) / s.spiritStill.rateLpm
      : Infinity
    out.push({
      id: 'receiver',
      kind: fill > BANDS.receiverFull ? 'escalate' : 'predict',
      severity: fill > BANDS.receiverFull ? 'act' : 'watch',
      asset: 'FMS-01',
      title:
        fill > BANDS.receiverFull
          ? 'Spirit receiver at transfer limit'
          : `Spirit receiver full in ${Math.round(minsToFull)} min`,
      detail:
        `Receiver holds ${Math.round(s.fms.litres).toLocaleString()} L at ` +
        `${s.fms.abv.toFixed(2)} % ABV, ${(fill * 100).toFixed(0)} % of capacity. ` +
        `Transfer to the vat house is measured on ${TAG.spiritTransferFlow}.`,
      evidence: [TAG.spiritTransferFlow, TAG.spiritDensity],
      action: fill > BANDS.receiverFull ? 'Authorise transfer to vat house' : undefined,
      etaMin: Number.isFinite(minsToFull) ? minsToFull : undefined,
      confidence: 0.9,
    })
  }

  /* ── 7. CIP concentration ──────────────────────────────────────────── */
  if (s.cip.causticPct < 1.8 || s.cip.causticPct > 2.6) {
    out.push({
      id: 'cip',
      kind: 'recommend',
      severity: 'watch',
      asset: 'CIP',
      title: `CIP caustic at ${s.cip.causticPct.toFixed(2)} %`,
      detail:
        `${TAG.cipCaustic} reads outside the 1.8 to 2.6 % working band. Dosing blind is the ` +
        `usual reason a plant overspends on chemicals and still gets a poor clean.`,
      evidence: [TAG.cipCaustic],
      action: 'Correct the dose against the density reading before the next clean',
      confidence: 0.95,
    })
  }

  return out.sort((a, c) => sev(a.severity) - sev(c.severity) || (a.etaMin ?? 1e9) - (c.etaMin ?? 1e9))
}
