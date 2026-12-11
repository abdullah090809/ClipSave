import { ColorPalette, AccentColor } from '../types';

export interface ThemeColors {
  background: string;
  surface: string;
  surfaceElevated: string;
  surfaceBorder: string;
  // Material 3 Surface Hierarchy
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  // Outline tokens
  outline: string;
  outlineVariant: string;
  // Primary container tokens
  primaryContainer: string;
  onPrimaryContainer: string;
  // Text tokens
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  // Accent & Action
  primary: string;
  onPrimary: string;
  primaryBorder: string;
  primaryHover: string;
  primaryLight: string;
  accent: string;
  accentContainer: string;
  accentBorder: string;
  // Extra hues for variety (feature tiles, highlights)
  violet: string;
  violetContainer: string;
  pink: string;
  pinkContainer: string;
  // Status tokens
  success: string;
  successLight: string;
  warning: string;
  warningLight: string;
  danger: string;
  onDanger: string;
  dangerLight: string;
  dangerBorder: string;
  // Form & TabBar
  inputBackground: string;
  inputBorder: string;
  tabBarBackground: string;
  tabBarBorder: string;
  tabBarActive: string;
  tabBarInactive: string;
  // Ripple & Feedback tokens
  ripple: string;
  ripplePrimary: string;
}

interface AccentPreset {
  name: string;
  hex: string;
  hover: string;
  light: string;
  container: string;
  border: string;
  /** Text/icon color on top of the accent (white, or dark for bright accents). */
  onAccent: string;
}

function accent(name: string, hex: string, hover: string, rgb: string, onAccent = '#FFFFFF'): AccentPreset {
  return {
    name,
    hex,
    hover,
    light: `rgba(${rgb}, 0.12)`,
    container: `rgba(${rgb}, 0.16)`,
    border: `rgba(${rgb}, 0.35)`,
    onAccent,
  };
}

/** Shown in Settings in this order. */
export const ACCENT_PRESETS: Record<AccentColor, AccentPreset> = {
  coral: accent('Coral', '#FE2C55', '#E02047', '254, 44, 85'),
  blue: accent('Blue', '#2563EB', '#1D4ED8', '37, 99, 235'),
  violet: accent('Violet', '#8B5CF6', '#7C3AED', '139, 92, 246'),
  green: accent('Green', '#10B981', '#059669', '16, 185, 129'),
  amber: accent('Amber', '#F59E0B', '#D97706', '245, 158, 11'),
  teal: accent('Teal', '#0D9488', '#0F766E', '13, 148, 136'),
  sky: accent('Sky', '#0284C7', '#0369A1', '2, 132, 199'),
  indigo: accent('Indigo', '#6366F1', '#4F46E5', '99, 102, 241'),
  pink: accent('Pink', '#EC4899', '#DB2777', '236, 72, 153'),
  orange: accent('Orange', '#EA580C', '#C2410C', '234, 88, 12'),
};

/**
 * The neutral colors of one palette in one mode. Everything else (accent, status colors,
 * ripples) is filled in by getThemeColors so every palette behaves the same way.
 */
interface PaletteBase {
  background: string;
  surface: string;
  surfaceElevated: string;
  surfaceBorder: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  outline: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  inputBorder: string;
  tabBarBackground: string;
  tabBarBorder: string;
  tabBarInactive: string;
}

interface PalettePreset {
  name: string;
  description: string;
  light: PaletteBase;
  dark: PaletteBase;
}

