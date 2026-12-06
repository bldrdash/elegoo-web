/**
 * The `config` block of method 1020 (start print).
 *
 * Elegoo's own client library always sends it, with all five keys, on every start: see
 * `src/lan/adapters/elegoo_fdm_cc2/elegoo_fdm_cc2_message_adapter.cpp` (the START_PRINT
 * case) and the defaults in `include/types/printer.h` (`StartPrintParams`) in
 * https://github.com/elegooofficial/elegoo-link, the library ElegooSlicer drives the CC2
 * through. This service's own print dialog sends it too. Every other way this service
 * starts a print (the Moonraker upload with `print=true`, Moonraker and OctoPrint
 * print/start, the MCP `start_print` tool, the print queue without a dialog config) used
 * to send only `{ filename, storage_media }`.
 *
 * Observed 2026-12-05 on firmware 01.03.02.51: a config-less 1020 from the Moonraker upload
 * put the printer into Printing with no heating and no motion, its MQTT stopped answering
 * (heartbeat and registration both), and Stop on the panel froze the screen. Every print the
 * same machine had started through ElegooSlicer carried the block. (A config-less start
 * was reported to work on 02.01.00.00 in #94, so newer firmware may tolerate it; sending
 * the block costs nothing on either.)
 *
 * So `MqttBridge.sendCommand` passes every 1020 through `withStartConfig`, which fills the
 * keys a caller left out with the vendor library's defaults. A key the caller did send
 * is never overwritten, so the dialog's choices go out exactly as before.
 */

/** Plate side: "A" is the textured (high-temperature) side, "B" the smooth (cool) side. */
export type PrintLayout = 'A' | 'B';

export interface StartPrintConfig {
  delay_video: boolean;
  printer_check: boolean;
  print_layout: PrintLayout;
  bedlevel_force: boolean;
  slot_map: Array<{ t: number; canvas_id: number; tray_id: number }>;
}

/** elegoo-link's `StartPrintParams` defaults: no timelapse, no levelling, side A, no trays. */
export function defaultStartConfig(): StartPrintConfig {
  return {
    delay_video: false,
    printer_check: false,
    print_layout: 'A',
    bedlevel_force: false,
    slot_map: [],
  };
}

/**
 * 1020 params with a complete `config`: the defaults, overlaid with whatever the caller
 * sent. A `config` that is not a plain object is replaced. Everything outside `config` is
 * returned unchanged, and the input is not mutated.
 */
export function withStartConfig(params: Record<string, unknown>): Record<string, unknown> {
  const given = params.config;
  const config =
    given && typeof given === 'object' && !Array.isArray(given)
      ? { ...defaultStartConfig(), ...(given as Record<string, unknown>) }
      : defaultStartConfig();
  return { ...params, config };
}

/** How far from the end of a G-code file the slicer's config block is searched for. */
const GCODE_TAIL_BYTES = 128 * 1024;

/**
 * The plate side a G-code file was sliced for, read from the `; curr_bed_type = …` line
 * that OrcaSlicer and ElegooSlicer write in the config block at the end of the file
 * (17–24 KB from the end in the files measured). ElegooSlicer maps only "Cool Plate"
 * (its `btPC`) to the smooth side and every other plate to the textured side
 * (`src/slic3r/Utils/PrintHost.cpp` in elegooofficial/ElegooSlicer); this does the same.
 * No such line, as from another slicer, gives the vendor default "A".
 */
export function printLayoutFromGcode(gcode: Buffer): PrintLayout {
  const tail = gcode.subarray(Math.max(0, gcode.length - GCODE_TAIL_BYTES)).toString('utf-8');
  const match = /^;\s*curr_bed_type\s*=\s*(.+?)\s*$/m.exec(tail);
  return match?.[1] === 'Cool Plate' ? 'B' : 'A';
}
