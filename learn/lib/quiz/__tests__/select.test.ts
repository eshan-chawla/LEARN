import { describe, expect, it } from 'vitest';
import { selectNextItem, RECENT_WINDOW, type RecentAttempt } from '@/lib/quiz/select';
import { applyTurn, createInitialState } from '@/lib/tutor/learner-state';
import { miniGraph } from '@/lib/tutor/__tests__/fixtures';
import { item } from '@/lib/quiz/__tests__/helpers';

const graph = miniGraph();
const fresh = createInitialState(graph);
const SESSION = 's1';
const first = () => 0;

function masterConcept(state = fresh, conceptId: string, times = 3) {
  let next = state;
  for (let i = 0; i < times; i += 1) next = applyTurn(next, graph, [{ conceptId, correct: true, confidence: 1 }]);
  return next;
}

describe('selectNextItem', () => {
  it('returns null when the bank is empty', () => {
    expect(selectNextItem({ graph, state: fresh, items: [], recentAttempts: [], sessionId: SESSION })).toBeNull();
  });

  it('for a new student prefers ready-to-learn foundations (ties on information gain)', () => {
    const items = [item('b1', 'backprop'), item('v1', 'vanishing_gradients'), item('d1', 'derivatives')];
    const picked = selectNextItem({ graph, state: fresh, items, recentAttempts: [], sessionId: SESSION, random: first });
    expect(picked?.conceptId).toBe('derivatives');
  });

  it('prefers the concept with the highest expected information gain', () => {
    // Mastered derivatives → low gain; chain_rule (now ready, p = 0.3) has more to learn about.
    const state = masterConcept(fresh, 'derivatives');
    const items = [item('d1', 'derivatives'), item('c1', 'chain_rule')];
    expect(selectNextItem({ graph, state, items, recentAttempts: [], sessionId: SESSION, random: first })?.conceptId).toBe(
      'chain_rule'
    );
  });

  it('never repeats an item within the session and spreads questions over concepts', () => {
    const items = [item('d1', 'derivatives'), item('d2', 'derivatives'), item('m1', 'matrix_multiplication')];
    const recentAttempts: RecentAttempt[] = [{ itemId: 'd1', conceptId: 'derivatives', sessionId: SESSION }];
    const picked = selectNextItem({ graph, state: fresh, items, recentAttempts, sessionId: SESSION, random: first });
    expect(picked?.id).toBe('m1'); // derivatives was already asked this session
    const after = [{ itemId: 'm1', conceptId: 'matrix_multiplication', sessionId: SESSION }, ...recentAttempts];
    expect(selectNextItem({ graph, state: fresh, items, recentAttempts: after, sessionId: SESSION, random: first })?.id).toBe('d2');
    const all = [{ itemId: 'd2', conceptId: 'derivatives', sessionId: SESSION }, ...after];
    expect(selectNextItem({ graph, state: fresh, items, recentAttempts: all, sessionId: SESSION })).toBeNull();
  });

  it('holds back recently answered items while others remain, then falls back to them', () => {
    const items = [item('d1', 'derivatives'), item('d2', 'derivatives')];
    const old: RecentAttempt[] = [{ itemId: 'd1', conceptId: 'derivatives', sessionId: 'earlier' }];
    expect(selectNextItem({ graph, state: fresh, items, recentAttempts: old, sessionId: SESSION, random: first })?.id).toBe('d2');
    const both: RecentAttempt[] = [{ itemId: 'd2', conceptId: 'derivatives', sessionId: 'earlier' }, ...old];
    // Both recent: falls back, picking the least recently answered (d1).
    expect(selectNextItem({ graph, state: fresh, items, recentAttempts: both, sessionId: SESSION, random: first })?.id).toBe('d1');
  });

  it('only counts the last RECENT_WINDOW attempts as recent', () => {
    const filler: RecentAttempt[] = Array.from({ length: RECENT_WINDOW }, (_, i) => ({
      itemId: `x${i}`,
      conceptId: 'chain_rule',
      sessionId: 'earlier',
    }));
    const items = [item('d1', 'derivatives'), item('d2', 'derivatives')];
    const attempts = [...filler, { itemId: 'd2', conceptId: 'derivatives', sessionId: 'earlier' }];
    // d2 is outside the window, so neither is "recent"; never-attempted d1 still wins.
    expect(selectNextItem({ graph, state: fresh, items, recentAttempts: attempts, sessionId: SESSION, random: first })?.id).toBe('d1');
  });

  it('focused sessions only ask about the focus concept', () => {
    const items = [item('d1', 'derivatives'), item('b1', 'backprop'), item('b2', 'backprop')];
    const picked = selectNextItem({ graph, state: fresh, items, recentAttempts: [], sessionId: SESSION, focusConceptId: 'backprop', random: first });
    expect(picked?.conceptId).toBe('backprop');
    expect(
      selectNextItem({ graph, state: fresh, items: [item('d1', 'derivatives')], recentAttempts: [], sessionId: SESSION, focusConceptId: 'backprop' })
    ).toBeNull();
  });

  it('skips items whose concept is not in the graph', () => {
    expect(selectNextItem({ graph, state: fresh, items: [item('z1', 'removed_concept')], recentAttempts: [], sessionId: SESSION })).toBeNull();
  });

  it('picks randomly among equally fresh items of the chosen concept', () => {
    const items = [item('d1', 'derivatives'), item('d2', 'derivatives')];
    expect(selectNextItem({ graph, state: fresh, items, recentAttempts: [], sessionId: SESSION, random: () => 0.99 })?.id).toBe('d2');
  });
});
