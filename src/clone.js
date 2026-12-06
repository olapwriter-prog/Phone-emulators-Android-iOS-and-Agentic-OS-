// Clone a real Android phone into a simulator.
//
// captureFromAdb() reads a connected phone (USB or wireless adb) with read-only
// commands: getprop, wm, /proc/meminfo, cpufreq, dumpsys battery/deviceidle/
// thermalservice, df. It returns a plain JSON snapshot. cloneDevice() turns a
// snapshot into a Device whose spec, build props and live state (battery level,
// charger, temperature, Doze, battery saver) match the phone at capture time.
// The serial number is never stored in the snapshot.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Device } from './core/device.js';
import { DEVICES } from './devices/catalog.js';

const PROPS = [
  'ro.product.model', 'ro.product.manufacturer', 'ro.product.device', 'ro.hardware', 'ro.board.platform', 'ro.soc.model',
  'ro.build.version.release', 'ro.build.version.sdk', 'ro.build.id', 'ro.build.fingerprint', 'ro.build.version.security_patch',
  'ro.product.cpu.abi', 'ro.crypto.state', 'ro.sf.lcd_density', 'persist.sys.locale', 'persist.sys.timezone',
  'gsm.sim.operator.alpha', 'gsm.network.type',
];

export function findAdb() {
  const cands = [process.env.ADB, process.env.ANDROID_HOME && join(process.env.ANDROID_HOME, 'platform-tools/adb'),
    join(homedir(), 'Library/Android/sdk/platform-tools/adb'), join(homedir(), 'Android/Sdk/platform-tools/adb')].filter(Boolean);
  return cands.find(existsSync) || 'adb';
}

/** Devices adb can see, e.g. [{serial, model, wireless}] */
export function listAdbDevices(adb = findAdb()) {
  const out = execFileSync(adb, ['devices', '-l'], { encoding: 'utf8', timeout: 15000 });
  return out.split('\n').slice(1).filter(l => /\sdevice\s/.test(l)).map(l => ({
    serial: l.split(/\s+/)[0],
    model: (l.match(/model:(\S+)/) || [])[1]?.replace(/_/g, ' '),
    wireless: /_adb-tls-connect|:\d+$/.test(l.split(/\s+/)[0]),
  }));
}

function shell(adb, serial, cmd, timeout = 25000) {
  try { return execFileSync(adb, ['-s', serial, 'shell', cmd], { encoding: 'utf8', timeout }).trim(); }
  catch { return ''; } // one slow or refused query must not sink the whole capture
}

/** `getprop` with no argument prints "[key]: [value]" lines. */
export function parseGetprop(text) {
  return Object.fromEntries([...text.matchAll(/^\[([^\]]+)\]: \[(.*)\]$/gm)].map(m => [m[1], m[2]]));
}

const num = (re, s) => { const m = s.match(re); return m ? Number(m[1]) : null; };

/** Parse raw command output into a snapshot. Separated from adb so it can be tested. */
export function parseCapture(raw) {
  const p = raw.props;
  const cpuMax = (raw.cpufreq || '').split(/\s+/).map(Number).filter(Boolean);
  const temps = [...(raw.thermal || '').matchAll(/mValue=([\d.]+), mType=(\d+), mName=([^,]+)/g)].map(m => ({ c: +m[1], type: +m[2], name: m[3] }));
  const bat = raw.battery || '';
  const ac = /AC powered: true/.test(bat), usb = /USB powered: true/.test(bat), wl = /Wireless powered: true/.test(bat);
  const maxmA = num(/Max charging current: (\d+)/, bat), maxmV = num(/Max charging voltage: (\d+)/, bat);
  const df = (raw.df || '').split('\n').pop().split(/\s+/);
  return {
    capturedAt: raw.capturedAt || new Date().toISOString(),
    props: Object.fromEntries(Object.entries(p).filter(([, v]) => v !== '')),
    display: { w: num(/size: (\d+)x/, raw.wm || ''), h: num(/size: \d+x(\d+)/, raw.wm || ''), density: num(/density: (\d+)/, raw.wm || '') },
    ramGB: raw.meminfo ? Math.round(num(/MemTotal:\s+(\d+)/, raw.meminfo) / 1024 / 1024 * 10) / 10 : null,
    cpuMaxMHz: cpuMax.length ? cpuMax.map(k => Math.round(k / 1000)) : [],
    battery: {
      level: num(/^\s*level: (\d+)/m, bat), tempC: (num(/^\s*temperature: (\d+)/m, bat) ?? 250) / 10, mV: num(/^\s*voltage: (\d+)/m, bat),
      health: num(/^\s*health: (\d+)/m, bat), status: num(/^\s*status: (\d+)/m, bat),
      charger: wl ? 'wireless' : ac ? 'ac' : usb ? 'usb' : null,
      chargerW: maxmA && maxmV ? Math.round(maxmA / 1e6 * maxmV / 1e6) : null,
    },
    doze: (raw.idle || '').match(/mState=(\w+)/)?.[1] || null,
    screenOn: /mScreenOn=true/.test(raw.idle || ''),
    thermalStatus: num(/Thermal Status: (\d+)/, raw.thermal || ''),
    cpuTempC: Math.round(temps.filter(t => t.type === 0).reduce((m, t) => Math.max(m, t.c), 0) * 10) / 10 || null,
    batterySaver: (raw.lowPower || '').trim() === '1',
    storage: df.length >= 4 ? { size: df[1], used: df[2] } : null,
    userApps: raw.pkgs ? raw.pkgs.split('\n').filter(Boolean).length : null,
  };
}

