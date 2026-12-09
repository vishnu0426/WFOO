/** A small CSV reader: quoted cells, doubled quotes, commas inside quotes. Empty lines are skipped. */
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i <= s.length; i++) {
    const c = s[i];
    if (quoted && c !== undefined) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell.trim()); cell = ''; }
    else if (c === '\n' || c === undefined) { row.push(cell.trim()); cell = ''; if (row.some((x) => x !== '')) out.push(row); row = []; }
    else if (c !== '\r') cell += c;
  }
  return out;
}
