/**
 * The twin: spirit side of the plant, laid out in process order.
 *
 * Still house runs left to right along the back. The vat house sits in front of it.
 * Blending and the loading bay close the line on the right. Camera is free.
 */

import { OrbitControls } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import { Floor, PaletteProvider, Pipe, PotStill, Tank, Tanker, type Vec3 } from './parts'
import { PALETTES } from './palette'
import type { PlantState } from '../sim/plant'
import type { Insight } from '../agent/insights'
import type { Theme } from '../ops/useTheme'

/** One place that knows where everything stands. The asset card reads this too. */
export const LAYOUT: Record<string, Vec3> = {
  'WS-01': [-13, 0, -7],
  'LW-01': [-8.6, 0, -7],
  'SS-01': [-4.6, 0, -7],
  'HF-01': [-0.6, 0, -7],
  'FMS-01': [2.8, 0, -7],
  'VAT-HOUSE': [-4, 0, 2],
  'BL-01': [8.5, 0, -2],
  'HBS-01': [11.5, 0, 2],
  'TB-01': [9, 0, 7.5],
  CIP: [14, 0, -6],
  LAB: [-13, 0, 2],
}

const CUT_COLOR: Record<string, string> = {
  foreshots: '#c8503a',
  middle: '#5aa878',
  feints: '#d9a441',
}

function vatPosition(i: number): Vec3 {
  const col = i % 6
  const row = Math.floor(i / 6)
  return [-9 + col * 2.1, 0, 1 + row * 2.6]
}

interface Props {
  state: PlantState
  insights: Insight[]
  selected: string | null
  onSelect: (id: string | null) => void
  theme: Theme
}

