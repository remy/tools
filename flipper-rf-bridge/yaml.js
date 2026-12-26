// https://esphome.io/components/rf_bridge/
// https://esphome.io/components/api/#user-defined-actions

const hex = (value, digits = 4) => `0x${value.toString(16).toUpperCase().padStart(digits, '0')}`;

// ESPHome action names and Home Assistant's form of node names: a–z, 0–9 and _.
export function slug(text, fallback) {
  const value = text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!value) return fallback;
  return /^\d/.test(value) ? `rf_${value}` : value;
}

export function actionYaml(name, command) {
  const body = command.type === 'code'
    ? `        - rf_bridge.send_code:
            sync: ${hex(command.sync)}  # ${command.sync} µs
            low: ${hex(command.low)}  # ${command.low} µs
            high: ${hex(command.high)}  # ${command.high} µs
            code: ${hex(command.code, 6)}`
    : `        - rf_bridge.send_raw:
            raw: '${command.raw}'`;
  return `api:
  actions:
    - action: ${name}
      then:
${body}
`;
}

export function receiverYaml() {
  return `api:
  actions:
    - action: send_rf_code
      variables:
        sync: int
        low: int
        high: int
        code: int
      then:
        - rf_bridge.send_code:
            sync: !lambda 'return sync;'
            low: !lambda 'return low;'
            high: !lambda 'return high;'
            code: !lambda 'return code;'
    - action: send_rf_code_raw
      variables:
        raw: string
      then:
        - rf_bridge.send_raw:
            raw: !lambda 'return raw;'
`;
}

// The raw check stops the webhook from passing other commands to the radio chip.
export function automationYaml(node, webhookId) {
  return `alias: RF bridge webhook
mode: queued
triggers:
  - trigger: webhook
    webhook_id: ${JSON.stringify(webhookId)}
    allowed_methods:
      - POST
    local_only: true
actions:
  - choose:
      - conditions: "{{ trigger.json.type == 'code' }}"
        sequence:
          - action: esphome.${node}_send_rf_code
            data:
              sync: "{{ trigger.json.sync | int }}"
              low: "{{ trigger.json.low | int }}"
              high: "{{ trigger.json.high | int }}"
              code: "{{ trigger.json.code | int }}"
      - conditions: "{{ trigger.json.type == 'raw' and trigger.json.raw is match('AAB0[0-9A-F]+55$') }}"
        sequence:
          - action: esphome.${node}_send_rf_code_raw
            data:
              raw: "{{ trigger.json.raw }}"
`;
}
