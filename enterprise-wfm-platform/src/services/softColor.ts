import { darkOf } from './theme';

/** A colour written in a style (not a class), so the generated dark-mode CSS cannot reach it: the browser picks the light or the dark one from the page's colour scheme, with no re-render. */
export const soft = (hex: string, role: 'surface' | 'text' | 'line' = 'surface') => `light-dark(${hex}, ${darkOf(hex, role)})`;