/** Shown in Settings in this order. */
export const PALETTE_PRESETS: Record<ColorPalette, PalettePreset> = {
  warm_light: {
    name: 'Warm',
    description: 'Warm off-white background with charcoal text and soft neutral borders.',
    light: {
      background: '#FAF8F5', surface: '#FFFFFF', surfaceElevated: '#FFFFFF', surfaceBorder: '#E5E0D8',
      surfaceContainerLowest: '#FFFFFF', surfaceContainerLow: '#F5F2EC', surfaceContainerHigh: '#F0ECE4',
      surfaceContainerHighest: '#E5E0D8', outline: '#8C867F',
      textPrimary: '#1C1B1A', textSecondary: '#5C5854', textMuted: '#8C867F',
      inputBorder: '#DDD6CB', tabBarBackground: '#FAF8F5', tabBarBorder: '#E5E0D8', tabBarInactive: '#8C867F',
    },
    dark: {
      background: '#181716', surface: '#222120', surfaceElevated: '#2C2B29', surfaceBorder: '#3A3835',
      surfaceContainerLowest: '#121110', surfaceContainerLow: '#1C1B1A', surfaceContainerHigh: '#2E2D2B',
      surfaceContainerHighest: '#3A3835', outline: '#8C867F',
      textPrimary: '#F5F2EC', textSecondary: '#A8A39C', textMuted: '#7A756E',
      inputBorder: '#3A3835', tabBarBackground: '#181716', tabBarBorder: '#2C2B29', tabBarInactive: '#7A756E',
    },
  },
  midnight: {
    name: 'Midnight',
    description: 'Deep charcoal with crisp near-white text.',
    light: {
      background: '#F0F2F5', surface: '#FFFFFF', surfaceElevated: '#FFFFFF', surfaceBorder: '#D0D5DD',
      surfaceContainerLowest: '#FFFFFF', surfaceContainerLow: '#F4F6F8', surfaceContainerHigh: '#E4E7EB',
      surfaceContainerHighest: '#D0D5DD', outline: '#667085',
      textPrimary: '#0D0F12', textSecondary: '#475467', textMuted: '#667085',
      inputBorder: '#D0D5DD', tabBarBackground: '#FFFFFF', tabBarBorder: '#E4E7EB', tabBarInactive: '#667085',
    },
    dark: {
      background: '#0D0F12', surface: '#14171D', surfaceElevated: '#1C2029', surfaceBorder: '#222732',
      surfaceContainerLowest: '#080A0D', surfaceContainerLow: '#0F1217', surfaceContainerHigh: '#1C2029',
      surfaceContainerHighest: '#252B37', outline: '#5F6775',
      textPrimary: '#F4F6F8', textSecondary: '#8E96A4', textMuted: '#5F6775',
      inputBorder: '#222732', tabBarBackground: '#0D0F12', tabBarBorder: '#1E232E', tabBarInactive: '#64748B',
    },
  },
  sage: {
    name: 'Sage',
    description: 'Calm green-grey with soft natural tones.',
    light: {
      background: '#F3F6F4', surface: '#FFFFFF', surfaceElevated: '#FFFFFF', surfaceBorder: '#DCE4DF',
      surfaceContainerLowest: '#FFFFFF', surfaceContainerLow: '#EBF1ED', surfaceContainerHigh: '#E2ECE5',
      surfaceContainerHighest: '#DCE4DF', outline: '#758A7A',
      textPrimary: '#152018', textSecondary: '#495E4F', textMuted: '#758A7A',
      inputBorder: '#CBD7CF', tabBarBackground: '#F3F6F4', tabBarBorder: '#DCE4DF', tabBarInactive: '#758A7A',
    },
    dark: {
      background: '#0D1310', surface: '#141C18', surfaceElevated: '#1C2621', surfaceBorder: '#25332C',
      surfaceContainerLowest: '#080C0A', surfaceContainerLow: '#0F1612', surfaceContainerHigh: '#1C2621',
      surfaceContainerHighest: '#2B3B32', outline: '#5D7062',
      textPrimary: '#EEF3EF', textSecondary: '#8EA393', textMuted: '#5D7062',
      inputBorder: '#25332C', tabBarBackground: '#0D1310', tabBarBorder: '#1C2621', tabBarInactive: '#5D7062',
    },
  },
  ocean: {
    name: 'Ocean',
    description: 'Deep navy blues, like the sea at night.',
    light: {
      background: '#F1F5FA', surface: '#FFFFFF', surfaceElevated: '#FFFFFF', surfaceBorder: '#D5DEEA',
      surfaceContainerLowest: '#FFFFFF', surfaceContainerLow: '#EAF0F7', surfaceContainerHigh: '#E0E8F2',
      surfaceContainerHighest: '#D5DEEA', outline: '#6B7C93',
      textPrimary: '#0B1A2E', textSecondary: '#3F5470', textMuted: '#6B7C93',
      inputBorder: '#C9D5E4', tabBarBackground: '#F1F5FA', tabBarBorder: '#D5DEEA', tabBarInactive: '#6B7C93',
    },
    dark: {
      background: '#0A1320', surface: '#0F1C2E', surfaceElevated: '#16263B', surfaceBorder: '#1F3049',
      surfaceContainerLowest: '#060D17', surfaceContainerLow: '#0C1726', surfaceContainerHigh: '#16263B',
      surfaceContainerHighest: '#223650', outline: '#5B7090',
      textPrimary: '#EEF4FB', textSecondary: '#8EA2BE', textMuted: '#5B7090',
      inputBorder: '#1F3049', tabBarBackground: '#0A1320', tabBarBorder: '#16263B', tabBarInactive: '#5B7090',
    },
  },
  plum: {
    name: 'Plum',
    description: 'Dusky purples with a soft blush in light mode.',
    light: {
      background: '#FAF5F8', surface: '#FFFFFF', surfaceElevated: '#FFFFFF', surfaceBorder: '#EADCE5',
      surfaceContainerLowest: '#FFFFFF', surfaceContainerLow: '#F5ECF2', surfaceContainerHigh: '#F0E3EC',
      surfaceContainerHighest: '#EADCE5', outline: '#8E7688',
      textPrimary: '#241521', textSecondary: '#5E4858', textMuted: '#8E7688',
      inputBorder: '#E2D0DC', tabBarBackground: '#FAF5F8', tabBarBorder: '#EADCE5', tabBarInactive: '#8E7688',
    },
    dark: {
      background: '#150E16', surface: '#1E1520', surfaceElevated: '#281D2B', surfaceBorder: '#352639',
      surfaceContainerLowest: '#0E090F', surfaceContainerLow: '#19111B', surfaceContainerHigh: '#281D2B',
      surfaceContainerHighest: '#3A2B3F', outline: '#7A6680',
      textPrimary: '#F6EEF7', textSecondary: '#AE9BB3', textMuted: '#7A6680',
      inputBorder: '#352639', tabBarBackground: '#150E16', tabBarBorder: '#281D2B', tabBarInactive: '#7A6680',
    },
  },
  mocha: {
    name: 'Mocha',
    description: 'Coffee browns and latte creams.',
    light: {
      background: '#F6F0E9', surface: '#FFFCF8', surfaceElevated: '#FFFCF8', surfaceBorder: '#E4D7C8',
      surfaceContainerLowest: '#FFFCF8', surfaceContainerLow: '#F0E7DC', surfaceContainerHigh: '#EADFD1',
      surfaceContainerHighest: '#E4D7C8', outline: '#8F7C69',
      textPrimary: '#2A1E14', textSecondary: '#614F3F', textMuted: '#8F7C69',
      inputBorder: '#DCCDBB', tabBarBackground: '#F6F0E9', tabBarBorder: '#E4D7C8', tabBarInactive: '#8F7C69',
    },
    dark: {
      background: '#17110D', surface: '#211913', surfaceElevated: '#2C221A', surfaceBorder: '#3A2D23',
      surfaceContainerLowest: '#100B08', surfaceContainerLow: '#1C1510', surfaceContainerHigh: '#2C221A',
      surfaceContainerHighest: '#403226', outline: '#86715E',
      textPrimary: '#F5EDE4', textSecondary: '#B8A592', textMuted: '#86715E',
      inputBorder: '#3A2D23', tabBarBackground: '#17110D', tabBarBorder: '#2C221A', tabBarInactive: '#86715E',
    },
  },
  frost: {
    name: 'Frost',
    description: 'Cool blue-greys, soft on the eyes.',
    light: {
      background: '#ECEFF4', surface: '#F8FAFC', surfaceElevated: '#F8FAFC', surfaceBorder: '#D3DAE4',
      surfaceContainerLowest: '#F8FAFC', surfaceContainerLow: '#E5E9F0', surfaceContainerHigh: '#DEE3EB',
      surfaceContainerHighest: '#D3DAE4', outline: '#6C788A',
      textPrimary: '#1F2633', textSecondary: '#4C566A', textMuted: '#6C788A',
      inputBorder: '#C9D1DC', tabBarBackground: '#ECEFF4', tabBarBorder: '#D3DAE4', tabBarInactive: '#6C788A',
    },
    dark: {
      background: '#1B2029', surface: '#232A35', surfaceElevated: '#2B3341', surfaceBorder: '#353F4F',
      surfaceContainerLowest: '#151920', surfaceContainerLow: '#1F252F', surfaceContainerHigh: '#2B3341',
      surfaceContainerHighest: '#3B4658', outline: '#727F94',
      textPrimary: '#ECEFF4', textSecondary: '#A9B3C3', textMuted: '#727F94',
      inputBorder: '#353F4F', tabBarBackground: '#1B2029', tabBarBorder: '#2B3341', tabBarInactive: '#727F94',
    },
  },
  oled: {
    name: 'OLED Black',
    description: 'True black in dark mode, which saves battery on OLED screens. Plain white in light mode.',
    light: {
      background: '#FFFFFF', surface: '#FFFFFF', surfaceElevated: '#FFFFFF', surfaceBorder: '#E4E4E7',
      surfaceContainerLowest: '#FFFFFF', surfaceContainerLow: '#F7F7F8', surfaceContainerHigh: '#F0F0F2',
      surfaceContainerHighest: '#E4E4E7', outline: '#71717A',
      textPrimary: '#09090B', textSecondary: '#52525B', textMuted: '#71717A',
      inputBorder: '#D4D4D8', tabBarBackground: '#FFFFFF', tabBarBorder: '#E4E4E7', tabBarInactive: '#71717A',
    },
    dark: {
      background: '#000000', surface: '#0E0E10', surfaceElevated: '#17171A', surfaceBorder: '#232327',
      surfaceContainerLowest: '#000000', surfaceContainerLow: '#08080A', surfaceContainerHigh: '#17171A',
      surfaceContainerHighest: '#26262B', outline: '#6B6B73',
      textPrimary: '#FAFAFA', textSecondary: '#A1A1AA', textMuted: '#6B6B73',
      inputBorder: '#232327', tabBarBackground: '#000000', tabBarBorder: '#17171A', tabBarInactive: '#6B6B73',
    },
  },
};

