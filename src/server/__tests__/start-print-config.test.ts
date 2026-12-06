/**
 * Every start-print (1020) leaves with a complete `config` block, and the heartbeat waits
 * as long as Elegoo's own client does before giving up on the printer.
 *
 * A config-less 1020 from the Moonraker upload left a CC2 on firmware 01.03.02.51 showing
 * Printing with nothing heating or moving, and its MQTT stopped answering. Elegoo's client
 * library always sends the block (start-print-config.ts cites where).
 *
 * The bridge half is driven through the injectable `connectFn`, as
 * `mqtt-registration.test.ts` does. No broker, no printer.
 */
import { EventEmitter } from 'events';
import type mqtt from 'mqtt';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MqttBridge, type MqttConnectFn } from '../mqtt-bridge.js';
import {
  defaultStartConfig,
  printLayoutFromGcode,
  withStartConfig,
} from '../start-print-config.js';

const logged = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn() }));
vi.mock('../logger.js', () => ({
  getLogger: () => ({ info: logged.info, warn: logged.warn, error: vi.fn(), debug: vi.fn() }),
}));

const SN = 'TESTSN';
const bridges: MqttBridge[] = [];
afterEach(() => {
  for (const b of bridges.splice(0)) b.disconnect();
  logged.info.mockClear();
  logged.warn.mockClear();
  vi.useRealTimers();
});

describe('withStartConfig', () => {
  it('adds the vendor defaults to a start that has no config', () => {
    expect(withStartConfig({ filename: 'fixture.gcode', storage_media: 'local' })).toEqual({
      filename: 'fixture.gcode',
      storage_media: 'local',
      config: {
        delay_video: false,
        printer_check: false,
        print_layout: 'A',
        bedlevel_force: false,
        slot_map: [],
      },
    });
  });

  it("keeps every key the caller sent, as the print dialog's choices", () => {
    const dialog = {
      delay_video: true,
      printer_check: true,
      print_layout: 'B',
      bedlevel_force: false,
      slot_map: [{ t: 0, canvas_id: 0, tray_id: 2 }],
    };
    expect(withStartConfig({ filename: 'f.gcode', config: dialog }).config).toEqual(dialog);
  });

  it('fills only the keys a partial config leaves out', () => {
    expect(withStartConfig({ filename: 'f.gcode', config: { print_layout: 'B' } }).config).toEqual({
      ...defaultStartConfig(),
      print_layout: 'B',
    });
  });

  it('replaces a config that is not an object, and never mutates its input', () => {
    const params = { filename: 'f.gcode', config: 'nope' };
    expect(withStartConfig(params).config).toEqual(defaultStartConfig());
    expect(params.config).toBe('nope');
    expect(withStartConfig({ config: [1] }).config).toEqual(defaultStartConfig());
  });
});

describe('printLayoutFromGcode', () => {
  const gcode = (bedLine: string | null) =>
    Buffer.from(
      [
        '; HEADER_BLOCK_START',
        'G28',
        'G1 X10 Y10',
        '; CONFIG_BLOCK_START',
        ...(bedLine === null ? [] : [bedLine]),
        '; CONFIG_BLOCK_END',
        '',
      ].join('\n'),
    );

  it('reads the textured plate as side A', () => {
    expect(printLayoutFromGcode(gcode('; curr_bed_type = Textured PEI Plate'))).toBe('A');
  });

  it('reads "Cool Plate" as side B, as ElegooSlicer does', () => {
    expect(printLayoutFromGcode(gcode('; curr_bed_type = Cool Plate'))).toBe('B');
  });

  it('reads any other plate as side A', () => {
    expect(printLayoutFromGcode(gcode('; curr_bed_type = High Temp Plate'))).toBe('A');
  });

  it('defaults to side A when the slicer wrote no plate', () => {
    expect(printLayoutFromGcode(gcode(null))).toBe('A');
  });

  it('finds the line at the end of a large file', () => {
    const body = Buffer.alloc(2 * 1024 * 1024, 'G1 X1\n');
    const tail = Buffer.from('\n; curr_bed_type = Cool Plate\n' + 'x'.repeat(20_000));
    expect(printLayoutFromGcode(Buffer.concat([body, tail]))).toBe('B');
  });
});

