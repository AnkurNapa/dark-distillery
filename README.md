# Dark Distillery

A digital twin and control surface for a malt spirit plant run by one person.
Two themes: light (day office, the default) and dark (night shift). Toggle in the top bar, remembered.
Spirit side only: wash still through to the loading bay.

```bash
npm install
npm run dev      # http://localhost:5173/dark-distillery/
npm test         # 46 tests, logic only
npm run build    # static, deploys to GitHub Pages
```

## What it is

Three layers, each replaceable without touching the others.

| Layer | Files | Job |
|---|---|---|
| Domain | `src/domain/units.ts` | Density, strength, temperature correction, LPL, blending, giveaway |
| Plant | `src/sim/plant.ts` | The spirit-side process model and the batch cycle |
| Seam | `src/sim/useProcessData.ts` | The one place data enters the app |
| Agent | `src/agent/insights.ts` | Predictions, recommendations, autonomy bands |
| Twin | `src/twin/` | The 3D scene |
| Ops | `src/ops/panels.tsx` | KPI tiles, the proactive stack, asset detail |

## The four proactive behaviours

- **predict** what is about to happen, with a time and a confidence
- **recommend** the action and what it costs to skip it
- **auto** act inside an agreed band and log it
- **escalate** stop and ask, because it is outside the band

The bands live in one table, `BANDS` in `src/agent/insights.ts`. That table is the
entire argument for running the plant with one person on shift, so it is deliberately
in one place rather than scattered through the rules.

## Rules the code holds itself to

- **Alcohol is conserved.** The stills are modelled as Rayleigh distillation: the pot
  gives up what leaves it and nothing more. There is a test for this.
- **Nothing appears without its tag.** Every number on screen names the instrument it
  came from. An insight with no evidence does not render.
- **Base units throughout.** g/cm3, degrees C, litres, LPL.

## What this is not

- **Not connected to any plant.** `useProcessData` runs a simulator. Swap `step()` for
  historian reads over OPC UA and everything above it is unchanged.
- **Not installed instrumentation.** DT-101, FT-102, LT-201, TT-202, DT-203, DT-301,
  FT-302, FT-303, FT-401, AT-601, QI-701 and IT-801 are *proposed* in a spirit-side
  instrument schedule. None of them are installed anywhere.
- **Not duty-grade measurement.** Strength here is a monotone interpolation over
  published ethanol-water density, good to about +/- 0.1 % ABV. Duty assessment on an
  Indian site remains the excise officer's gauge and proving. See the note at the top of
  `units.ts`.
- **Not a HAZOP.** Every autonomy band is a placeholder that needs a name against it
  before it runs a real still.

## Deploy

`vite.config.ts` sets `base` to `/dark-distillery/` for GitHub Pages project hosting.
For a different path, `BASE=/ npm run build`.
