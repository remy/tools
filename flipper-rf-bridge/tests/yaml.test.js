import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isMixedContent, parseWebhookUrl } from '../webhook.js';
import { actionYaml, automationYaml, slug } from '../yaml.js';

test('writes a send_code action', () => {
  assert.equal(actionYaml('gate', { type: 'code', sync: 12000, low: 400, high: 1200, code: 0x5d4 }), `api:
  actions:
    - action: gate
      then:
        - rf_bridge.send_code:
            sync: 0x2EE0  # 12000 µs
            low: 0x0190  # 400 µs
            high: 0x04B0  # 1200 µs
            code: 0x0005D4
`);
});

test('writes a send_raw action', () => {
  assert.match(actionYaml('gate', { type: 'raw', raw: 'AAB055' }), /- rf_bridge\.send_raw:\n {12}raw: 'AAB055'\n$/);
});

test('makes safe names', () => {
  assert.equal(slug('Gate – Left!', 'x'), 'gate_left');
  assert.equal(slug('433 gate', 'x'), 'rf_433_gate');
  assert.equal(slug('…', 'x'), 'x');
});

test('reads the webhook ID and quotes it', () => {
  const { id } = parseWebhookUrl('http://ha.local:8123/api/webhook/a%22b');
  assert.equal(id, 'a"b');
  assert.match(automationYaml('rf_bridge', id), /webhook_id: "a\\"b"/);
  assert.equal(parseWebhookUrl('https://hooks.example/abc').id, null);
  assert.equal(parseWebhookUrl('ftp://ha.local'), null);
});

test('spots blocked http URLs', () => {
  assert.ok(isMixedContent(new URL('http://ha.local'), 'https:'));
  assert.ok(!isMixedContent(new URL('http://localhost:8123'), 'https:'));
  assert.ok(!isMixedContent(new URL('http://ha.local'), 'http:'));
});
