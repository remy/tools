const LANE = 44;
const TOP = 22;
const LANE_GAP = 34;
const AXIS = 22;
const MAX_GAP_SHARE = 0.2;
const MIN_PULSE_PX = 14;

const sum = (values) => values.reduce((total, value) => total + value, 0);

// The final gap dwarfs the signal, so it is drawn cut short.
function shorten(timings) {
  const widths = timings.map(Math.abs);
  widths[widths.length - 1] = Math.min(widths.at(-1), sum(widths.slice(0, -1)) * MAX_GAP_SHARE);
  return widths;
}

function edges(widths) {
  const starts = [0];
  for (const width of widths) starts.push(starts.at(-1) + width);
  return starts;
}

function lanePath(timings, starts, scale, top) {
  const y = (timing) => (timing > 0 ? top : top + LANE);
  let path = `M0 ${top + LANE}`;
  timings.forEach((timing, i) => {
    path += `V${y(timing)}H${(starts[i + 1] * scale).toFixed(1)}`;
  });
  return path;
}

function tickStep(scale) {
  return [100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000]
    .find((step) => step * scale >= 64) ?? 200_000;
}

/** Draws lanes of { label, className, timings } on one time axis. Pulse n matches across lanes. */
export class Waveform {
  #scroller;
  #readout;
  #lanes = [];
  #scale = 1;
  #zoom = 0;

  constructor(scroller, readout) {
    this.#scroller = scroller;
    this.#readout = readout;
    scroller.addEventListener('pointermove', (event) => this.#point(event));
    scroller.addEventListener('pointerdown', (event) => this.#point(event));
    scroller.addEventListener('pointerleave', () => this.#select(-1));
    new ResizeObserver(() => this.#draw()).observe(scroller);
  }

  show(lanes) {
    this.#lanes = lanes.map((lane) => ({ ...lane, starts: edges(shorten(lane.timings)) }));
    this.#draw();
  }

  /** 0 fits the signal to the view; 1 makes the shortest pulse easy to see. */
  set zoom(value) {
    this.#zoom = value;
    this.#draw();
  }

  #draw() {
    const width = this.#scroller.clientWidth;
    if (!this.#lanes.length || !width) return;

    const total = Math.max(...this.#lanes.map((lane) => lane.starts.at(-1)));
    const shortest = Math.min(...this.#lanes[0].timings.map(Math.abs));
    const fit = (width - 2) / total;
    const close = Math.max(fit, MIN_PULSE_PX / shortest);
    this.#scale = fit * (close / fit) ** this.#zoom;

    const chartWidth = Math.floor(total * this.#scale) + 2;
    const bottom = TOP + this.#lanes.length * (LANE + LANE_GAP) - LANE_GAP;
    const height = bottom + AXIS;
    const step = tickStep(this.#scale);
    const ticks = Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step);

    this.#scroller.innerHTML = /* HTML */`
      <svg width="${chartWidth}" height="${height}" aria-hidden="true">
        ${ticks.map((us) => {
          const x = (us * this.#scale).toFixed(1);
          return /* HTML */`
            <line class="grid" x1="${x}" x2="${x}" y1="${TOP - 4}" y2="${bottom + 4}" />
            ${chartWidth - x > 40 ? `<text class="tick" x="${x}" y="${bottom + 18}">${us / 1000} ms</text>` : ''}
          `;
        }).join('')}
        ${this.#lanes.map((lane, i) => /* HTML */`
          <rect class="mark" data-lane="${i}" y="${this.#top(i) - 3}" height="${LANE + 6}" hidden />
          <path class="wave ${lane.className}" d="${lanePath(lane.timings, lane.starts, this.#scale, this.#top(i))}" />
        `).join('')}
      </svg>
    `;
    this.#select(-1);
  }

  #top(lane) {
    return TOP + lane * (LANE + LANE_GAP);
  }

  #point(event) {
    const svg = this.#scroller.querySelector('svg');
    if (!svg) return;
    const box = svg.getBoundingClientRect();
    const lane = Math.min(this.#lanes.length - 1,
      Math.max(0, Math.floor((event.clientY - box.top - TOP + LANE_GAP / 2) / (LANE + LANE_GAP))));
    const us = (event.clientX - box.left) / this.#scale;
    const { starts } = this.#lanes[lane];
    this.#select(us < 0 ? -1 : starts.findIndex((start, i) => us >= start && us < starts[i + 1]));
  }

  #select(pulse) {
    for (const mark of this.#scroller.querySelectorAll('.mark')) {
      const { starts } = this.#lanes[mark.dataset.lane];
      mark.toggleAttribute('hidden', pulse < 0);
      if (pulse < 0) continue;
      mark.setAttribute('x', starts[pulse] * this.#scale);
      mark.setAttribute('width', (starts[pulse + 1] - starts[pulse]) * this.#scale);
    }
    if (pulse < 0) {
      this.#readout.textContent = 'Point at a pulse for its timing. The final gap is drawn short.';
      return;
    }
    const level = this.#lanes[0].timings[pulse] > 0 ? 'high' : 'low';
    const values = this.#lanes.map((lane) =>
      `${lane.label.toLowerCase()} ${Math.abs(lane.timings[pulse])} µs`);
    this.#readout.textContent = `Pulse ${pulse + 1}, ${level}: ${values.join(', ')}`;
  }
}
