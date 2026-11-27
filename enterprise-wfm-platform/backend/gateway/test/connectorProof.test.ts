import test from 'node:test';
import assert from 'node:assert/strict';
import { connectorProof, type RunStats } from '../src/modules/integrations/proof.ts';

const NOW = Date.parse('2026-11-26T12:00:00Z');
const base: RunStats = { rowsOk30d: 0, rowsIn30d: 0, rowsRejected30d: 0, okRuns30d: 0, failedRuns30d: 0, lastRunStatus: null, lastGoodAt: null, lastError: null };

test('nothing has come through: not proven, and it says so plainly', () => {
  const p = connectorProof(base, NOW);
  assert.equal(p.state, 'NOT_PROVEN'); assert.match(p.evidence, /untested against your system/);
});
test('clean data in the last 30 days and a good latest run: proven, with the numbers', () => {
  const p = connectorProof({ ...base, rowsOk30d: 12_340, rowsIn30d: 12_400, rowsRejected30d: 60, okRuns30d: 41, lastRunStatus: 'OK', lastGoodAt: '2026-11-25T10:00:00Z' }, NOW);
  assert.equal(p.state, 'PROVEN'); assert.match(p.evidence, /12,340 rows came through in 41 runs/); assert.match(p.evidence, /2026-11-25/);
});
test('too many rows turned away is not proof', () => {
  const p = connectorProof({ ...base, rowsOk30d: 800, rowsIn30d: 1000, rowsRejected30d: 200, okRuns30d: 5, lastRunStatus: 'PARTIAL', lastGoodAt: '2026-11-26T08:00:00Z' }, NOW);
  assert.equal(p.state, 'REJECTING'); assert.match(p.evidence, /20%/);
});
test('exactly at the limit still counts; a hair over does not', () => {
  const at = connectorProof({ ...base, rowsOk30d: 950, rowsIn30d: 1000, rowsRejected30d: 50, okRuns30d: 3, lastRunStatus: 'OK', lastGoodAt: '2026-11-26T00:00:00Z' }, NOW);
  const over = connectorProof({ ...base, rowsOk30d: 949, rowsIn30d: 1000, rowsRejected30d: 51, okRuns30d: 3, lastRunStatus: 'OK', lastGoodAt: '2026-11-26T00:00:00Z' }, NOW);
  assert.equal(at.state, 'PROVEN'); assert.equal(over.state, 'REJECTING');
});
test('a failing latest run is failing whatever came before', () => {
  const p = connectorProof({ ...base, rowsOk30d: 5000, rowsIn30d: 5000, okRuns30d: 20, failedRuns30d: 2, lastRunStatus: 'FAILED', lastError: 'login failed', lastGoodAt: '2026-11-20T00:00:00Z' }, NOW);
  assert.equal(p.state, 'FAILING'); assert.match(p.evidence, /login failed/); assert.match(p.evidence, /2 failed runs/);
});
test('worked before, silent for more than a week: stale', () => {
  const p = connectorProof({ ...base, rowsOk30d: 900, rowsIn30d: 900, okRuns30d: 4, lastRunStatus: 'OK', lastGoodAt: '2026-11-10T00:00:00Z' }, NOW);
  assert.equal(p.state, 'STALE');
  const old = connectorProof({ ...base, lastRunStatus: 'OK', lastGoodAt: '2026-10-01T00:00:00Z' }, NOW);
  assert.equal(old.state, 'STALE');
});
test('runs that brought in no rows at all are not proof', () => {
  assert.equal(connectorProof({ ...base, okRuns30d: 6, rowsOk30d: 0, rowsIn30d: 0, lastRunStatus: 'OK' }, NOW).state, 'NOT_PROVEN');
});
