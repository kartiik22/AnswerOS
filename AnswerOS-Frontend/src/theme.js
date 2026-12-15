const STORAGE_KEY = "answeros_theme";
export const THEME_LIGHT = "light";
export const THEME_DARK = "dark";

/** Default is light. Only "dark" from storage switches away from it. */
export function getSavedTheme() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === THEME_DARK ? THEME_DARK : THEME_LIGHT;
  } catch {
    return THEME_LIGHT;
  }
}

export function applyTheme(theme) {
  const next = theme === THEME_DARK ? THEME_DARK : THEME_LIGHT;
  document.documentElement.setAttribute("data-theme", next);
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // ignore
  }
  return next;
}

export function toggleTheme(current) {
  return applyTheme(current === THEME_DARK ? THEME_LIGHT : THEME_DARK);
}

// Apply before React paints so the first frame is already light (or the saved choice)
applyTheme(getSavedTheme());
