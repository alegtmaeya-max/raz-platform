import assert from 'node:assert/strict';
import test from 'node:test';
import { offeringSeatSummary } from '../src/lib/training/capacity.ts';

test('summarizes occupied and available seats for operators', () => {
  assert.deepEqual(offeringSeatSummary(20, 0), { capacity: 20, occupied: 0, available: 20 });
  assert.deepEqual(offeringSeatSummary(20, 7), { capacity: 20, occupied: 7, available: 13 });
});

test('never reports negative availability when legacy data exceeds capacity', () => {
  assert.deepEqual(offeringSeatSummary(1, 2), { capacity: 1, occupied: 2, available: 0 });
});