/** Read a real phone over adb. Read-only. `serial` defaults to the only (or first wireless) device. */
export function captureFromAdb({ serial, adb = findAdb(), onStep = () => {} } = {}) {
  if (!serial) {
    const devs = listAdbDevices(adb);
    if (!devs.length) throw new Error('no adb device: pair it with "adb pair <ip:port>" then "adb connect <ip:port>" (Developer options → Wireless debugging)');
    serial = (devs.find(d => d.wireless) || devs[0]).serial;
  }
  onStep('build properties');
  const all = parseGetprop(shell(adb, serial, 'getprop', 60000));
  const props = Object.fromEntries(PROPS.map(k => [k, all[k] ?? '']));
  if (!props['ro.product.model']) throw new Error(`could not read ${serial}; is it authorised and awake?`);
  const raw = { props };
  for (const [key, cmd, label] of [
    ['wm', 'wm size; wm density', 'display'], ['meminfo', 'cat /proc/meminfo', 'memory'],
    ['cpufreq', 'cat /sys/devices/system/cpu/cpu*/cpufreq/cpuinfo_max_freq', 'cpu clusters'],
    ['battery', 'dumpsys battery', 'battery'], ['idle', 'dumpsys deviceidle | grep -E "mState=|mScreenOn="', 'doze'],
    ['thermal', 'dumpsys thermalservice', 'thermal'], ['lowPower', 'settings get global low_power', 'battery saver'],
    ['df', 'df -h /data', 'storage'], ['pkgs', 'pm list packages -3', 'apps'],
  ]) { onStep(label); raw[key] = shell(adb, serial, cmd); }
  return parseCapture(raw);
}

const CHARGER_FOR = { ac: 'usb-pd', usb: 'usb', wireless: 'wireless' };

/** Catalog spec for the snapshot's model, with the real props/display/RAM laid over it. */
export function specFromSnapshot(snap) {
  const model = snap.props['ro.product.model'];
  const base = DEVICES.find(d => d.name === model) || DEVICES.find(d => d.props?.['ro.product.device'] === snap.props['ro.product.device']);
  if (!base) throw new Error(`${model} is not in the catalog yet; add a line to src/devices/catalog.js (snapshot props can fill it in)`);
  const d = snap.display || {};
  return {
    ...base,
    name: `${base.name} (clone)`,
    osVersion: snap.props['ro.build.version.release'] || base.osVersion,
    ramGB: snap.ramGB ? Math.round(snap.ramGB) || base.ramGB : base.ramGB,
    display: d.w ? { ...base.display, w: d.w, h: d.h } : base.display,
    props: { ...(base.props || {}), ...snap.props },
    clone: { capturedAt: snap.capturedAt, carrier: snap.props['gsm.sim.operator.alpha'], timezone: snap.props['persist.sys.timezone'], storage: snap.storage, userApps: snap.userApps, batteryHealth: snap.battery?.health },
  };
}

/** A booted Device in the state the phone was in when captured. */
export function cloneDevice(snap, opts = {}) {
  const spec = specFromSnapshot(snap);
  const b = snap.battery || {};
  const dev = new Device(spec, { ...opts, battery: b.level != null ? b.level / 100 : undefined, env: { ambientC: Math.min(b.tempC ?? 22, 30), ...(opts.env || {}) } });
  if (b.charger) dev.plug({ kind: CHARGER_FOR[b.charger], watts: b.chargerW || spec.charge.wiredW });
  if (opts.boot !== false) {
    dev.os.boot();
    dev.runUntil(x => x.os.state !== 'booting', 300, 0.25);
    applyCapturedState(dev, snap);
  }
  return dev;
}

/** After boot: restore readings that boot changes, and settings the phone had on. */
export function applyCapturedState(dev, snap) {
  const b = snap.battery || {};
  if (b.tempC) dev.hw.thermal.tempC = b.tempC; // boot warms it; restore the captured reading
  const st = dev.os.settings || {};
  if (snap.batterySaver && 'lowPower' in st) st.lowPower = true;
  // charging (status 2) above 80% means Adaptive Charging isn't holding it there
  if (b.status === 2 && b.level > 80 && 'chargeLimit' in st) st.chargeLimit = 1;
  dev.tick(0.25); // let the battery pick up the new charge policy
  if (b.tempC) dev.hw.thermal.tempC = b.tempC;
}
