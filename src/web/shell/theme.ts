export type Theme = 'auto' | 'light' | 'dark'
const dark = matchMedia('(prefers-color-scheme: dark)')

export const getTheme = (): Theme => (localStorage.getItem('theme') as Theme | null) ?? 'auto'
export function applyTheme(theme: Theme = getTheme()) {
  localStorage.setItem('theme', theme)
  document.documentElement.dataset.theme = theme === 'dark' || (theme === 'auto' && dark.matches) ? 'dark' : 'light'
}
dark.addEventListener('change', () => applyTheme())
