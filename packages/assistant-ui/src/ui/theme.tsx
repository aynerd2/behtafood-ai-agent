// Colours and fonts. The defaults are the Behtafood Customer app's own (brand
// green, its neutrals, and the font family names it registers at start-up);
// the host app passes its theme in so the two can never drift.

import React, { createContext, useContext, useMemo, type ReactNode } from 'react';

export interface AssistantColors {
  primary: string;
  accent: string;
  white: string;
  offWhite: string;
  greyLight: string;
  greyMedium: string;
  greyDark: string;
  black: string;
  error: string;
  success: string;
}

export interface AssistantFonts {
  regular: string;
  medium: string;
  semibold: string;
  bold: string;
  /** Screen titles. Defaults to bold. */
  heading?: string;
  /**
   * The font for one text, given its normal font. The Customer app keeps its own
   * brand fonts and uses Noto Sans only for texts with letters they lack
   * (Hausa, Yoruba and Igbo letters and tone marks).
   */
  pick?: (text: string, family: string) => string;
}

export interface AssistantTheme {
  colors: AssistantColors;
  fonts: AssistantFonts;
  /** The most the phone's text-size setting may enlarge text. No limit when absent. */
  maxFontScale?: number;
}

export const DEFAULT_THEME: AssistantTheme = {
  colors: {
    primary: '#004225',
    accent: '#ECFDF5',
    white: '#FFFFFF',
    offWhite: '#F9FAFB',
    greyLight: '#F3F4F6',
    greyMedium: '#9CA3AF',
    greyDark: '#4B5563',
    black: '#111827',
    error: '#EF4444',
    success: '#10B981',
  },
  fonts: {
    regular: 'Montserrat-Regular',
    medium: 'Montserrat-Medium',
    semibold: 'Montserrat-SemiBold',
    bold: 'Montserrat-Bold',
  },
};

export interface AssistantThemeInput {
  colors?: Partial<AssistantColors>;
  fonts?: Partial<AssistantFonts>;
  maxFontScale?: number;
}

const ThemeContext = createContext<AssistantTheme>(DEFAULT_THEME);

export function AssistantThemeProvider({ theme, children }: { theme?: AssistantThemeInput; children: ReactNode }) {
  const value = useMemo<AssistantTheme>(
    () => ({ colors: { ...DEFAULT_THEME.colors, ...theme?.colors }, fonts: { ...DEFAULT_THEME.fonts, ...theme?.fonts }, maxFontScale: theme?.maxFontScale }),
    [theme],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useAssistantTheme(): AssistantTheme {
  return useContext(ThemeContext);
}
