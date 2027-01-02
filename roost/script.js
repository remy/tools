import PUZZLES from './puzzles.js';

const $ = id => document.getElementById(id);
const KEY = 'roost-v1', MIN = 4, NS = 'http://www.w3.org/2000/svg';

// Diamond of 2-3-4-3-2 letters
const POS = [];
[2, 3, 4, 3, 2].forEach((n, y) => {
  for (let i = 0; i < n; i++) POS.push([380 + (i * 2 - (n - 1)) * 97, 78 + y * 128]);
});
const key = (a, b) => a < b ? a + '-' + b : b + '-' + a;
const today = () => {
  const d = new Date();
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5) % PUZZLES.length;
};

let saves = {}, cur, P, path = [], live, wires, counts, arm = 0;
const st = () => saves[cur] ??= { found: [], bonus: [], hints: {} };
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(saves)); } catch {} };

// Every route on the wires that spells `word`
function routes(word, links) {
  const out = [];
  const go = (i, k, p) => {
    if (P.letters[i] !== word[k]) return;
    p = [...p, i];
    if (k === word.length - 1) return out.push(p);
    for (let j = 0; j < 14; j++) if (!p.includes(j) && links.has(key(i, j))) go(j, k + 1, p);
  };
  for (let i = 0; i < 14; i++) go(i, 0, []);
  return out;
}

function load(n) {
  cur = (n + PUZZLES.length) % PUZZLES.length;
  const [letters, w, words, extra] = PUZZLES[cur];
  P = { letters, words: words.split(' '), extra: new Set(extra.split(' ')) };
  P.links = new Set(w.match(/../g).map(s => key(parseInt(s[0], 16), parseInt(s[1], 16))));
  P.route = Object.fromEntries(P.words.map(x => [x, routes(x, P.links)[0]]));
  path = [];
  build(); say(''); render();
}

function build() {
  $('wires').innerHTML = [...P.links].map(k => {
    const [a, b] = k.split('-').map(i => POS[i]);
    return `<path class="wire" data-k="${k}" d="M${a}Q${(a[0] + b[0]) / 2} ${(a[1] + b[1]) / 2 + 12} ${b}"/>`;
  }).join('');
  $('discs').innerHTML = POS.map(([x, y], i) => `<g class="disc" transform="translate(${x} ${y})"><circle class="b" r="52"/>
<text class="l" y="20">${P.letters[i].toUpperCase()}</text>
<g class="n" transform="translate(40 40)"><circle r="18"/><text y="9"></text></g></g>`).join('');
}

function render() {
  const s = st(), left = P.words.filter(w => !s.found.includes(w));
  counts = Array(14).fill(0); wires = new Set();
  for (const w of left) P.route[w].forEach((n, i, r) => { counts[n]++; if (i) wires.add(key(n, r[i - 1])); });
  document.querySelectorAll('.disc').forEach((b, i) => {
    b.classList.toggle('off', !counts[i]);
    b.classList.toggle('on', path.includes(i));
    b.querySelector('.n text').textContent = counts[i] || '';
  });
  const on = new Set(path.slice(1).map((n, i) => key(n, path[i])));
  document.querySelectorAll('.wire').forEach(e => {
    e.classList.toggle('off', !wires.has(e.dataset.k));
    e.classList.toggle('on', on.has(e.dataset.k));
  });
  $('word').textContent = path.map(i => P.letters[i]).join('');
  $('num').textContent = `${cur + 1} of ${PUZZLES.length}${cur === today() ? ', today' : ''}`;
  $('desc').textContent = 'Letters and their neighbours. ' + POS.map((_, i) => counts[i]
    ? `${P.letters[i]}, in ${counts[i]}: ${POS.map((_, j) => wires.has(key(i, j)) ? P.letters[j] : '').join(' ').trim()}.` : '').join(' ');
  $('send').disabled = path.length < MIN;
  $('back').disabled = $('clear').disabled = !path.length;
  $('win').hidden = !!left.length;
  if (!left.length) {
    const h = Object.values(s.hints).reduce((a, b) => a + b, 0);
    $('score').textContent = `${P.words.length} words, ${s.bonus.length} extra, ${h} letter${h === 1 ? '' : 's'} revealed.`;
  }
}

function list() {
  const s = st(), by = Map.groupBy ? Map.groupBy(P.words, w => w.length)
    : P.words.reduce((m, w) => m.set(w.length, [...m.get(w.length) || [], w]), new Map());
  $('list').innerHTML = [...by].map(([n, ws]) => `<h2>${n} letters</h2><div class="set">` + ws.map(w => {
    if (s.found.includes(w)) return `<span class="got">${w}</span>`;
    const h = s.hints[w] || 0;
    return `<button data-w="${P.words.indexOf(w)}" aria-label="${n} letter word${h ? ', starts ' + [...w.slice(0, h)].join(' ') : ''}, reveal a letter">${w.slice(0, h)}${'·'.repeat(n - h)}</button>`;
  }).join('') + '</div>').join('');
  $('bonus').textContent = s.bonus.length ? 'Extra words: ' + s.bonus.join(', ') : '';
}
const say = (t, bad) => {
  $('msg').textContent = t;
  if (bad) { $('word').classList.remove('no'); void $('word').offsetWidth; $('word').classList.add('no'); }
};

