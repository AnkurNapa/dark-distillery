/**
 * Twin geometry.
 *
 * Deliberately simple solids. A distillery twin earns its place by making state
 * legible at a glance, not by looking like a render. Fill level, cut colour and
 * alarm ring do the work; the shapes only have to be recognisable.
 */

import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { createContext, useContext, useMemo, useRef, type ReactNode } from 'react'
import * as THREE from 'three'
import { PALETTES, type ScenePalette } from './palette'

/** The scene tells its parts what theme they are in; a canvas cannot read CSS. */
const PaletteCtx = createContext<ScenePalette>(PALETTES.dark)
export const PaletteProvider = PaletteCtx.Provider
export const usePalette = () => useContext(PaletteCtx)

export type Vec3 = [number, number, number]

export interface AssetProps {
  id: string
  name: string
  position: Vec3
  selected?: boolean
  alarm?: 'critical' | 'act' | 'watch' | null
  onSelect?: (id: string) => void
}

const ALARM_COLOR: Record<string, string> = {
  critical: '#c8503a',
  act: '#c9762f',
  watch: '#d9a441',
}

/** Pulsing ring on the floor under anything that wants attention. */
function AlarmRing({ level, radius }: { level: NonNullable<AssetProps['alarm']>; radius: number }) {
  const ref = useRef<THREE.Mesh>(null)
  useFrame(({ clock }) => {
    if (!ref.current) return
    const t = clock.getElapsedTime()
    const m = ref.current.material as THREE.MeshBasicMaterial
    m.opacity = 0.28 + Math.sin(t * (level === 'critical' ? 5 : 2.2)) * 0.2
  })
  return (
    <mesh ref={ref} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
      <ringGeometry args={[radius * 1.25, radius * 1.55, 48]} />
      <meshBasicMaterial color={ALARM_COLOR[level]} transparent opacity={0.3} side={THREE.DoubleSide} />
    </mesh>
  )
}

function Nameplate({ id, name, y, dim }: { id: string; name: string; y: number; dim?: boolean }) {
  const p = usePalette()
  return (
    <Html position={[0, y, 0]} center distanceFactor={26} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
      <div style={{ textAlign: 'center', whiteSpace: 'nowrap', opacity: dim ? 0.55 : 1 }}>
        <div
          style={{
            fontFamily: "'IBM Plex Mono', monospace",
            fontSize: 9,
            letterSpacing: '0.18em',
            color: p.textId,
          }}
        >
          {id}
        </div>
        <div
          style={{
            fontFamily: "'Bricolage Grotesque', sans-serif",
            fontSize: 12,
            fontWeight: 600,
            color: p.textName,
          }}
        >
          {name}
        </div>
      </div>
    </Html>
  )
}

function Selectable({
  id,
  onSelect,
  children,
}: {
  id: string
  onSelect?: (id: string) => void
  children: ReactNode
}) {
  return (
    <group
      onClick={(e) => {
        e.stopPropagation()
        onSelect?.(id)
      }}
      onPointerOver={(e) => {
        e.stopPropagation()
        document.body.style.cursor = 'pointer'
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto'
      }}
    >
      {children}
    </group>
  )
}

/* ── pot still ─────────────────────────────────────────────────────────── */
export function PotStill({
  id,
  name,
  position,
  scale = 1,
  running,
  heat,
  cutColor,
  selected,
  alarm,
  onSelect,
}: AssetProps & { scale?: number; running: boolean; heat: number; cutColor?: string }) {
  const p = usePalette()
  const glow = useRef<THREE.MeshStandardMaterial>(null)
  useFrame(({ clock }) => {
    if (!glow.current) return
    const t = clock.getElapsedTime()
    glow.current.emissiveIntensity = running
      ? p.glowBase + heat * p.glowBase * 1.4 + Math.sin(t * 1.6) * 0.08
      : p.glowBase * 0.12
  })

  return (
    <group position={position}>
      <Selectable id={id} onSelect={onSelect}>
        {/* pot */}
        <mesh position={[0, 0.9 * scale, 0]} castShadow>
          <cylinderGeometry args={[1.05 * scale, 1.35 * scale, 1.8 * scale, 32]} />
          <meshStandardMaterial
            ref={glow}
            color={p.copper}
            emissive={p.copperLit}
            emissiveIntensity={p.glowBase}
            roughness={0.34}
            metalness={0.86}
          />
        </mesh>
        {/* shoulder */}
        <mesh position={[0, 2.05 * scale, 0]}>
          <cylinderGeometry args={[0.34 * scale, 1.05 * scale, 0.72 * scale, 32]} />
          <meshStandardMaterial color={p.copper} roughness={0.3} metalness={0.9} />
        </mesh>
        {/* swan neck */}
        <mesh position={[0, 2.95 * scale, 0]}>
          <cylinderGeometry args={[0.24 * scale, 0.3 * scale, 1.15 * scale, 24]} />
          <meshStandardMaterial color={p.copper} roughness={0.28} metalness={0.9} />
        </mesh>
        {/* lyne arm */}
        <mesh position={[0.62 * scale, 3.45 * scale, 0]} rotation={[0, 0, -Math.PI / 2.6]}>
          <cylinderGeometry args={[0.17 * scale, 0.17 * scale, 1.5 * scale, 20]} />
          <meshStandardMaterial color={p.copper} roughness={0.3} metalness={0.9} />
        </mesh>
        {/* cut indicator collar */}
        {cutColor && (
          <mesh position={[0, 1.85 * scale, 0]}>
            <torusGeometry args={[1.0 * scale, 0.055 * scale, 10, 40]} />
            <meshStandardMaterial color={cutColor} emissive={cutColor} emissiveIntensity={1.3} />
          </mesh>
        )}
        {selected && <AlarmRing level="watch" radius={1.5 * scale} />}
        {alarm && <AlarmRing level={alarm} radius={1.5 * scale} />}
      </Selectable>
      <Nameplate id={id} name={name} y={4.4 * scale} />
    </group>
  )
}

