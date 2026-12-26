const TIMEOUT_MS = 10_000;

export function parseWebhookUrl(value) {
  const url = URL.parse(value.trim());
  if (!url || !/^https?:$/.test(url.protocol)) return null;
  const id = /\/api\/webhook\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  return { url, id: id ? decodeURIComponent(id) : null };
}

const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/;

export const isMixedContent = (url, pageProtocol) =>
  pageProtocol === 'https:' && url.protocol === 'http:' && !LOOPBACK.test(url.hostname);

export async function sendWebhook(url, command) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Home Assistant replied ${response.status}.`);
}
