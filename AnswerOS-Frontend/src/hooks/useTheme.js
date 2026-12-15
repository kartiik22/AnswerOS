import { useEffect, useState } from "react";
import { applyTheme, getSavedTheme, toggleTheme, THEME_DARK, THEME_LIGHT } from "../theme";

export default function useTheme() {
  const [theme, setTheme] = useState(() => getSavedTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const toggle = () => setTheme((t) => toggleTheme(t));
  const isDark = theme === THEME_DARK;
  const isLight = theme === THEME_LIGHT;

  return { theme, isDark, isLight, toggle, setTheme: (t) => setTheme(applyTheme(t)) };
}
