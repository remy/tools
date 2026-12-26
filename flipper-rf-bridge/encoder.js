// B0 frame: AA B0 <length> <buckets> <repeats> <bucket µs, uint16 BE>… <data> 55
// Data nibble: bit 3 = level (1 high), bits 0–2 = bucket index.
// https://github.com/Portisch/RF-Bridge-EFM8BB1/wiki/0xB0
// https://github.com/Portisch/RF-Bridge-EFM8BB1/wiki/Decode-0xB1-sniffed-data

export const MAX_BUCKETS = 8;
export const MAX_US = 0xffff;
// RF_DATA_BUFFERSIZE in Portisch and in Mightymos builds with bucket sniffing.
export const MAX_LENGTH = 112;
// RF_DATA_BUFFERSIZE in Mightymos builds without it.
export const SMALL_LENGTH = 64;
// Longest frame that could ever fit: one bucket, two pulses per byte.
export const MAX_PULSES = (MAX_LENGTH - 4) * 2;

export class EncodeError extends Error {
  name = 'EncodeError';
}

const hex = (value, digits) => value.toString(16).toUpperCase().padStart(digits, '0');

// Princeton: 0 = 1 TE high + 3 TE low, 1 = 3 TE high + 1 TE low, sync = 1 TE high + guard low.
// Firmware sends 0 as low/high and 1 as high/low, so low and high are pulse lengths, not levels.
export function encodePrinceton({ code, te, guard }) {
  return { code, sync: te * guard, low: te, high: te * 3 };
}

// The pulses the bridge sends for a send_code command.
export function sendCodeTimings({ code, sync, low, high }) {
  const timings = [low, -sync];
  for (let bit = 23; bit >= 0; bit--) {
    timings.push(...((code >> bit) & 1 ? [high, -low] : [low, -high]));
  }
  return timings;
}

// Merges the closest neighbours while every member can stay within tolerance
// of a shared centre, then keeps merging until the buckets fit.
export function clusterTimings(timings, tolerance, maxBuckets = MAX_BUCKETS) {
  const counts = new Map();
  for (const timing of timings) {
    const us = Math.min(MAX_US, Math.abs(timing));
    counts.set(us, (counts.get(us) ?? 0) + 1);
  }
  const clusters = [...counts]
    .sort(([a], [b]) => a - b)
    .map(([us, count]) => ({ min: us, max: us, sum: us * count, count }));

  const mean = ({ sum, count }) => sum / count;
  const spread = (1 + tolerance) / (1 - tolerance);

  const mergeClosest = (limit) => {
    let best = -1;
    let bestRatio = Infinity;
    for (let i = 0; i + 1 < clusters.length; i++) {
      if (clusters[i + 1].max / clusters[i].min > limit) continue;
      const ratio = mean(clusters[i + 1]) / mean(clusters[i]);
      if (ratio < bestRatio) [best, bestRatio] = [i, ratio];
    }
    if (best < 0) return false;
    const [a, b] = clusters.splice(best, 2);
    clusters.splice(best, 0, {
      min: a.min, max: b.max, sum: a.sum + b.sum, count: a.count + b.count,
    });
    return true;
  };

  while (mergeClosest(spread));
  const wanted = clusters.length;
  while (clusters.length > maxBuckets) mergeClosest(Infinity);

  return { buckets: clusters.map((cluster) => Math.round(mean(cluster))), wanted };
}

const nearestBucket = (us, buckets) =>
  buckets.reduce((best, bucket, i) =>
    Math.abs(bucket - us) < Math.abs(buckets[best] - us) ? i : best, 0);

export function buildB0({ buckets, pulses, transmissions }) {
  if (pulses.length % 2) throw new EncodeError('A repeat needs an even number of pulses.');
  // Firmware sends the repeat byte plus one.
  if (!Number.isInteger(transmissions) || transmissions < 1 || transmissions > 255) {
    throw new EncodeError('Transmissions must be 1–255.');
  }
  const length = 2 + buckets.length * 2 + pulses.length / 2;
  if (length > MAX_LENGTH) {
    throw new EncodeError(
      `Too long: ${length} bytes, and the firmware buffer holds ${MAX_LENGTH}. ` +
      'Pick a shorter repeat or lower the gap threshold.');
  }
  const parts = [
    'AA', 'B0', hex(length, 2), hex(buckets.length, 2), hex(transmissions - 1, 2),
    ...buckets.map((us) => hex(us, 4)),
    pulses.map(({ high, bucket }) => hex((high ? 8 : 0) | bucket, 1)).join(''),
    '55',
  ];
  return { raw: parts.join(''), spaced: parts.join(' '), length };
}

export function encodeRaw(timings, { tolerance = 0.25, transmissions = 9 } = {}) {
  if (timings.length > MAX_PULSES) {
    throw new EncodeError(
      `Too long: ${timings.length} pulses, and a B0 command holds at most ${MAX_PULSES}. ` +
      'Pick a shorter repeat or lower the gap threshold.');
  }
  const { buckets, wanted } = clusterTimings(timings, tolerance);
  const pulses = timings.map((timing) => ({
    high: timing > 0,
    bucket: nearestBucket(Math.abs(timing), buckets),
  }));
  const quantised = pulses.map(({ high, bucket }) => (high ? 1 : -1) * buckets[bucket]);
  const maxError = Math.max(...timings.map((t, i) => Math.abs(quantised[i] - t) / Math.abs(t)));
  return {
    ...buildB0({ buckets, pulses, transmissions }),
    buckets,
    wanted,
    quantised,
    maxError,
    clipped: timings.some((timing) => Math.abs(timing) > MAX_US),
  };
}

// Reads a B0 or B1 command back into signed timings.
export function decodeBuckets(command) {
  const text = command.replace(/\s/g, '').toUpperCase();
  const type = /^AA(B[01])(?:[0-9A-F]{2})+55$/.exec(text)?.[1];
  if (!type) throw new EncodeError('Not a B0 or B1 command.');
  const bytes = text.match(/../g).map((byte) => parseInt(byte, 16));
  if (type === 'B0' && bytes[2] !== bytes.length - 4) throw new EncodeError('Wrong B0 length byte.');
  const start = type === 'B0' ? 5 : 3;
  const count = bytes[start - (type === 'B0' ? 2 : 1)];
  const buckets = Array.from({ length: count }, (_, i) =>
    (bytes[start + i * 2] << 8) | bytes[start + i * 2 + 1]);
  const timings = bytes.slice(start + count * 2, -1)
    .flatMap((byte) => [byte >> 4, byte & 15])
    .map((nibble) => (nibble & 8 ? 1 : -1) * buckets[nibble & 7]);
  return { buckets, timings, transmissions: type === 'B0' ? bytes[4] + 1 : null };
}
