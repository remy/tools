import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseSub } from '../parser.js';

const fixture = (name) => readFileSync(new URL(`fixtures/${name}.sub`, import.meta.url), 'utf8');
const princeton = fixture('princeton');
const custom = (data) => princeton.replace(/Preset: .*/,
  `Preset: FuriHalSubGhzPresetCustom\nCustom_preset_module: CC1101\nCustom_preset_data: ${data}`);

test('reads a Princeton key', () => {
  const signal = parseSub(princeton);
  assert.equal(signal.kind, 'key');
  assert.equal(signal.code, 0x95d5d4);
  assert.equal(signal.te, 400);
  assert.equal(signal.guard, 30);
  assert.deepEqual(signal.warnings, []);
});

test('accepts CRLF and a BOM', () => {
  assert.equal(parseSub(`\uFEFF${princeton.replaceAll('\n', '\r\n')}`).code, 0x95d5d4);
});

test('uses Guard_time only from 15 to 72', () => {
  for (const [value, guard] of [[14, 30], [15, 15], [72, 72], [73, 30]]) {
    assert.equal(parseSub(`${princeton}Guard_time: ${value}\n`).guard, guard);
  }
});

test('joins RAW_Data lines and alternates levels', () => {
  const { kind, timings } = parseSub(fixture('raw'));
  assert.equal(kind, 'raw');
  assert.equal(timings.length, 6 + 6 * 50 - 1);
  assert.ok(timings.every((t, i) => i === 0 || t > 0 !== timings[i - 1] > 0));
});

test('merges neighbours at the same level and drops zeros', () => {
  const text = fixture('raw').replace(/RAW_Data[\s\S]*/, 'RAW_Data: 100 -200 0 -50\nRAW_Data: 300 20 -400\n');
  assert.deepEqual(parseSub(text).timings, [100, -250, 320, -400]);
});

test('says why a file is unsupported', () => {
  const cases = [
    [fixture('keeloq'), /KeeLoq.*changes on every press/],
    [fixture('came'), /CAME.*only sends 24-bit Princeton/],
    [fixture('fsk'), /only sends OOK/],
    [fixture('868mhz'), /868\.35 MHz.*433\.92/],
    [princeton.replace('Princeton', 'BinRAW'), /BinRAW/],
    [princeton.replace('Bit: 24', 'Bit: 25'), /25 bits/],
    [princeton.replace('00 95', '01 95'), /more than 24 bits/],
    [princeton.replace('95 D5 D4', 'ZZ'), /8 hex bytes/],
    [princeton.replace(/TE: .*/, ''), /TE/],
    [princeton.replace('TE: 400', 'TE: 3000'), /65535/],
    ['hello', /Not a Flipper/],
    [fixture('raw').replace(/RAW_Data[\s\S]*/, 'RAW_Data: 1 x'), /not a timing/],
    [fixture('raw').replace(/RAW_Data[\s\S]*/, ''), /no pulses/],
  ];
  for (const [text, message] of cases) assert.throws(() => parseSub(text), { name: 'SubFileError', message });
});

test('warns off 433.92 MHz', () => {
  assert.match(parseSub(princeton.replace('433920000', '433420000')).warnings[0], /433\.42 MHz/);
});

test('reads modulation from custom presets', () => {
  // The custom preset example in Flipper's file format docs.
  assert.deepEqual(parseSub(custom('02 0D 03 07 08 32 0B 06 14 00 13 00 12 30 11 32 00 00 00 C0')).warnings, []);
  assert.throws(() => parseSub(custom('02 0D 12 04 00 00 00 C0')), /not OOK/);
  assert.match(parseSub(custom('02 0D 00 00 12 30')).warnings[0], /could not confirm/);
});
