import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  MAX_BUCKETS, buildB0, clusterTimings, decodeBuckets, encodePrinceton, encodeRaw, sendCodeTimings,
} from '../encoder.js';
import { parseSub } from '../parser.js';
import { splitRepeats, suggestGap, suggestRepeat } from '../repeats.js';

const load = (name) => parseSub(readFileSync(new URL(`fixtures/${name}.sub`, import.meta.url), 'utf8'));

// https://github.com/Portisch/RF-Bridge-EFM8BB1/wiki/0xB0
const WIKI_B0 = 'AA B0 23 04 08 017C 046A 0BCC 2378 3818190908181908190909090908190819081818190909091A 55';
// https://esphome.io/components/rf_bridge/#rf_bridgesend_raw-action
const ESPHOME_B0 = 'AAB04C0408137702440111139B38192A192A1A1A19292A192A1A19292929292A1A1A1A1A192A19292A1A192A192A1A1A1A1A1A1A1A192A1A1A1A1A1A1A1A1A1A1A1A192A1929292A192A1A1929292955';

test('reproduces the documented B0 commands', () => {
  for (const documented of [WIKI_B0, ESPHOME_B0]) {
    const { buckets, timings, transmissions } = decodeBuckets(documented);
    const pulses = timings.map((t) => ({ high: t > 0, bucket: buckets.indexOf(Math.abs(t)) }));
    assert.equal(buildB0({ buckets, pulses, transmissions }).raw, documented.replaceAll(' ', ''));
  }
  assert.deepEqual(decodeBuckets(WIKI_B0).buckets, [380, 1130, 3020, 9080]);
  assert.equal(decodeBuckets(WIKI_B0).transmissions, 9);
});

test('derives send_code timings from TE', () => {
  assert.deepEqual(encodePrinceton(load('princeton')), { code: 0x95d5d4, sync: 12000, low: 400, high: 1200 });
});

test('send_code matches the Flipper waveform', () => {
  const signal = load('princeton');
  const flipper = [];
  for (const bit of signal.code.toString(2).padStart(24, '0')) {
    flipper.push(...(bit === '1' ? [1200, -400] : [400, -1200]));
  }
  // Flipper sends sync last, the bridge first: the same when repeated.
  assert.deepEqual(sendCodeTimings(encodePrinceton(signal)), [400, -12000, ...flipper]);
});

test('encodes the RAW sample', () => {
  const { timings } = load('raw');
  const repeats = splitRepeats(timings, suggestGap(timings));
  const repeat = repeats[suggestRepeat(repeats)].timings;
  const result = encodeRaw(repeat);

  assert.equal(result.buckets.length, 3);
  [400, 1200, 12000].forEach((us, i) => assert.ok(Math.abs(result.buckets[i] - us) <= 40));
  assert.match(result.raw, /^AAB0210308[0-9A-F]{12}[0-9A-F]{50}55$/);
  assert.ok(result.maxError < 0.25);
  assert.deepEqual(decodeBuckets(result.raw).timings, result.quantised);

  const code = result.quantised.slice(0, 48)
    .filter((_, i) => i % 2 === 0)
    .reduce((value, high) => value * 2 + (high > 800 ? 1 : 0), 0);
  assert.equal(code, 0x95d5d4);
});

test('tolerance controls the bucket count', () => {
  const timings = [400, -500, 600, -9000];
  assert.equal(clusterTimings(timings, 0.05).buckets.length, 4);
  assert.deepEqual(clusterTimings(timings, 0.25).buckets, [500, 9000]);
});

test('merges down to 8 buckets', () => {
  const timings = Array.from({ length: 12 }, (_, i) => (i % 2 ? -1 : 1) * 100 * 2 ** (i * 0.7));
  const { buckets, wanted } = clusterTimings(timings, 0.05);
  assert.equal(wanted, 12);
  assert.equal(buckets.length, MAX_BUCKETS);
});

test('cuts timings to 16 bits', () => {
  const result = encodeRaw([400, -100_000]);
  assert.deepEqual(result.quantised, [400, -65535]);
  assert.ok(result.clipped);
});

test('fills the 112-byte buffer and no more', () => {
  const pairs = (count) => Array.from({ length: count }, () => [400, -1200]).flat();
  assert.equal(encodeRaw(pairs(106)).length, 112);
  assert.throws(() => encodeRaw(pairs(107)), { name: 'EncodeError', message: /Too long/ });
  assert.throws(() => encodeRaw(pairs(200)), { name: 'EncodeError', message: /Too long/ });
});

test('repeat byte is one less than transmissions', () => {
  assert.match(encodeRaw([400, -9000], { transmissions: 1 }).spaced, /^AA B0 07 02 00 /);
  for (const transmissions of [0, 256, NaN, 1.5]) {
    assert.throws(() => encodeRaw([400, -9000], { transmissions }), { name: 'EncodeError' });
  }
});