function bridgeWithClient() {
  const clients: EventEmitter[] = [];
  const publish = vi.fn();
  const connectFn: MqttConnectFn = () => {
    const c = new EventEmitter() as EventEmitter & Record<string, unknown>;
    c.subscribe = () => c;
    c.unsubscribe = () => c;
    c.publish = publish;
    c.end = () => c;
    clients.push(c);
    return c as unknown as mqtt.MqttClient;
  };
  const bridge = new MqttBridge('192.0.2.10', 'pw', SN, undefined, connectFn);
  bridges.push(bridge);
  bridge.connect();
  clients[0].emit('connect'); // known SN → the bridge registers at once
  const registration = publish.mock.calls.find(([topic]) => topic === `elegoo/${SN}/api_register`);
  const { client_id: clientId, request_id: requestId } = JSON.parse(registration![1] as string) as {
    client_id: string;
    request_id: string;
  };
  const register = () =>
    clients[0].emit(
      'message',
      `elegoo/${SN}/${requestId}/register_response`,
      Buffer.from(JSON.stringify({ error: 'ok' })),
    );
  const answer = (data: Record<string, unknown>) =>
    clients[clients.length - 1].emit(
      'message',
      `elegoo/${SN}/${clientId}/api_response`,
      Buffer.from(JSON.stringify(data)),
    );
  const sent = () =>
    publish.mock.calls
      .filter(([topic]) => String(topic).endsWith('/api_request'))
      .map(([, body]) => JSON.parse(body as string) as Record<string, unknown>);
  return { bridge, clients, publish, register, answer, sent };
}

describe('MqttBridge start-print', () => {
  it('publishes a config-less 1020 with the complete config', () => {
    const { bridge, sent } = bridgeWithClient();
    bridge.sendCommand(1020, { filename: 'fixture.gcode', storage_media: 'local' });
    const start = sent().find((m) => m.method === 1020);
    expect(start?.params).toEqual({
      filename: 'fixture.gcode',
      storage_media: 'local',
      config: defaultStartConfig(),
    });
  });

  it('leaves every other method exactly as given', () => {
    const { bridge, sent } = bridgeWithClient();
    bridge.sendCommand(1044, { storage_media: 'local' });
    expect(sent().find((m) => m.method === 1044)?.params).toEqual({ storage_media: 'local' });
  });

  it("logs the printer's answer to our start", () => {
    const { bridge, register, answer } = bridgeWithClient();
    register();
    bridge.sendCommand(1020, { filename: 'fixture.gcode', storage_media: 'local' });
    answer({ id: 4, method: 1020, result: { error_code: 0 } });
    const lines = logged.info.mock.calls.map(([m]) => String(m));
    expect(lines.some((l) => l.startsWith('Start print sent:') && l.includes('"config"'))).toBe(
      true,
    );
    expect(lines).toContain('Start print answered: error_code=0');
  });
});

