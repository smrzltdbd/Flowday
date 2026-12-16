import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyDeviceCapabilities, readDeviceCapabilities } from '../src/lib/deviceCapabilities.js';

test('device capability classifier selects reduced effects and blur for constrained devices', () => {
  const low = classifyDeviceCapabilities({
    width: 360, height: 760, deviceMemory: 2, hardwareConcurrency: 4,
  });
  assert.equal(low.performance, 'low');
  assert.equal(low.motion, 'reduced');
  assert.equal(low.blur, 11);
  assert.equal(low.deviceSize, 'phone');

  const balanced = classifyDeviceCapabilities({
    width: 390, height: 844, deviceMemory: 4, hardwareConcurrency: 8,
  });
  assert.equal(balanced.performance, 'balanced');
  assert.equal(balanced.motion, 'full');
  assert.equal(balanced.blur, 16);
});

test('device capability classifier respects reduced motion and tablet/landscape viewports', () => {
  const tablet = classifyDeviceCapabilities({ width: 1024, height: 768, hardwareConcurrency: 8, reducedMotion: true });
  assert.equal(tablet.deviceSize, 'tablet');
  assert.equal(tablet.orientation, 'landscape');
  assert.equal(tablet.motion, 'reduced');
  assert.equal(tablet.performance, 'high');
});

test('runtime capability reader tolerates missing browser metrics', () => {
  const fallback = readDeviceCapabilities(null, null);
  assert.equal(fallback.width, 390);
  assert.equal(fallback.height, 844);
  assert.equal(fallback.deviceSize, 'phone');

  const result = readDeviceCapabilities({
    innerWidth: 412,
    innerHeight: 915,
    matchMedia: () => ({ matches: true }),
  }, { deviceMemory: 3, hardwareConcurrency: 6, connection: { saveData: false } });
  assert.equal(result.width, 412);
  assert.equal(result.height, 915);
  assert.equal(result.performance, 'balanced');
  assert.equal(result.motion, 'reduced');
});
