import type { Theme } from '../ops/useTheme'

/**
 * Scene colours and lighting, per theme.
 *
 * A canvas cannot read CSS custom properties, so the twin gets told what theme it
 * is in rather than inheriting it. Keeping the whole scene palette in one table
 * means the two themes can be compared side by side instead of hunted through
 * twenty material props.
 *
 * The light theme is not the dark one lightened. A dark plant is lit by its own
 * equipment, so the still glow does the work and ambient is almost nothing. A lit
 * plant is lit by the room, so ambient carries it and the glow becomes a hint.
 */
export interface ScenePalette {
  bg: string
  fog: [near: number, far: number]
  floor: string
  gridMajor: string
  gridMinor: string

  copper: string
  copperLit: string
  steel: string
  shellOpacity: number

  tankerBody: string
  tankerCab: string
  tankerWheel: string

  textId: string
  textName: string

  ambient: number
  hemiSky: string
  hemiGround: string
  hemiIntensity: number
  dirIntensity: number
  stillLight: number
  bayLight: number
  /** how hard the vessel liquid glows. On light ground a glowing solid reads as flat */
  liquidEmissive: number
  glowBase: number
}

export const PALETTES: Record<Theme, ScenePalette> = {
  dark: {
    bg: '#08090b',
    fog: [26, 62],
    floor: '#0d0f12',
    gridMajor: '#1d232a',
    gridMinor: '#151a1f',

    copper: '#8a5a2b',
    copperLit: '#c9762f',
    steel: '#4a525a',
    shellOpacity: 0.42,

    tankerBody: '#5b636b',
    tankerCab: '#3d444b',
    tankerWheel: '#1b1f24',

    textId: '#c9762f',
    textName: '#e9e5db',

    ambient: 0.16,
    hemiSky: '#2a3239',
    hemiGround: '#07080a',
    hemiIntensity: 0.35,
    dirIntensity: 0.5,
    stillLight: 22,
    bayLight: 10,
    liquidEmissive: 0.42,
    glowBase: 0.35,
  },

  light: {
    bg: '#f2eee5',
    fog: [34, 78],
    floor: '#e7e1d4',
    gridMajor: '#d2cabb',
    gridMinor: '#e0dacd',

    copper: '#b0692c',
    copperLit: '#d98a3f',
    steel: '#8c939a',
    shellOpacity: 0.52,

    tankerBody: '#98a0a8',
    tankerCab: '#79818a',
    tankerWheel: '#3a4046',

    textId: '#a2521b',
    textName: '#191c20',

    ambient: 0.82,
    hemiSky: '#ffffff',
    hemiGround: '#cfc7b6',
    hemiIntensity: 0.7,
    dirIntensity: 1.1,
    stillLight: 7,
    bayLight: 4,
    liquidEmissive: 0.16,
    glowBase: 0.12,
  },
}