describe('MqttBridge second start-print', () => {
  const starts = (sent: () => Record<string, unknown>[]) =>
    sent().filter((m) => m.method === 1020).length;

  it('drops a second start while the first is unanswered, as OrcaSlicer sent it', () => {
    vi.useFakeTimers();
    const { bridge, register, sent } = bridgeWithClient();
    register();
    expect(bridge.sendCommand(1020, { filename: 'fixture.gcode' })).not.toBeNull();
    expect(bridge.sendCommand(1020, { filename: 'fixture.gcode' })).toBeNull();
    expect(starts(sent)).toBe(1);
    expect(logged.warn.mock.calls.map(([m]) => String(m))).toContainEqual(
      expect.stringContaining('Dropped a second start-print'),
    );
  });

  it('drops a second start after the printer accepted the first', () => {
    vi.useFakeTimers();
    const { bridge, register, answer, sent } = bridgeWithClient();
    register();
    const id = bridge.sendCommand(1020, { filename: 'fixture.gcode' });
    answer({ id, method: 1020, result: { error_code: 0 } });
    vi.advanceTimersByTime(20_000);
    expect(bridge.sendCommand(1020, { filename: 'fixture.gcode' })).toBeNull();
    expect(starts(sent)).toBe(1);
  });

  it('lets a retry through once the printer refused the first', () => {
    vi.useFakeTimers();
    const { bridge, register, answer, sent } = bridgeWithClient();
    register();
    const id = bridge.sendCommand(1020, { filename: 'fixture.gcode' });
    answer({ id, method: 1020, result: { error_code: 1003 } });
    expect(bridge.sendCommand(1020, { filename: 'fixture.gcode' })).not.toBeNull();
    expect(starts(sent)).toBe(2);
  });

  it('lets the next start through after 30 s', () => {
    vi.useFakeTimers();
    const { bridge, register, answer, sent } = bridgeWithClient();
    register();
    const id = bridge.sendCommand(1020, { filename: 'fixture.gcode' });
    answer({ id, method: 1020, result: { error_code: 0 } });
    vi.advanceTimersByTime(30_000);
    answer({ type: 'PONG' });
    expect(bridge.sendCommand(1020, { filename: 'other.gcode' })).not.toBeNull();
    expect(starts(sent)).toBe(2);
  });
});

describe('MqttBridge heartbeat', () => {
  const connects = (clients: EventEmitter[]) => clients.length;

  it('pings every 10 s and keeps a session that answers', () => {
    vi.useFakeTimers();
    const { clients, register, answer, sent } = bridgeWithClient();
    register();
    for (let i = 0; i < 12; i++) {
      vi.advanceTimersByTime(10_000);
      answer({ type: 'PONG' });
    }
    expect(sent().filter((m) => m.type === 'PING').length).toBe(12);
    expect(connects(clients)).toBe(1);
  });

  it('does not reconnect for a printer that is silent for under 65 s', () => {
    vi.useFakeTimers();
    const { clients, register } = bridgeWithClient();
    register();
    vi.advanceTimersByTime(60_000);
    expect(connects(clients)).toBe(1);
    expect(logged.warn.mock.calls.map(([m]) => String(m))).not.toContainEqual(
      expect.stringContaining('Heartbeat timeout'),
    );
  });

  it('reconnects once the printer has been silent for 65 s', () => {
    vi.useFakeTimers();
    const { clients, register } = bridgeWithClient();
    register();
    vi.advanceTimersByTime(70_000);
    expect(logged.warn.mock.calls.map(([m]) => String(m))).toContainEqual(
      expect.stringContaining('Heartbeat timeout'),
    );
    vi.advanceTimersByTime(5_000); // the reconnect delay
    expect(connects(clients)).toBe(2);
  });
});

describe('MqttBridge registration diagnostics', () => {
  it('does not count its own echoed registration as the printer speaking', () => {
    vi.useFakeTimers();
    const { clients, publish } = bridgeWithClient();
    const [topic, body] = publish.mock.calls.find(([t]) => t === `elegoo/${SN}/api_register`)!;
    clients[0].emit('message', topic, Buffer.from(body as string)); // the broker's echo
    vi.advanceTimersByTime(31_000);
    expect(logged.warn.mock.calls.map(([m]) => String(m))).toContainEqual(
      expect.stringContaining('the printer has been silent'),
    );
  });

  it('says when our own registration is answered with something other than ok or code 3', () => {
    const { clients, publish } = bridgeWithClient();
    const reg = publish.mock.calls.find(([t]) => t === `elegoo/${SN}/api_register`)!;
    const { request_id } = JSON.parse(reg[1] as string) as { request_id: string };
    clients[0].emit(
      'message',
      `elegoo/${SN}/${request_id}/register_response`,
      Buffer.from(JSON.stringify({ error: 'busy', code: 7 })),
    );
    expect(logged.warn.mock.calls.map(([m]) => String(m))).toContainEqual(
      'Registration not accepted (error=busy, code=7)',
    );
  });
});
