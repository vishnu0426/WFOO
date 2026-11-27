import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkNewPassword } from '../src/passwordPolicy.ts';
import { firstProblem, passwordStrength } from '../../../src/services/passwordStrength.ts';

const samples = ['', 'short', 'abcdefgh', 'Password123', 'letmein99!', 'aaaaaaaa1', 'correct horse battery 9', 'x9!', 'N0t-so-Obvious#2026', 'admin123456', 'thisisalllowercaseletters', '12345678901', 'Tr0ub4dor&3', 'a1a1a1a1', 'jane.smith2026!'];

test('the strength meter refuses exactly what the server refuses, with the same words', () => {
  for (const s of samples) for (const o of [{}, { username: 'jane.smith' }, { current: 'N0t-so-Obvious#2026' }]) assert.equal(firstProblem(s, o), checkNewPassword(s, o), JSON.stringify([s, o]));
});

test('a refused password is never better than "not yet"; an accepted one scores by length and variety', () => {
  assert.equal(passwordStrength('').score, 0);
  assert.deepEqual([passwordStrength('short').score, passwordStrength('short').acceptable], [1, false]);
  assert.equal(passwordStrength('Password123').score, 1);
  const ok = passwordStrength('seven7!x');
  assert.deepEqual([ok.acceptable, ok.score], [true, 2]);
  assert.equal(passwordStrength('N0t-so-Obvious#2026').score, 4);
  assert.ok(passwordStrength('Tr0ub4dor&3x').score >= 3);
  assert.match(passwordStrength('abcdefgh').problem ?? '', /too easy/);
});
