import { Platform, type TextStyle, type ViewStyle } from 'react-native';

/**
 * The single source of design decisions for the application.
 *
 * Screens compose these tokens instead of literal colours, sizes, or shadows, so a change
 * to the palette or the rhythm lands everywhere at once and no surface drifts on its own.
 */

/** Raw ramps. Screens should reach for the semantic roles below, not these. */
const palette = {
  teal900: '#053E3C',
  teal800: '#075C5A',
  teal700: '#0A7570',
  teal600: '#0E8F87',
  teal500: '#17A79C',
  teal100: '#D3EDE9',
  teal50: '#EAF6F4',

  navy900: '#052430',
  navy800: '#093244',
  navy700: '#0E4459',

  slate900: '#0C232B',
  slate700: '#204049',
  slate500: '#4B6A72',
  slate400: '#6E888E',
  slate300: '#9DB2B6',
  slate200: '#C9D8DA',
  slate100: '#E2EBEC',
  slate50: '#F1F6F6',

  amber500: '#E9992F',
  amber100: '#FDF0DC',
  coral500: '#E8604F',
  coral100: '#FDE9E5',
  violet500: '#6C5CE7',
  violet100: '#ECEAFB',

  green600: '#1F8A55',
  green100: '#DCF3E6',
  red600: '#C4342C',
  red100: '#FCEAE8',

  white: '#FFFFFF',
} as const;

export const colors = {
  // Backgrounds
  background: palette.slate50,
  backgroundAlt: '#E9F1F1',
  surface: palette.white,
  surfaceSunken: palette.slate100,
  surfaceInverse: palette.navy900,

  // Text
  ink: palette.slate900,
  inkSoft: palette.slate700,
  muted: palette.slate500,
  faint: palette.slate400,
  onDark: palette.white,
  onDarkSoft: '#C6DEDC',

  // Brand
  primary: palette.teal700,
  primaryBright: palette.teal600,
  primaryDark: palette.teal800,
  primaryDeep: palette.teal900,
  primarySoft: palette.teal100,
  primaryFaint: palette.teal50,
  navy: palette.navy800,
  navyDeep: palette.navy900,

  // Expressive accents, used sparingly and always paired with a label
  accent: palette.amber500,
  accentSoft: palette.amber100,
  coral: palette.coral500,
  coralSoft: palette.coral100,
  violet: palette.violet500,
  violetSoft: palette.violet100,

  // Status
  success: palette.green600,
  successSoft: palette.green100,
  danger: palette.red600,
  dangerSoft: palette.red100,
  warning: '#A65E00',
  warningSoft: '#FDF0DC',
  info: palette.navy700,
  infoSoft: '#E4F0F5',

  // Lines and scrims
  border: palette.slate200,
  borderSoft: palette.slate100,
  borderStrong: palette.slate300,
  scrim: 'rgba(5, 36, 48, 0.46)',
  scrimSoft: 'rgba(5, 36, 48, 0.24)',
  glass: 'rgba(255, 255, 255, 0.94)',

  // Legacy aliases kept so incidental references stay meaningful
  water: palette.teal50,
  sand: '#F6EFE1',
  white: palette.white,
} as const;

/** 4pt rhythm. Every gap, pad and margin resolves to one of these. */
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, huge: 44 } as const;

export const radii = { xs: 8, sm: 12, md: 16, lg: 22, xl: 28, pill: 999 } as const;

/**
 * The type scale. Size and weight move together: display and title carry the page,
 * body carries the reading, and caption/overline carry the metadata.
 */
export const type = {
  display: { fontSize: 30, lineHeight: 36, fontWeight: '800', letterSpacing: -0.7 },
  title: { fontSize: 24, lineHeight: 30, fontWeight: '800', letterSpacing: -0.5 },
  heading: { fontSize: 19, lineHeight: 25, fontWeight: '700', letterSpacing: -0.3 },
  subhead: { fontSize: 16, lineHeight: 22, fontWeight: '700', letterSpacing: -0.1 },
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' },
  bodyStrong: { fontSize: 15, lineHeight: 22, fontWeight: '600' },
  callout: { fontSize: 14, lineHeight: 20, fontWeight: '500' },
  caption: { fontSize: 12, lineHeight: 17, fontWeight: '500' },
  overline: { fontSize: 11, lineHeight: 14, fontWeight: '700', letterSpacing: 1.1, textTransform: 'uppercase' },
} as const satisfies Record<string, TextStyle>;

/** Elevation presets. Height and blur scale together so cards never look pasted on. */
export const shadow = {
  none: {} as ViewStyle,
  sm: Platform.select<ViewStyle>({
    ios: { shadowColor: palette.navy900, shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
    default: { elevation: 1 },
  })!,
  md: Platform.select<ViewStyle>({
    ios: { shadowColor: palette.navy900, shadowOpacity: 0.09, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } },
    default: { elevation: 3 },
  })!,
  lg: Platform.select<ViewStyle>({
    ios: { shadowColor: palette.navy900, shadowOpacity: 0.16, shadowRadius: 28, shadowOffset: { width: 0, height: 12 } },
    default: { elevation: 8 },
  })!,
} as const;

/** Motion. Short enough to feel instant, long enough to be readable. */
export const motion = { fast: 120, base: 200, slow: 320 } as const;

export const layout = {
  /** Reading measure for a one-column screen on a tablet or a wide window. */
  maxWidth: 720,
  /** Media and map surfaces earn a little more room. */
  wideMaxWidth: 860,
  /** The smallest comfortable target, per the platform accessibility guidance. */
  touch: 44,
  breakpoint: { sm: 380, md: 600, lg: 900 },
} as const;

/** Deterministic avatar tints, so a member keeps the same colour on every screen. */
export const avatarTints = [
  { background: palette.teal700, text: palette.white },
  { background: palette.navy800, text: palette.white },
  { background: palette.coral500, text: palette.white },
  { background: palette.violet500, text: palette.white },
  { background: palette.amber500, text: palette.navy900 },
  { background: palette.green600, text: palette.white },
] as const;

export function tintForName(name: string): (typeof avatarTints)[number] {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) hash = (hash * 31 + name.charCodeAt(index)) % 9973;
  return avatarTints[hash % avatarTints.length]!;
}
