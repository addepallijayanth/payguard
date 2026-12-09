import { useContext } from 'react';
import { ThemeContext, type ThemeContextValue } from './ThemeProvider';

const fallback: ThemeContextValue = { theme: 'system', resolvedTheme: 'light', setTheme: () => undefined };

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext) ?? fallback;
}
