const root = document.documentElement

export const THEMES = [
  ['dark', 'moon', 'Dark'],
  ['light', 'sun', 'Light'],
  ['jarvis', 'hud', 'JARVIS']
]

export const HUD_COLORS = [
  ['#00e5ff', 'Cyan'],
  ['#3d8bff', 'Blue'],
  ['#00ff9c', 'Green'],
  ['#ffb000', 'Amber'],
  ['#ff3b5c', 'Red'],
  ['#b46bff', 'Violet'],
  ['#f0f4ff', 'White']
]

export const DEFAULT_HUD = HUD_COLORS[0][0]

export const currentTheme = () => root.dataset.theme
export const currentHud = () => localStorage.getItem('hud') || DEFAULT_HUD

export function setTheme(name) {
  root.dataset.theme = name
  localStorage.setItem('theme', name)
}

export function setHud(color) {
  root.style.setProperty('--hud', color)
  localStorage.setItem('hud', color)
}

export function nextTheme() {
  const index = THEMES.findIndex(([id]) => id === currentTheme())
  return THEMES[(index + 1) % THEMES.length]
}