function submit() {
  const w = path.map(i => P.letters[i]).join(''), s = st();
  path = [];
  if (!w) return;
  if (w.length < MIN) say('Four letters or more', true);
  else if (s.found.includes(w) || s.bonus.includes(w)) say(`Already found ${w}`, true);
  else if (P.words.includes(w)) {
    const was = counts.filter(Boolean).length;
    s.found.push(w); store(); list(); render();
    const gone = was - counts.filter(Boolean).length, left = P.words.length - s.found.length;
    say(left ? `${w}: ${gone ? gone + (gone > 1 ? ' letters cleared, ' : ' letter cleared, ') : ''}${left} to go` : '');
    return;
  } else if (P.extra.has(w)) { s.bonus.push(w); store(); list(); say(`${w}: an extra word`); }
  else say(`${w} isn’t in the list`, true);
  render();
}

const linked = (a, b) => counts[b] && wires.has(key(a, b));
const change = p => { path = p; $('msg').textContent = ''; render(); };

// Pointer: drag to trace and send, or tap letter by letter
const board = $('board');
let last = null, moved, tapEnd;
const at = e => { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(board.getScreenCTM().inverse()); return [p.x, p.y]; };
const hit = ([x, y], r) => POS.findIndex((p, i) => counts[i] && Math.hypot(p[0] - x, p[1] - y) < r);
board.addEventListener('pointerdown', e => {
  if (e.button || last) return;
  const p = at(e), n = hit(p, 70);
  if (n < 0) return;
  board.setPointerCapture(e.pointerId);
  last = p; moved = false; tapEnd = path.at(-1) === n;
  if (tapEnd) return;
  const k = path.indexOf(n);
  change(k >= 0 ? path.slice(0, k + 1) : path.length && linked(path.at(-1), n) ? [...path, n] : [n]);
});
board.addEventListener('pointermove', e => {
  if (!last) return;
  const p = at(e), steps = Math.ceil(Math.hypot(p[0] - last[0], p[1] - last[1]) / 20) || 1, from = last;
  for (let i = 1; i <= steps; i++) {
    const n = hit([from[0] + (p[0] - from[0]) * i / steps, from[1] + (p[1] - from[1]) * i / steps], 54);
    if (n < 0 || n === path.at(-1)) continue;
    if (n === path.at(-2)) { moved = true; change(path.slice(0, -1)); }
    else if (!path.includes(n) && linked(path.at(-1), n)) { moved = true; change([...path, n]); }
  }
  last = p;
});
board.addEventListener('pointerup', () => {
  if (!last) return;
  last = null;
  if (moved) submit();
  else if (tapEnd) path.length >= MIN ? submit() : change(path.slice(0, -1));
});
board.addEventListener('pointercancel', () => { last = null; change([]); });

addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Enter' && path.length) { e.preventDefault(); submit(); }
  else if (e.key === 'Backspace') { e.preventDefault(); change(path.slice(0, -1)); }
  else if (e.key === 'Escape') change([]);
  else if (/^[a-z]$/i.test(e.key)) {
    // Re-route the whole word if a repeated letter needs a different disc
    const all = routes(path.map(i => P.letters[i]).join('') + e.key.toLowerCase(), wires);
    const r = all.find(r => path.every((n, i) => r[i] === n)) || all[0];
    r ? change(r) : say(`No wire to ${e.key.toUpperCase()}`, true);
  }
});

$('back').onclick = () => change(path.slice(0, -1));
$('clear').onclick = () => change([]);
$('send').onclick = submit;
const go = n => { disarm(); load(n); list(); };
$('prev').onclick = () => go(cur - 1);
$('next').onclick = $('again').onclick = () => go(cur + 1);
$('list').onclick = e => {
  const i = e.target.dataset.w;
  if (i == null) return;
  const h = st().hints, w = P.words[i];
  h[w] = Math.min(w.length, (h[w] || 0) + 1);
  store(); list();
  $('list').querySelector(`[data-w="${i}"]`).focus({ preventScroll: true });
};
const disarm = () => { clearTimeout(arm); arm = 0; $('reset').textContent = 'Restart board'; };
$('reset').onclick = () => {
  if (!arm) { $('reset').textContent = 'Tap again to lose progress'; arm = setTimeout(disarm, 3000); return; }
  delete saves[cur]; store(); go(cur);
};

try { saves = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
go(today());