export function Scene({ state, insights, selected, onSelect, theme }: Props) {
  const pal = PALETTES[theme]
  /** worst severity currently pointed at each asset */
  const alarmFor = (id: string): 'critical' | 'act' | 'watch' | null => {
    const hits = insights.filter((i) => i.asset === id)
    if (hits.some((i) => i.severity === 'critical')) return 'critical'
    if (hits.some((i) => i.severity === 'act')) return 'act'
    if (hits.some((i) => i.severity === 'watch')) return 'watch'
    return null
  }

  const s = state

  return (
    <Canvas
      shadows
      camera={{ position: [16, 13, 20], fov: 42 }}
      onPointerMissed={() => onSelect(null)}
      dpr={[1, 2]}
    >
      <color attach="background" args={[pal.bg]} />
      <fog attach="fog" args={[pal.bg, pal.fog[0], pal.fog[1]]} />

      <PaletteProvider value={pal}>
      {/* dark: the plant lights itself. light: the room lights the plant. */}
      <ambientLight intensity={pal.ambient} />
      <hemisphereLight args={[pal.hemiSky, pal.hemiGround, pal.hemiIntensity]} />
      <directionalLight position={[10, 18, 8]} intensity={pal.dirIntensity} castShadow />
      <pointLight position={[-13, 4, -7]} intensity={pal.stillLight} distance={16} color={pal.copperLit} />
      <pointLight position={[-4.6, 4, -7]} intensity={pal.stillLight} distance={16} color={pal.copperLit} />
      <pointLight position={[9, 3, 7.5]} intensity={pal.bayLight} distance={14} color="#4fa3c7" />

      <Floor />

      {/* ── still house ─────────────────────────────────────────────── */}
      <PotStill
        id="WS-01"
        name="Wash Still"
        position={LAYOUT['WS-01']}
        scale={1.15}
        running={s.washStill.phase === 'running'}
        heat={s.washStill.steam}
        cutColor={s.washStill.foam > 0.72 ? '#c8503a' : undefined}
        selected={selected === 'WS-01'}
        alarm={alarmFor('WS-01')}
        onSelect={onSelect}
      />
      <Tank
        id="LW-01"
        name="Low Wines"
        position={LAYOUT['LW-01']}
        fill={s.lowWines.litres / s.lowWines.capacity}
        liquidColor="#b8a06a"
        selected={selected === 'LW-01'}
        alarm={alarmFor('LW-01')}
        onSelect={onSelect}
      />
      <PotStill
        id="SS-01"
        name="Spirit Still"
        position={LAYOUT['SS-01']}
        running={s.spiritStill.phase === 'running'}
        heat={s.spiritStill.steam}
        cutColor={CUT_COLOR[s.spiritStill.cut]}
        selected={selected === 'SS-01'}
        alarm={alarmFor('SS-01')}
        onSelect={onSelect}
      />
      <Tank
        id="HF-01"
        name="Heads & Feints"
        position={LAYOUT['HF-01']}
        radius={0.7}
        height={2.2}
        fill={s.feints.litres / s.feints.capacity}
        liquidColor="#d9a441"
        selected={selected === 'HF-01'}
        alarm={alarmFor('HF-01')}
        onSelect={onSelect}
      />
      <Tank
        id="FMS-01"
        name="Spirit Receiver"
        position={LAYOUT['FMS-01']}
        radius={0.95}
        height={2.9}
        fill={s.fms.litres / s.fms.capacity}
        liquidColor="#e0c98c"
        selected={selected === 'FMS-01'}
        alarm={alarmFor('FMS-01')}
        onSelect={onSelect}
      />

      {/* ── vat house ───────────────────────────────────────────────── */}
      {s.vats.map((v, i) => (
        <Tank
          key={v.id}
          id={v.id}
          name={v.name}
          position={vatPosition(i)}
          radius={0.72}
          height={2.1}
          fill={v.litres / v.capacity}
          liquidColor="#c9a15e"
          selected={selected === v.id}
          alarm={selected === v.id ? null : alarmFor('VAT-HOUSE')}
          onSelect={onSelect}
          showLabel={false}
        />
      ))}

      {/* ── blending and despatch ───────────────────────────────────── */}
      <Tank
        id="BL-01"
        name="Blending"
        position={LAYOUT['BL-01']}
        radius={1.1}
        height={3.1}
        fill={s.blend.vessel.litres / s.blend.vessel.capacity}
        liquidColor="#cf9b52"
        selected={selected === 'BL-01'}
        alarm={alarmFor('BL-01')}
        onSelect={onSelect}
      />
      <Tank
        id="HBS-01"
        name="HBS Storage"
        position={LAYOUT['HBS-01']}
        radius={1.25}
        height={3.4}
        fill={s.hbs.litres / s.hbs.capacity}
        liquidColor="#c08f4d"
        selected={selected === 'HBS-01'}
        alarm={alarmFor('HBS-01')}
        onSelect={onSelect}
      />
      <Tanker
        id="TB-01"
        name="Loading Bay"
        position={LAYOUT['TB-01']}
        selected={selected === 'TB-01'}
        alarm={alarmFor('TB-01')}
        onSelect={onSelect}
      />

      {/* ── flows ───────────────────────────────────────────────────── */}
      <Pipe from={LAYOUT['WS-01']} to={LAYOUT['LW-01']} active={s.washStill.rateLpm > 0} color="#b8a06a" />
      <Pipe from={LAYOUT['LW-01']} to={LAYOUT['SS-01']} active color="#b8a06a" />
      <Pipe
        from={LAYOUT['SS-01']}
        to={LAYOUT['FMS-01']}
        active={s.spiritStill.cut === 'middle'}
        color="#e0c98c"
      />
      <Pipe
        from={LAYOUT['SS-01']}
        to={LAYOUT['HF-01']}
        active={s.spiritStill.cut !== 'middle'}
        color="#d9a441"
      />
      <Pipe from={LAYOUT['HF-01']} to={LAYOUT['SS-01']} active={false} y={0.28} />
      <Pipe from={LAYOUT['FMS-01']} to={[-4, 0, 1]} active color="#e0c98c" />
      <Pipe from={[1, 0, 3.6]} to={LAYOUT['BL-01']} active color="#c9a15e" />
      <Pipe from={LAYOUT['BL-01']} to={LAYOUT['HBS-01']} active color="#cf9b52" />
      <Pipe from={LAYOUT['HBS-01']} to={LAYOUT['TB-01']} active={s.despatchedLpl > 0} color="#4fa3c7" />

      <OrbitControls
        makeDefault
        target={[0, 1, 0]}
        maxPolarAngle={Math.PI / 2.15}
        minDistance={8}
        maxDistance={54}
        enableDamping
      />
      </PaletteProvider>
    </Canvas>
  )
}
