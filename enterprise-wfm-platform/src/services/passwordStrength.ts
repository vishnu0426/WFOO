/**
 * How strong a password someone is typing is, in words, as they type: the same rules the server enforces when the password is saved (backend/gateway/src/passwordPolicy.ts; a test
 * keeps the two in step), plus a score for the strength bar. Pure, so it is tested without a screen. Nothing is sent anywhere.
 */
export const MIN_PASSWORD_LENGTH = 8;
const EASY = ['password', 'passw0rd', 'admin@123', 'admin123', 'welcome', 'qwerty', 'letmein', 'changeme', 'iloveyou', '12345678', '123456789', '1234567890', 'abcdefgh'];

/** The first problem with a proposed password, in plain words, or null when it is acceptable. Same words and order as the server. */
export function firstProblem(next: string, o: { current?: string; username?: string } = {}): string | null {
  if (next.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (next.length > 100) return 'Use at most 100 characters.';
  if (o.current !== undefined && next === o.current) return 'Choose a password different from your current one.';
  const lower = next.toLowerCase();
  if (o.username && o.username.length >= 3 && lower.includes(o.username.toLowerCase())) return 'The password cannot contain your username.';
  if (EASY.some((w) => lower.includes(w))) return 'That password is too easy to guess. Avoid common words and number runs.';
  if (new Set(next).size < 5) return 'Use a wider mix of characters.';
  if (!/[a-zA-Z]/.test(next) || !/[^a-zA-Z]/.test(next)) return 'Mix letters with numbers or symbols.';
  return null;
}

export interface Strength { score: 0 | 1 | 2 | 3 | 4; label: string; problem: string | null; acceptable: boolean }

/** 0 nothing typed, 1 not acceptable yet, 2 acceptable but short, 3 good, 4 strong. A password the server would refuse is never better than 1. */
export function passwordStrength(pw: string, o: { current?: string; username?: string } = {}): Strength {
  if (pw.length === 0) return { score: 0, label: '', problem: null, acceptable: false };
  const problem = firstProblem(pw, o);
  if (problem) return { score: 1, label: 'Not yet', problem, acceptable: false };
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((r) => r.test(pw)).length;
  const variety = new Set(pw).size;
  let points = 0;
  if (pw.length >= 12) points++;
  if (pw.length >= 16) points++;
  if (classes >= 3) points++;
  if (variety >= 9) points++;
  const score = (points >= 3 ? 4 : points >= 2 ? 3 : 2) as 2 | 3 | 4;
  return { score, label: score === 4 ? 'Strong' : score === 3 ? 'Good' : 'Acceptable', problem: null, acceptable: true };
}