/* ── vertical tank with a visible fill line ────────────────────────────── */
export function Tank({
  id,
  name,
  position,
  radius = 0.85,
  height = 2.6,
  fill,
  liquidColor = '#e0c98c',
  selected,
  alarm,
  onSelect,
  showLabel = true,
}: AssetProps & {
  radius?: number
  height?: number
  fill: number
  liquidColor?: string
  showLabel?: boolean
}) {
  const p = usePalette()
  const f = Math.max(0.02, Math.min(1, fill))
  return (
    <group position={position}>
      <Selectable id={id} onSelect={onSelect}>
        {/* liquid */}
        <mesh position={[0, (height * f) / 2 + 0.05, 0]}>
          <cylinderGeometry args={[radius * 0.93, radius * 0.93, height * f, 28]} />
          <meshStandardMaterial
            color={liquidColor}
            emissive={liquidColor}
            emissiveIntensity={p.liquidEmissive}
            roughness={0.25}
          />
        </mesh>
        {/* shell */}
        <mesh position={[0, height / 2 + 0.05, 0]}>
          <cylinderGeometry args={[radius, radius, height, 28, 1, true]} />
          <meshStandardMaterial
            color={p.steel}
            roughness={0.42}
            metalness={0.72}
            transparent
            opacity={p.shellOpacity}
            side={THREE.DoubleSide}
          />
        </mesh>
        {/* top */}
        <mesh position={[0, height + 0.05, 0]}>
          <cylinderGeometry args={[radius, radius, 0.08, 28]} />
          <meshStandardMaterial color={p.steel} roughness={0.4} metalness={0.75} />
        </mesh>
        {selected && <AlarmRing level="watch" radius={radius + 0.2} />}
        {alarm && <AlarmRing level={alarm} radius={radius + 0.2} />}
      </Selectable>
      {showLabel && <Nameplate id={id} name={name} y={height + 0.85} />}
    </group>
  )
}

/* ── road tanker at the loading bay ────────────────────────────────────── */
export function Tanker({ id, name, position, selected, alarm, onSelect }: AssetProps) {
  const p = usePalette()
  return (
    <group position={position}>
      <Selectable id={id} onSelect={onSelect}>
        <mesh position={[0, 1.15, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.78, 0.78, 4.4, 24]} />
          <meshStandardMaterial color={p.tankerBody} roughness={0.45} metalness={0.7} />
        </mesh>
        <mesh position={[2.85, 0.9, 0]}>
          <boxGeometry args={[1.5, 1.4, 1.5]} />
          <meshStandardMaterial color={p.tankerCab} roughness={0.6} metalness={0.4} />
        </mesh>
        {[-1.7, -0.5, 2.7].map((x) => (
          <mesh key={x} position={[x, 0.36, 0.85]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.36, 0.36, 0.24, 16]} />
            <meshStandardMaterial color={p.tankerWheel} roughness={0.9} />
          </mesh>
        ))}
        {selected && <AlarmRing level="watch" radius={2.6} />}
        {alarm && <AlarmRing level={alarm} radius={2.6} />}
      </Selectable>
      <Nameplate id={id} name={name} y={2.5} />
    </group>
  )
}

/* ── pipe with travelling flow markers ─────────────────────────────────── */
export function Pipe({
  from,
  to,
  active,
  color = '#c9762f',
  y = 0.45,
}: {
  from: Vec3
  to: Vec3
  active: boolean
  color?: string
  y?: number
}) {
  const a = useMemo(() => new THREE.Vector3(from[0], y, from[2]), [from, y])
  const b = useMemo(() => new THREE.Vector3(to[0], y, to[2]), [to, y])
  const mid = useMemo(() => a.clone().add(b).multiplyScalar(0.5), [a, b])
  const len = useMemo(() => a.distanceTo(b), [a, b])
  const quat = useMemo(() => {
    const dir = b.clone().sub(a).normalize()
    return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)
  }, [a, b])

  const p = usePalette()
  const dots = useRef<THREE.Group>(null)
  useFrame(({ clock }) => {
    if (!dots.current || !active) return
    const t = clock.getElapsedTime()
    dots.current.children.forEach((c, i) => {
      const p = ((t * 0.28 + i / 3) % 1)
      c.position.copy(a.clone().lerp(b, p))
      const m = (c as THREE.Mesh).material as THREE.MeshBasicMaterial
      m.opacity = Math.sin(p * Math.PI) * 0.9
    })
  })

  return (
    <group>
      <mesh position={mid} quaternion={quat}>
        <cylinderGeometry args={[0.055, 0.055, len, 10]} />
        <meshStandardMaterial color={p.steel} roughness={0.6} metalness={0.5} />
      </mesh>
      {active && (
        <group ref={dots}>
          {[0, 1, 2].map((i) => (
            <mesh key={i}>
              <sphereGeometry args={[0.11, 10, 10]} />
              <meshBasicMaterial color={color} transparent opacity={0.8} />
            </mesh>
          ))}
        </group>
      )}
    </group>
  )
}

/** Floor plate with a faint grid, so the eye has somewhere to stand. */
export function Floor() {
  const p = usePalette()
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]} receiveShadow>
        <planeGeometry args={[80, 60]} />
        <meshStandardMaterial color={p.floor} roughness={1} />
      </mesh>
      <gridHelper args={[80, 40, p.gridMajor, p.gridMinor]} position={[0, 0, 0]} />
    </>
  )
}
