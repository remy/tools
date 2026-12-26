import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MAX_PULSES } from '../encoder.js';
import { parseSub } from '../parser.js';
import { splitRepeats, suggestGap, suggestRepeat } from '../repeats.js';

const { timings } = parseSub(readFileSync(new URL('fixtures/raw.sub', import.meta.url), 'utf8'));

test('suggests a gap between data and sync', () => {
  const gap = suggestGap(timings);
  assert.ok(gap > 1310 && gap < 6200, `${gap}`);
});

test('is not misled by one long pause', () => {
  assert.ok(suggestGap([...timings, -900_000]) < 6200);
});

test('splits into repeats that start high and end on a gap', () => {
  const repeats = splitRepeats(timings, 5000);
  assert.deepEqual(repeats.map((r) => r.timings.length), [6, 50, 50, 50, 50, 50, 50]);
  for (const repeat of repeats) {
    assert.ok(repeat.timings[0] > 0);
    assert.ok(repeat.timings.at(-1) <= -5000);
  }
});

test('estimates the gap of a cut-off repeat', () => {
  const last = splitRepeats(timings, 5000).at(-1);
  assert.ok(last.gapAdded);
  assert.ok(Math.abs(last.timings.at(-1) + 12000) <= 40);
});

test('replaces a partial final gap', () => {
  const [repeat] = splitRepeats([400, -1200, 400, -300], 5000);
  assert.deepEqual(repeat, { timings: [400, -1200, 400, -10_000], gapAdded: true });
});

test('skips a leading silence', () => {
  assert.deepEqual(splitRepeats([-9000, 400, -9000], 5000), [{ timings: [400, -9000], gapAdded: false }]);
});

test('suggests a complete repeat, not noise', () => {
  const repeats = splitRepeats(timings, 5000);
  const pick = repeats[suggestRepeat(repeats, MAX_PULSES)];
  assert.equal(pick.timings.length, 50);
  assert.equal(pick.gapAdded, false);
});

test('falls back to the longest when all are short', () => {
  assert.equal(suggestRepeat(splitRepeats([100, -9000, 100, -200, 100, -9000], 5000)), 1);
});
