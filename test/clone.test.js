import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCapture, parseGetprop, cloneDevice } from '../src/clone.js';

// Output as a real Pixel 4a printed it over wireless adb (trimmed).
const raw = {
  capturedAt: '2026-12-06T00:00:00Z',
  props: parseGetprop('[ro.product.model]: [Pixel 4a]\n[ro.product.device]: [sunfish]\n[ro.build.version.release]: [13]\n[ro.build.id]: [TQ3A.230805.001.S2]\n[persist.sys.timezone]: [Asia/Kolkata]'),
  wm: 'Physical size: 1080x2340\nPhysical density: 440',
  meminfo: 'MemTotal:        5738340 kB\nMemFree:          203196 kB',
  cpufreq: '1804800\n2208000',
  battery: 'Current Battery Service state:\n  AC powered: true\n  USB powered: false\n  Wireless powered: false\n  Max charging current: 3000000\n  Max charging voltage: 5000000\n  status: 2\n  health: 6\n  level: 97\n  voltage: 4349\n  temperature: 290',
  idle: '  mScreenOn=true\n  mCharging=true\n  mState=ACTIVE mLightState=ACTIVE',
  thermal: 'Thermal Status: 0\n\tTemperature{mValue=57.300003, mType=0, mName=cpu-0-0-usr, mStatus=0}',
  lowPower: '0', df: 'Filesystem Size Used Avail Use% Mounted on\n/dev/block/dm-41 110G 14G 96G 13% /data',
};

test('parseCapture reads adb output', () => {
  const s = parseCapture(raw);
  assert.equal(s.props['ro.product.device'], 'sunfish');
  assert.deepEqual(s.display, { w: 1080, h: 2340, density: 440 });
  assert.equal(s.ramGB, 5.5);
  assert.equal(s.battery.level, 97);
  assert.equal(s.battery.mV, 4349); // not the "Max charging voltage" line
  assert.equal(s.battery.charger, 'ac');
  assert.equal(s.battery.chargerW, 15);
  assert.equal(s.cpuTempC, 57.3);
});

test('cloned Pixel 4a boots in the captured state', () => {
  const d = cloneDevice(parseCapture(raw));
  assert.equal(d.os.state, 'on');
  assert.equal(d.exec('getprop ro.build.id'), 'TQ3A.230805.001.S2');
  assert.equal(d.exec('getprop ro.product.device'), 'sunfish');
  assert.match(d.exec('dumpsys battery'), /level: 97[\s\S]*status: 2|status: 2[\s\S]*level: 97/);
  d.run(1800);
  assert.ok(d.hw.battery.level > 0.97, 'keeps charging past 80% like the real phone');
});
