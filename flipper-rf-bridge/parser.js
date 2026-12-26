// .sub format: https://github.com/flipperdevices/flipperzero-firmware/blob/dev/documentation/file_formats/SubGhzFileFormats.md

export const BRIDGE_HZ = 433_920_000;
const ISM_MIN_HZ = 433_050_000;
const ISM_MAX_HZ = 434_790_000;

// Protocols typed SubGhzProtocolTypeDynamic in Flipper firmware.
const ROLLING = new Set([
  'Alutech AT-4N', 'CAME Atomo', 'Faac SLH', 'Hay21', 'iDo 117/111', 'KeeLoq',
  'KIA Seed', 'KingGates Stylo4k', 'Nice FloR-S', 'Scher-Khan', 'Security+ 1.0',
  'Security+ 2.0', 'Somfy Keytis', 'Somfy Telis', 'Star Line',
].map((name) => name.toLowerCase()));

const FILETYPES = ['Flipper SubGhz Key File', 'Flipper SubGhz RAW File'];

const PRINCETON_BITS = 24;
const DEFAULT_GUARD = 30;

export class SubFileError extends Error {
  name = 'SubFileError';
}

const fail = (message) => {
  throw new SubFileError(message);
};

function readFields(text) {
  const fields = new Map();
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    const key = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (!fields.has(key)) fields.set(key, []);
    fields.get(key).push(value);
  }
  return fields;
}

function readUint(fields, name) {
  const value = fields.get(name)?.[0];
  if (value === undefined) return null;
  if (!/^\d+$/.test(value)) fail(`${name} is not a whole number: “${value}”.`);
  return Number(value);
}

// CC1101 register 0x12 (MDMCFG2), bits 6:4 = modulation; 3 is ASK/OOK.
function customPresetIsOok(data) {
  const bytes = (data ?? '').split(/\s+/).map((byte) => parseInt(byte, 16));
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    if (bytes[i] === 0 && bytes[i + 1] === 0) break;
    if (bytes[i] === 0x12) return ((bytes[i + 1] >> 4) & 7) === 3;
  }
  return null;
}

function checkRadio(fields, warnings) {
  const frequency = readUint(fields, 'Frequency') ?? fail('No Frequency field.');
  const mhz = `${frequency / 1e6} MHz`;
  if (frequency < ISM_MIN_HZ || frequency > ISM_MAX_HZ) {
    fail(`Unsupported frequency: ${mhz}. The bridge radio is fixed at 433.92 MHz.`);
  }
  if (frequency !== BRIDGE_HZ) {
    warnings.push(`Recorded at ${mhz}; the bridge sends at 433.92 MHz, so the receiver may not respond.`);
  }

  const preset = fields.get('Preset')?.[0] ?? fail('No Preset field.');
  if (/FSK|MSK/i.test(preset)) {
    fail(`Unsupported modulation: ${preset}. The bridge only sends OOK.`);
  }
  if (/Custom/i.test(preset)) {
    const ook = customPresetIsOok(fields.get('Custom_preset_data')?.[0]);
    if (ook === false) fail('Unsupported modulation: the custom preset is not OOK.');
    if (ook === null) warnings.push('Custom preset: could not confirm OOK modulation.');
  } else if (!/Ook/i.test(preset)) {
    warnings.push(`Unknown preset ${preset}: could not confirm OOK modulation.`);
  }
  return { frequency, preset };
}

function parsePrinceton(fields, warnings) {
  const bits = readUint(fields, 'Bit');
  if (bits !== PRINCETON_BITS) {
    fail(`Unsupported Princeton length: ${bits ?? 'unknown'} bits. rf_bridge.send_code always sends 24.`);
  }

  const key = fields.get('Key')?.[0] ?? '';
  if (!/^[0-9a-f]{2}( [0-9a-f]{2}){7}$/i.test(key)) fail('Key must be 8 hex bytes.');
  const value = BigInt(`0x${key.replaceAll(' ', '')}`);
  if (value > 0xffffffn) fail('Key holds more than 24 bits.');

  const te = readUint(fields, 'TE');
  if (!te) fail('No usable TE (pulse length) field.');

  // Same fallback as Flipper: outside 15–72 the default applies.
  let guard = readUint(fields, 'Guard_time') ?? DEFAULT_GUARD;
  if (guard < 15 || guard > 72) guard = DEFAULT_GUARD;
  if (te * guard > 0xffff) {
    fail(`TE ${te} µs is too long: sync would exceed the 65535 µs limit.`);
  }

  return { kind: 'key', protocol: 'Princeton', bits, code: Number(value), te, guard, warnings };
}

function parseRaw(fields, warnings) {
  const timings = [];
  for (const line of fields.get('RAW_Data') ?? []) {
    for (const token of line.split(/[\s,]+/).filter(Boolean)) {
      if (!/^[+-]?\d+$/.test(token)) fail(`RAW_Data contains “${token.slice(0, 20)}”, not a timing.`);
      const timing = Number(token);
      if (timing === 0) continue;
      const last = timings.at(-1);
      // Neighbours at the same level are one longer pulse.
      if (last !== undefined && last > 0 === timing > 0) timings[timings.length - 1] += timing;
      else timings.push(timing);
    }
  }
  if (!timings.some((timing) => timing > 0)) fail('RAW_Data has no pulses.');
  return { kind: 'raw', protocol: 'RAW', timings, warnings };
}

export function parseSub(text) {
  const fields = readFields(text);
  const filetype = fields.get('Filetype')?.[0];
  if (!FILETYPES.includes(filetype)) {
    fail(filetype
      ? `Unsupported file type: ${filetype}. Expected a Flipper Sub-GHz file.`
      : 'Not a Flipper .sub file: no Filetype header.');
  }

  const protocol = fields.get('Protocol')?.[0] ?? fail('No Protocol field.');
  if (ROLLING.has(protocol.toLowerCase())) {
    fail(`Unsupported protocol: ${protocol}. Its code changes on every press, so a replay is rejected.`);
  }

  const warnings = [];
  const radio = checkRadio(fields, warnings);

  if (protocol === 'RAW') return { ...parseRaw(fields, warnings), ...radio };
  if (protocol === 'Princeton') return { ...parsePrinceton(fields, warnings), ...radio };
  if (protocol === 'BinRAW') {
    return fail('Unsupported protocol: BinRAW. Record again with Read RAW.');
  }
  return fail(
    `Unsupported protocol: ${protocol}. rf_bridge.send_code only sends 24-bit Princeton. ` +
    'If the remote uses a fixed code, record it with Read RAW.');
}
