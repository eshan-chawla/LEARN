import { describe, expect, it } from 'vitest';
import type { MasteryView } from '@/lib/tutor/api';
import { conceptDepths, dependentsOf, learningPath, prerequisitesOf } from '@/lib/tutor/learning-path';
import { MINI_SPEC } from '@/lib/tutor/__tests__/fixtures';

const view = (entries: Record<string, [number, MasteryView[string]['status']]>): MasteryView =>
  Object.fromEntries(Object.entries(entries).map(([id, [mastery, status]]) => [id, { mastery, status }]));

describe('learningPath', () => {
  it('starts a new student at the foundations', () => {
    const path = learningPath(MINI_SPEC, {});
    expect(path.groups.next.map((e) => e.id)).toEqual(['derivatives', 'matrix_multiplication']);
    expect(path.groups.later.map((e) => e.id)).toEqual(['chain_rule', 'gradient_descent', 'backprop', 'vanishing_gradients']);
    expect(path).toMatchObject({ mastered: 0, total: 6, recommended: 'derivatives' });
  });

  it('groups by status and readiness, and puts misconceptions first', () => {
    const mastery = view({
      derivatives: [0.97, 'mastered'],
      chain_rule: [0.5, 'learning'],
      gradient_descent: [0.3, 'unknown'],
      matrix_multiplication: [0.96, 'mastered'],
      backprop: [0.4, 'misconception'],
      vanishing_gradients: [0.35, 'learning'],
    });
    const path = learningPath(MINI_SPEC, mastery, { chain_rule: 3 });
    expect(path.groups.attention.map((e) => e.id)).toEqual(['backprop']);
    // Started concepts come before untouched ones in "Up next".
    expect(path.groups.next.map((e) => e.id)).toEqual(['chain_rule', 'gradient_descent']);
    expect(path.groups.progress.map((e) => e.id)).toEqual(['vanishing_gradients']);
    expect(path.groups.mastered.map((e) => e.id)).toEqual(['derivatives', 'matrix_multiplication']);
    expect(path.groups.next[0]).toMatchObject({ questionCount: 3, ready: true, depth: 1 });
    expect(path.recommended).toBe('backprop');
  });

  it('recommends nothing once everything is mastered', () => {
    const all = Object.fromEntries(MINI_SPEC.concepts.map((c) => [c.id, { mastery: 0.99, status: 'mastered' as const }]));
    expect(learningPath(MINI_SPEC, all)).toMatchObject({ mastered: 6, recommended: null });
  });
});

describe('graph helpers', () => {
  it('finds prerequisites, dependents and depths', () => {
    expect(prerequisitesOf(MINI_SPEC, 'backprop').sort()).toEqual(['chain_rule', 'gradient_descent', 'matrix_multiplication']);
    expect(dependentsOf(MINI_SPEC, 'derivatives').sort()).toEqual(['chain_rule', 'gradient_descent']);
    const depths = conceptDepths(MINI_SPEC);
    expect([depths.get('derivatives'), depths.get('backprop'), depths.get('vanishing_gradients')]).toEqual([0, 2, 3]);
  });
});
