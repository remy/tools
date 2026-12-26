// Splits a RAW recording into repeats. Each starts on a pulse and ends with its gap.

const FALLBACK_GAP = 5000;
const MIN_GAP = 2500;
const MAX_GAP = 12000;
const MIN_PULSES = 16;

const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[sorted.length >> 1];
};

// Puts the threshold in the first clear jump above the usual silences.
// Not the largest jump: one long pause between presses would win.
export function suggestGap(timings) {
  const lows = timings.filter((t) => t < 0).map(Math.abs).sort((a, b) => a - b);
  for (let i = lows.length >> 1; i + 1 < lows.length; i++) {
    if (lows[i + 1] < MIN_GAP || lows[i + 1] / lows[i] < 2) continue;
    const gap = Math.sqrt(lows[i] * lows[i + 1]);
    return Math.round(Math.min(MAX_GAP, Math.max(MIN_GAP, gap)) / 100) * 100;
  }
  return FALLBACK_GAP;
}

export function splitRepeats(timings, gap) {
  const repeats = [];
  let current = [];
  for (const timing of timings) {
    if (!current.length && timing < 0) continue;
    current.push(timing);
    if (timing <= -gap) {
      repeats.push({ timings: current, gapAdded: false });
      current = [];
    }
  }

  if (current.length) {
    // The recording stopped mid-gap: borrow the usual one, so repeats stay apart.
    const gaps = repeats.map((repeat) => -repeat.timings.at(-1));
    if (current.at(-1) < 0) current.pop();
    current.push(-Math.round(gaps.length ? median(gaps) : Math.max(gap, 10_000)));
    repeats.push({ timings: current, gapAdded: true });
  }
  return repeats;
}

// Picks the most typical repeat of the most common length.
export function suggestRepeat(repeats, maxPulses = Infinity) {
  const usable = repeats
    .map((repeat, index) => ({ ...repeat, index }))
    .filter(({ timings }) => timings.length >= MIN_PULSES && timings.length <= maxPulses);

  if (!usable.length) {
    const longest = Math.max(...repeats.map((r) => r.timings.length));
    return repeats.findIndex((r) => r.timings.length === longest);
  }

  const groups = Map.groupBy(usable, (repeat) => repeat.timings.length);
  const [length, group] = [...groups].reduce((best, entry) =>
    entry[1].length > best[1].length ? entry : best);
  // Ignore the gap: its recorded length says nothing about signal quality.
  const typical = Array.from({ length: length - 1 }, (_, i) => median(group.map((r) => r.timings[i])));
  const distance = (repeat) =>
    typical.reduce((sum, t, i) => sum + Math.abs(repeat.timings[i] - t), repeat.gapAdded ? 1e6 : 0);
  return group.reduce((best, r) => (distance(r) < distance(best) ? r : best)).index;
}
