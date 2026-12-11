import {
  ACCENT_KEYS,
  ACCENT_PRESETS,
  PALETTE_KEYS,
  PALETTE_PRESETS,
  getThemeColors,
  isAccentColor,
  isColorPalette,
} from './colors';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe('theme colors', () => {
  test('offers 8 palettes and 10 accents', () => {
    expect(PALETTE_KEYS).toEqual(['warm_light', 'midnight', 'sage', 'ocean', 'plum', 'mocha', 'frost', 'oled']);
    expect(ACCENT_KEYS).toHaveLength(10);
  });

  test('the original palettes keep their exact colors', () => {
    expect(getThemeColors(false, 'warm_light', 'coral').background).toBe('#FAF8F5');
    expect(getThemeColors(true, 'warm_light', 'coral').surfaceContainerHigh).toBe('#2E2D2B');
    expect(getThemeColors(true, 'midnight', 'blue').tabBarInactive).toBe('#64748B');
    expect(getThemeColors(false, 'midnight', 'blue').onPrimaryContainer).toBe('#1D4ED8');
    expect(getThemeColors(true, 'sage', 'green').surfaceContainerHighest).toBe('#2B3B32');
    expect(getThemeColors(false, 'sage', 'amber').inputBorder).toBe('#CBD7CF');
  });

  test('every palette fills every color in both modes', () => {
    const keys = Object.keys(getThemeColors(true, 'warm_light', 'coral'));
    for (const p of PALETTE_KEYS) {
      for (const dark of [true, false]) {
        const c = getThemeColors(dark, p, 'coral');
        expect(Object.keys(c)).toEqual(keys);
        for (const k of keys) expect((c as any)[k]).toBeTruthy();
      }
    }
  });

  test('text stays readable on every palette', () => {
    for (const p of PALETTE_KEYS) {
      for (const dark of [true, false]) {
        const c = getThemeColors(dark, p, 'coral');
        expect(contrast(c.textPrimary, c.background)).toBeGreaterThanOrEqual(7);
        expect(contrast(c.textSecondary, c.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.textMuted, c.background)).toBeGreaterThanOrEqual(3);
      }
    }
  });

  test('new accents keep their button text readable', () => {
    for (const a of ['teal', 'sky', 'indigo', 'pink', 'orange'] as const) {
      expect(contrast(ACCENT_PRESETS[a].onAccent, ACCENT_PRESETS[a].hex)).toBeGreaterThanOrEqual(3.4);
    }
  });

  test('OLED Black is true black in dark mode', () => {
    expect(getThemeColors(true, 'oled', 'coral').background).toBe('#000000');
  });

  test('unknown names fall back instead of crashing', () => {
    expect(isColorPalette('ocean')).toBe(true);
    expect(isColorPalette('lime')).toBe(false);
    expect(isAccentColor('teal')).toBe(true);
    expect(isAccentColor('toString')).toBe(false);
    expect(getThemeColors(false, 'nope' as any, 'nope' as any)).toEqual(getThemeColors(false, 'warm_light', 'coral'));
    expect(PALETTE_PRESETS.oled.name).toBe('OLED Black');
  });
});
