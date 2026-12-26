import {
  MAX_PULSES, SMALL_LENGTH, EncodeError, encodePrinceton, encodeRaw, sendCodeTimings,
} from './encoder.js';
import { SubFileError, parseSub } from './parser.js';
import { splitRepeats, suggestGap, suggestRepeat } from './repeats.js';
import { Waveform } from './waveform.js';
import { isMixedContent, parseWebhookUrl, sendWebhook } from './webhook.js';
import { actionYaml, automationYaml, receiverYaml, slug } from './yaml.js';

const MAX_FILE_BYTES = 5_000_000;
const PLACEHOLDER_ID = 'REPLACE_WITH_YOUR_WEBHOOK_ID';

const $ = (id) => document.getElementById(id);
const waveform = new Waveform($('wave'), $('readout'));

let signal = null;
let repeats = [];
let command = null;
let latestFile = 0;

const ms = (timings) =>
  `${(timings.reduce((total, t) => total + Math.abs(t), 0) / 1000).toFixed(1)} ms`;

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

function showWarnings(warnings) {
  $('warnings').replaceChildren(...warnings.map((text) =>
    Object.assign(document.createElement('li'), { textContent: text })));
  $('warnings').hidden = !warnings.length;
}

function showWave(lanes) {
  $('legend').innerHTML = lanes
    .map(({ label, className }) => /* HTML */`<li class="${className}">${label}</li>`)
    .join('');
  waveform.show(lanes);

  $('timings').innerHTML = /* HTML */`
    <table>
      <thead>
        <tr>
          <th scope="col">Pulse</th>
          <th scope="col">Level</th>
          ${lanes.map(({ label }) => /* HTML */`<th scope="col">${label} (µs)</th>`).join('')}
        </tr>
      </thead>
      <tbody>
        ${lanes[0].timings.map((timing, i) => /* HTML */`
          <tr>
            <td>${i + 1}</td>
            <td>${timing > 0 ? 'high' : 'low'}</td>
            ${lanes.map((lane) => /* HTML */`<td>${Math.abs(lane.timings[i])}</td>`).join('')}
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function updateYaml() {
  if (command) $('yaml').textContent = actionYaml(slug($('action-name').value, 'send_rf'), command);
}

function updateWebhook() {
  const id = parseWebhookUrl($('webhook-url').value)?.id ?? PLACEHOLDER_ID;
  $('automation-yaml').textContent = automationYaml(slug($('node-name').value, 'rf_bridge'), id);
  $('send-status').textContent = '';
}

function convertKey() {
  const values = encodePrinceton(signal);
  command = { type: 'code', ...values };
  showWarnings(signal.warnings);
  showWave([{ label: 'Command', className: 'original', timings: sendCodeTimings(values) }]);
  $('stats').textContent = 'Built from Key and TE. A key file holds no recording, so there is nothing to quantise.';
}

function convertRaw() {
  const { timings, gapAdded } = repeats[$('repeat').value];
  const result = encodeRaw(timings, {
    tolerance: $('tolerance').valueAsNumber / 100,
    transmissions: $('transmissions').valueAsNumber,
  });
  command = { type: 'raw', raw: result.raw };

  const warnings = [...signal.warnings];
  if (gapAdded) warnings.push('The recording ends inside this repeat; its final gap is an estimate.');
  if (result.clipped) warnings.push('Timings over 65535 µs were cut to 65535 µs, the B0 limit.');
  if (result.wanted > result.buckets.length) {
    warnings.push(`This tolerance needs ${result.wanted} buckets and B0 allows 8, so the closest were merged. Raise the tolerance or pick a cleaner repeat.`);
  }
  if (result.length > SMALL_LENGTH) {
    warnings.push(`${result.length} bytes: on Mightymos this needs a build with bucket sniffing. Others hold ${SMALL_LENGTH}.`);
  }
  showWarnings(warnings);

  showWave([
    { label: 'Original', className: 'original', timings },
    { label: 'Quantised', className: 'quantised', timings: result.quantised },
  ]);
  $('stats').textContent =
    `Buckets: ${result.buckets.join(', ')} µs. Largest error: ${(result.maxError * 100).toFixed(1)}%.`;
}

function convert() {
  command = null;
  showError('');
  try {
    if (signal.kind === 'key') {
      convertKey();
    } else {
      for (const id of ['gap', 'transmissions']) {
        if (!$(id).checkValidity()) {
          throw new EncodeError(`${$(id).labels[0].textContent.trim()}: ${$(id).validationMessage}`);
        }
      }
      convertRaw();
    }
    updateYaml();
  } catch (error) {
    if (!(error instanceof EncodeError)) throw error;
    showWarnings(signal.warnings);
    showError(error.message);
  }
  $('output').hidden = !command;
}

function split() {
  if ($('gap').checkValidity()) {
    repeats = splitRepeats(signal.timings, $('gap').valueAsNumber);
    const suggested = suggestRepeat(repeats, MAX_PULSES);
    $('repeat').replaceChildren(...repeats.map(({ timings }, i) => new Option(
      `${i + 1} of ${repeats.length}: ${timings.length} pulses, ${ms(timings)}${i === suggested ? ' (suggested)' : ''}`,
      i, false, i === suggested)));
  }
  convert();
}

async function load(file) {
  const id = ++latestFile;
  signal = null;
  command = null;
  $('result').hidden = true;
  $('send-status').textContent = '';
  showError('');
  $('drop-title').textContent = file.name;
  $('drop-hint').textContent = 'Drop or choose another to replace it';

  try {
    if (file.size > MAX_FILE_BYTES) throw new SubFileError('File is over 5 MB.');
    const text = await file.text();
    if (id !== latestFile) return;
    signal = parseSub(text);
  } catch (error) {
    if (id !== latestFile) return;
    showError(error instanceof SubFileError ? error.message : `Could not read the file: ${error.message}`);
    return;
  }

  $('summary').textContent = signal.kind === 'key'
    ? `Princeton, ${signal.bits}-bit, TE ${signal.te} µs → rf_bridge.send_code`
    : `RAW, ${signal.timings.length} pulses, ${ms(signal.timings)} → rf_bridge.send_raw`;
  $('action-name').value = slug(file.name.replace(/\.sub$/i, ''), 'send_rf');
  $('raw-controls').hidden = signal.kind === 'key';
  // Shown first: the waveform needs a width to draw.
  $('result').hidden = false;
  if (signal.kind === 'raw') {
    $('gap').value = suggestGap(signal.timings);
    split();
  } else {
    convert();
  }
}

const tipTimers = new WeakMap();

async function copy(button) {
  const tip = button.nextElementSibling;
  clearTimeout(tipTimers.get(button));
  tip.textContent = '';
  let message = 'Copied';
  try {
    await navigator.clipboard.writeText($(button.dataset.copy).textContent);
  } catch {
    message = 'Copy failed';
  }
  tip.textContent = message;
  tipTimers.set(button, setTimeout(() => (tip.textContent = ''), 2000));
}

async function send(event) {
  event.preventDefault();
  const target = parseWebhookUrl($('webhook-url').value);
  const status = $('send-status');
  if (!target) {
    status.textContent = 'Enter an http or https URL.';
    return;
  }
  $('send').disabled = true;
  status.textContent = 'Sending…';
  try {
    await sendWebhook(target.url, command);
    // Home Assistant replies 200 to unknown and blocked webhooks too.
    status.textContent = 'Delivered. Home Assistant doesn’t confirm that the automation ran: check its trace.';
  } catch (error) {
    if (error.name === 'TimeoutError') {
      status.textContent = 'No reply after 10 seconds.';
    } else if (error instanceof TypeError) {
      status.textContent = isMixedContent(target.url, location.protocol)
        ? 'Request failed. Browsers can block http URLs from this https page: use an https URL.'
        : 'Request failed. Check the URL and that this device can reach Home Assistant.';
    } else {
      status.textContent = error.message;
    }
  } finally {
    $('send').disabled = false;
  }
}

function newWebhookId() {
  const field = $('webhook-url');
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    (byte) => byte.toString(16).padStart(2, '0')).join('');
  const base = parseWebhookUrl(field.value)?.url.origin ?? 'http://homeassistant.local:8123';
  field.value = `${base}/api/webhook/${id}`;
  updateWebhook();
}

$('gap').addEventListener('change', split);
$('repeat').addEventListener('change', convert);
$('transmissions').addEventListener('input', convert);
$('tolerance').addEventListener('input', () => {
  $('tolerance-value').textContent = `±${$('tolerance').value}%`;
  convert();
});
$('zoom').addEventListener('input', () => (waveform.zoom = $('zoom').valueAsNumber));
$('action-name').addEventListener('input', updateYaml);
$('webhook-url').addEventListener('input', updateWebhook);
$('node-name').addEventListener('input', updateWebhook);
$('webhook-form').addEventListener('submit', send);
$('random-id').addEventListener('click', newWebhookId);
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-copy]');
  if (button) copy(button);
});

// Browsers can restore an old slider position on reload.
$('tolerance-value').textContent = `±${$('tolerance').value}%`;
waveform.zoom = $('zoom').valueAsNumber;
$('receiver-yaml').textContent = receiverYaml();
updateWebhook();
window.earlyFile.register(load);
