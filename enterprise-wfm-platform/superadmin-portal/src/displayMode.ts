/** Light or dark for the Super Admin portal, remembered on this computer. With light (the default) nothing on the page changes. */
const KEY = 'sa_mode';
export const isDark = () => localStorage.getItem(KEY) === 'dark';
export function setDark(dark: boolean) {
  localStorage.setItem(KEY, dark ? 'dark' : 'light');
  applyMode();
}
export function applyMode() {
  if (isDark()) document.documentElement.setAttribute('data-mode', 'dark');
  else document.documentElement.removeAttribute('data-mode');
}
