// @vitest-environment jsdom
/**
 * System Info in the service-status dropdown redraws when anything it shows changes.
 *
 * It used to redraw only when the serial or the OTA version changed. A tab left open
 * while the printer moved to a new DHCP address went on showing the old IP, through
 * service restarts and reconnects that each delivered the new one, until the page was
 * reloaded. Conventions as in `service-status-dom.test.ts`.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import type { PrinterState } from '../printer-state';
import type { PrinterAttributes } from '../types';
import { renderSystemInfo } from '../ui/service-status';

const ATTRS: PrinterAttributes = {
  hostname: 'Centauri Carbon 2',
  machine_model: 'Centauri Carbon 2',
  sn: 'TESTSN',
  ip: '192.0.2.45',
  protocol_version: '1.0.0',
  hardware_version: '',
  software_version: { ota_version: '01.03.02.51', mcu_version: '00.00.00.00', soc_version: '' },
};

const render = (over: Partial<PrinterAttributes>) =>
  renderSystemInfo({ attributes: { ...ATTRS, ...over } } as unknown as PrinterState);

function mountPanel() {
  document.body.innerHTML = '<div id="system-info"></div>';
  return document.querySelector('#system-info') as HTMLElement;
}

const row = (panel: HTMLElement, label: string) =>
  [...panel.querySelectorAll('.svc-item')]
    .find((item) => item.querySelector('.svc-label')?.textContent === label)
    ?.querySelector('.svc-value')?.textContent;

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('System Info', () => {
  it('shows the new IP when the printer reports one with the same serial and firmware', () => {
    const panel = mountPanel();
    render({ ip: '192.0.2.45' });
    expect(row(panel, 'IP')).toBe('192.0.2.45');

    render({ ip: '192.0.2.46' });
    expect(row(panel, 'IP')).toBe('192.0.2.46');
  });

  it('redraws a change to any other row too', () => {
    const panel = mountPanel();
    render({ hostname: 'before' });
    render({ hostname: 'after' });
    expect(row(panel, 'Hostname')).toBe('after');
  });

  it('leaves the markup alone when nothing it shows changed', () => {
    const panel = mountPanel();
    render({ ip: '192.0.2.50' });
    const list = panel.firstElementChild;
    render({ ip: '192.0.2.50' });
    expect(panel.firstElementChild).toBe(list);
  });

  it('fills a freshly mounted panel even when the content is unchanged', () => {
    mountPanel();
    render({ ip: '192.0.2.60' });
    const fresh = mountPanel();
    render({ ip: '192.0.2.60' });
    expect(row(fresh, 'IP')).toBe('192.0.2.60');
  });
});
