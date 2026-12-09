/** The Quick answers conversation: what is kept, what a follow-up follows, and how the panel is drawn.  backend/gateway/node_modules/.bin/tsx --test src/components/overview/AssistantPanel.test.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { historyKey, loadTurns, MAX_TURNS, previousOf, saveTurns, type Turn } from './assistantChat.ts';

const memory = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
const answered = (id: number, intent = 'WHO_OFF', question = `q${id}`): Turn => ({ id, question, a: { intent, when: { from: '2026-12-05', to: '2026-12-05', label: 'tomorrow' }, understood: 'u', answer: 'a', links: [] } });

describe('what is kept', () => {
  it('keeps finished exchanges, oldest first, and not a question still waiting', () => {
    const s = memory(), key = historyKey('u1', 'g1');
    saveTurns(s, key, [answered(1), { id: 2, question: 'broke', error: 'No' }, { id: 3, question: 'waiting' }]);
    assert.deepEqual(loadTurns(s, key).map((t) => t.id), [1, 2]);
  });
  it('is separate for each person and group', () => {
    assert.notEqual(historyKey('u1', 'g1'), historyKey('u2', 'g1'));
    assert.notEqual(historyKey('u1', 'g1'), historyKey('u1', 'g2'));
  });
  it('keeps only the latest ones', () => {
    const s = memory(), key = historyKey('u', 'g');
    saveTurns(s, key, Array.from({ length: MAX_TURNS + 5 }, (_, i) => answered(i)));
    const got = loadTurns(s, key);
    assert.equal(got.length, MAX_TURNS);
    assert.equal(got[0].id, 5);
  });
  it('removes the entry when the conversation is cleared', () => {
    const s = memory(), key = historyKey('u', 'g');
    saveTurns(s, key, [answered(1)]);
    saveTurns(s, key, []);
    assert.equal(s.m.size, 0);
  });
  it('treats anything unreadable as no conversation, and survives a blocked store', () => {
    const s = memory();
    s.m.set('k', 'not json'); assert.deepEqual(loadTurns(s, 'k'), []);
    s.m.set('k', '{"a":1}'); assert.deepEqual(loadTurns(s, 'k'), []);
    s.m.set('k', JSON.stringify([{ id: 1, question: 'x', a: { answer: 'y' } }, null])); assert.deepEqual(loadTurns(s, 'k'), [], 'an answer without its links is dropped');
    assert.deepEqual(loadTurns(undefined, 'k'), []);
    assert.doesNotThrow(() => saveTurns({ getItem: () => null, setItem: () => { throw new Error('full'); }, removeItem: () => {} }, 'k', [answered(1)]));
  });
});

describe('what a follow-up follows', () => {
  it('is the latest answer that was understood', () => {
    assert.equal(previousOf([]), null);
    assert.equal(previousOf([answered(1, 'NEED'), answered(2, 'HELP'), { id: 3, question: 'x', error: 'e' }])!.intent, 'NEED');
    assert.equal(previousOf([answered(1, 'NEED'), answered(2, 'WHO_OFF')])!.when!.label, 'tomorrow');
  });
});

describe('the panel', () => {
  const draw = async (turns: Turn[], open = true) => {
    const s = memory();
    (globalThis as any).localStorage = memory();
    (globalThis as any).window = { sessionStorage: s };
    saveTurns(s, historyKey('anon', 'g1'), turns);
    const React = (await import('react')).default;
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { AssistantPanel } = await import('./AssistantPanel.tsx');
    return renderToStaticMarkup(React.createElement(AssistantPanel, { open, onClose: () => {}, groupId: 'g1', onNavigate: () => {} }));
  };
  it('draws questions on the right and answers on the left, oldest first, with the box at the bottom', async () => {
    const html = await draw([answered(1, 'WHO_OFF', 'First question'), answered(2, 'NEED', 'Second question')]);
    assert.ok(html.indexOf('First question') < html.indexOf('Second question'));
    assert.match(html, /justify-end[\s\S]*First question/);
    assert.match(html, /justify-start/);
    assert.ok(html.indexOf('assistant-log') < html.indexOf('<form'), 'the box comes after the conversation');
    assert.match(html, />Clear</);
  });
  it('keeps the example questions available once a conversation has started', async () => {
    assert.match(await draw([answered(1)]), /Which days are we short in the next 14 days\?/);
  });
  it('has no Clear button when there is nothing to clear, and says what can be asked', async () => {
    const html = await draw([]);
    assert.ok(!/>Clear</.test(html));
    assert.match(html, /follow up with/);
  });
  it('draws nothing while closed', async () => { assert.equal(await draw([answered(1)], false), ''); });
});
