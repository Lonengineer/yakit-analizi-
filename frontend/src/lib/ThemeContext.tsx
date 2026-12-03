import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type AppTheme = 'light' | 'dark';

export interface ChartThemePalette {
  grid: string;
  axis: string;
  legendText: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipText: string;
  cngSeries: string;
  cngSecondary: string;
  dieselSeries: string;
  dieselSecondary: string;
  criticalRef: string;
  baselineRef: string;
}

export const LIGHT_CHART_PALETTE: ChartThemePalette = {
  grid: '#cbd5e1',
  axis: '#334155',
  legendText: '#334155',
  tooltipBg: '#ffffff',
  tooltipBorder: '#64748b',
  tooltipText: '#0f172a',
  cngSeries: '#0369a1',
  cngSecondary: '#0f766e',
  dieselSeries: '#b45309',
  dieselSecondary: '#0f766e',
  criticalRef: '#be123c',
  baselineRef: '#475569',
};

export const DARK_CHART_PALETTE: ChartThemePalette = {
  grid: '#263449',
  axis: '#cbd5e1',
  legendText: '#cbd5e1',
  tooltipBg: '#111927',
  tooltipBorder: '#64748b',
  tooltipText: '#f1f5f9',
  cngSeries: '#38bdf8',
  cngSecondary: '#2dd4bf',
  dieselSeries: '#fbbf24',
  dieselSecondary: '#2dd4bf',
  criticalRef: '#fb7185',
  baselineRef: '#94a3b8',
};

const STORAGE_KEY = 'fuel_ui_theme';

interface ThemeContextValue {
  theme: AppTheme;
  isLight: boolean;
  setTheme: (next: AppTheme) => void;
  toggleTheme: () => void;
  chartPalette: ChartThemePalette;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'light',
  isLight: true,
  setTheme: () => {},
  toggleTheme: () => {},
  chartPalette: LIGHT_CHART_PALETTE,
});

function readInitialTheme(fallback: AppTheme): AppTheme {
  if (typeof window === 'undefined') return fallback;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage access issues
  }
  return fallback;
}

function applyDocumentTheme(theme: AppTheme): void {
  if (typeof document === 'undefined') return;
  const disableTransitions = document.createElement('style');
  disableTransitions.appendChild(
    document.createTextNode('*, *::before, *::after { transition: none !important; }')
  );
  document.head.appendChild(disableTransitions);

  document.documentElement.setAttribute('data-theme', theme);
  if (theme === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }

  void document.documentElement.offsetHeight;
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      disableTransitions.remove();
    });
  } else {
    disableTransitions.remove();
  }
}

export function ThemeProvider({
  children,
  initialTheme,
}: {
  children: React.ReactNode;
  initialTheme?: AppTheme;
}): React.ReactElement {
  const [theme, setThemeState] = useState<AppTheme>(() =>
    initialTheme ? initialTheme : readInitialTheme('light')
  );

  useEffect(() => {
    applyDocumentTheme(theme);
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // ignore storage quota/sandbox issues
    }
  }, [theme]);

  const setTheme = useCallback((next: AppTheme) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const key = e.key.toLowerCase();
      if ((e.altKey && key === 't') || ((e.ctrlKey || e.metaKey) && e.shiftKey && key === 'l')) {
        e.preventDefault();
        toggleTheme();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleTheme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      isLight: theme === 'light',
      setTheme,
      toggleTheme,
      chartPalette: theme === 'light' ? LIGHT_CHART_PALETTE : DARK_CHART_PALETTE,
    }),
    [theme, setTheme, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