export const PALETTE_KEYS = Object.keys(PALETTE_PRESETS) as ColorPalette[];
export const ACCENT_KEYS = Object.keys(ACCENT_PRESETS) as AccentColor[];

export function isColorPalette(value: unknown): value is ColorPalette {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PALETTE_PRESETS, value);
}

export function isAccentColor(value: unknown): value is AccentColor {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ACCENT_PRESETS, value);
}

export function getThemeColors(
  isDark: boolean,
  palette: ColorPalette = 'warm_light',
  accentKey: AccentColor = 'coral'
): ThemeColors {
  const acc = isAccentColor(accentKey) ? ACCENT_PRESETS[accentKey] : ACCENT_PRESETS.coral;
  const preset = isColorPalette(palette) ? PALETTE_PRESETS[palette] : PALETTE_PRESETS.warm_light;
  const base = isDark ? preset.dark : preset.light;

  const status = isDark
    ? {
        violet: '#A855F7',
        violetContainer: 'rgba(168, 85, 247, 0.14)',
        pink: '#F43F5E',
        pinkContainer: 'rgba(244, 63, 94, 0.14)',
        success: '#10B981',
        successLight: 'rgba(16, 185, 129, 0.15)',
        warning: '#F59E0B',
        warningLight: 'rgba(245, 158, 11, 0.15)',
        danger: '#EF4444',
        dangerLight: 'rgba(239, 68, 68, 0.15)',
        ripple: 'rgba(248, 250, 252, 0.08)',
      }
    : {
        violet: '#7C3AED',
        violetContainer: 'rgba(124, 58, 237, 0.10)',
        pink: '#E11D48',
        pinkContainer: 'rgba(225, 29, 72, 0.10)',
        success: '#059669',
        successLight: 'rgba(5, 150, 105, 0.10)',
        warning: '#D97706',
        warningLight: 'rgba(217, 119, 6, 0.10)',
        danger: '#DC2626',
        dangerLight: 'rgba(220, 38, 38, 0.10)',
        ripple: 'rgba(15, 23, 42, 0.06)',
      };

  return {
    background: base.background,
    surface: base.surface,
    surfaceElevated: base.surfaceElevated,
    surfaceBorder: base.surfaceBorder,
    surfaceContainerLowest: base.surfaceContainerLowest,
    surfaceContainerLow: base.surfaceContainerLow,
    surfaceContainer: base.surface,
    surfaceContainerHigh: base.surfaceContainerHigh,
    surfaceContainerHighest: base.surfaceContainerHighest,
    outline: base.outline,
    outlineVariant: base.surfaceBorder,
    primaryContainer: acc.container,
    // Bright accents keep their own dark text color on top of the tint in dark mode.
    onPrimaryContainer: isDark ? (acc.onAccent === '#FFFFFF' ? '#FFFFFF' : acc.hex) : acc.hover,
    textPrimary: base.textPrimary,
    textSecondary: base.textSecondary,
    textMuted: base.textMuted,
    primary: acc.hex,
    onPrimary: acc.onAccent,
    primaryBorder: acc.border,
    primaryHover: acc.hover,
    primaryLight: acc.light,
    accent: acc.hex,
    accentContainer: acc.container,
    accentBorder: acc.border,
    violet: status.violet,
    violetContainer: status.violetContainer,
    pink: status.pink,
    pinkContainer: status.pinkContainer,
    success: status.success,
    successLight: status.successLight,
    warning: status.warning,
    warningLight: status.warningLight,
    danger: status.danger,
    onDanger: '#FFFFFF',
    dangerLight: status.dangerLight,
    dangerBorder: isDark ? 'rgba(239, 68, 68, 0.35)' : 'rgba(220, 38, 38, 0.35)',
    inputBackground: base.surface,
    inputBorder: base.inputBorder,
    tabBarBackground: base.tabBarBackground,
    tabBarBorder: base.tabBarBorder,
    tabBarActive: acc.hex,
    tabBarInactive: base.tabBarInactive,
    ripple: status.ripple,
    ripplePrimary: 'rgba(255, 255, 255, 0.25)',
  };
}

// Backward-compatible default themes
export const darkColors: ThemeColors = getThemeColors(true, 'midnight', 'coral');
export const lightColors: ThemeColors = getThemeColors(false, 'warm_light', 'coral');
