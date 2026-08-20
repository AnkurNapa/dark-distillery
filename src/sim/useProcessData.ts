/**
 * The data seam.
 *
 * Everything above this hook is written as if the plant were real. Swap the
 * `step` call for historian reads over OPC UA (IT-801) and the twin, the KPI tiles
 * and the agent all keep working untouched. That is the whole point of keeping the
 * simulator behind a hook with this name, the same seam brewery625 uses.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPlant, readings, step, type PlantState, type Reading } from './plant'
import { buildInsights, type Insight } from '../agent/insights'

/** Plant minutes advanced per real second, per speed setting. */
export const SPEEDS = [
  { label: 'Hold', perSec: 0 },
  { label: '1x', perSec: 1 },
  { label: '10x', perSec: 10 },
  { label: '60x', perSec: 60 },
] as const

const TICK_MS = 250

export interface ProcessData {
  state: PlantState
  readings: Reading[]
  insights: Insight[]
  speedIndex: number
  setSpeedIndex: (i: number) => void
  /** insights the operator has accepted or overridden, by id */
  settled: Record<string, 'accepted' | 'overridden'>
  settle: (id: string, how: 'accepted' | 'overridden') => void
}

export function useProcessData(): ProcessData {
  const [state, setState] = useState<PlantState>(() => createPlant())
  const [speedIndex, setSpeedIndex] = useState(2)
  const [settled, setSettled] = useState<Record<string, 'accepted' | 'overridden'>>({})
  const speedRef = useRef(speedIndex)
  speedRef.current = speedIndex

  useEffect(() => {
    const id = window.setInterval(() => {
      const perSec = SPEEDS[speedRef.current].perSec
      if (perSec === 0) return
      setState((s) => step(s, (perSec * TICK_MS) / 1000))
    }, TICK_MS)
    return () => window.clearInterval(id)
  }, [])

  const settle = useCallback((id: string, how: 'accepted' | 'overridden') => {
    setSettled((s) => ({ ...s, [id]: how }))
  }, [])

  const insights = useMemo(() => buildInsights(state), [state])
  const rs = useMemo(() => readings(state), [state])

  return { state, readings: rs, insights, speedIndex, setSpeedIndex, settled, settle }
}
