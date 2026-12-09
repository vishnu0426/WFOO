/** Where a shift bar's times are written.  backend/gateway/node_modules/.bin/tsx --test src/components/scheduling/barLabel.test.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { barLabelAt, LABEL_WIDTH } from './barLabel.ts';

const at = (acts: [number, number][], px = 12.5) => barLabelAt(24, 34, acts.map(([startSlot, slots]) => ({ startSlot, slots })), px);

describe('shift bar label', () => {
  it('starts at the left when nothing is in the way', () => assert.equal(at([]), 0));
  it('stays at the left when the first stretch of work is wide enough', () => assert.equal(at([[32, 2]]), 0));
  it('moves past a break near the start, to the next stretch that holds it', () => assert.equal(at([[26, 1], [40, 2]]), (27 - 24) * 12.5));
  it('is left off when no stretch is wide enough', () => assert.equal(at([[26, 1], [29, 1], [32, 1]], 2), null));
  it('ignores activities outside the shift and overlapping ones', () => {
    assert.equal(at([[0, 4]]), 0);
    assert.equal(at([[24, 8], [26, 2]]), 8 * 12.5);
  });
  it('needs the whole width', () => assert.equal(barLabelAt(0, 4, [], (LABEL_WIDTH - 1) / 4), null));
});
