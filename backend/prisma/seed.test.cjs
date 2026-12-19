const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_CONFIG, validateConfig, assertDedicatedDatabase, minutes, seed } = require('../dist-seed/seed.js');

const config = () => structuredClone(DEFAULT_CONFIG);

test('defaults specify six rooms, five PPE types, two shifts and a three-second window', () => {
  const result = validateConfig(config());
  assert.equal(Object.keys(result.requiredPpeByRoom).length, 6);
  assert.ok(Object.values(result.requiredPpeByRoom).every((types) => types.length === 5));
  assert.equal(Object.keys(result.shifts).length, 2);
  assert.equal(result.violationConfirmationMs, 3000);
  assert.equal(minutes(result.shifts.SECOND.end), 0);
});

test('database guard rejects missing confirmation and unrelated database names', () => {
  assert.throws(() => assertDedicatedDatabase({ DATABASE_URL: 'postgresql://user:secret@localhost/safevision_dev' }));
  assert.throws(() => assertDedicatedDatabase({ SAFEVISION_DATABASE_CONFIRMED: 'true', DATABASE_URL: 'postgresql://user:secret@localhost/unrelated' }));
  assert.throws(() => assertDedicatedDatabase({ SAFEVISION_DATABASE_CONFIRMED: 'true', DATABASE_URL: 'not-a-url' }));
  assert.doesNotThrow(() => assertDedicatedDatabase({ SAFEVISION_DATABASE_CONFIRMED: 'true', DATABASE_URL: 'postgresql://user:secret@localhost/safevision_test' }));
});

test('invalid configuration is rejected before any database access', () => {
  const badConfigs = [
    (c) => { c.violationConfirmationMs = 0; },
    (c) => { c.violationConfirmationMs = 1.5; },
    (c) => { c.timezone = 'Unknown/Zone'; },
    (c) => { c.shifts.FIRST.start = '24:00'; },
    (c) => { c.shifts.FIRST.end = c.shifts.FIRST.start; },
    (c) => { delete c.requiredPpeByRoom.PACKAGING; },
    (c) => { c.requiredPpeByRoom.PACKAGING = ['MASK', 'MASK']; },
    (c) => { c.requiredPpeByRoom.PACKAGING = ['NOT_PPE']; },
    (c) => { c.factoryName = ''; },
    (c) => { c.extra = true; },
  ];
  for (const mutate of badConfigs) {
    const invalid = config();
    mutate(invalid);
    assert.throws(() => validateConfig(invalid));
  }
});

test('per-room requirements and overnight shift times are configurable', () => {
  const customized = config();
  customized.requiredPpeByRoom.COLD_STORAGE = ['PROTECTIVE_COAT', 'SAFETY_FOOTWEAR'];
  customized.shifts.SECOND = { name: 'Night', start: '22:00', end: '06:00' };
  const result = validateConfig(customized);
  assert.equal(result.requiredPpeByRoom.COLD_STORAGE.length, 2);
  assert.equal(minutes(result.shifts.SECOND.start), 1320);
  assert.equal(minutes(result.shifts.SECOND.end), 360);
});

test('seed upserts are repeatable and preserve existing operator settings', async () => {
  // In-memory repository double checks seed behavior only, not PostgreSQL constraints.
  const stores = {};
  const tx = {};
  for (const model of ['factory', 'pPEType', 'room', 'camera', 'roomPPERequirement', 'shift']) {
    const store = new Map();
    stores[model] = store;
    tx[model] = { upsert: async ({ where, create, update }) => {
      const key = JSON.stringify(where);
      if (!store.has(key)) store.set(key, { id: `${model}-${store.size}`, ...create });
      else Object.assign(store.get(key), update);
      return store.get(key);
    } };
  }
  const fake = { $transaction: async (callback, options) => {
    assert.equal(options.isolationLevel, 'Serializable');
    return callback(tx);
  } };
  await seed(fake, validateConfig(config()));
  assert.deepEqual(Object.fromEntries(Object.entries(stores).map(([name, rows]) => [name, rows.size])), {
    factory: 1, pPEType: 5, room: 6, camera: 24, roomPPERequirement: 30, shift: 2,
  });
  assert.ok([...stores.camera.values()].every((camera) => camera.connectivityStatus === 'DISCONNECTED'));
  const camera = stores.camera.values().next().value;
  camera.connectivityStatus = 'CONNECTED';
  camera.name = 'Operator camera name';
  const requirement = stores.roomPPERequirement.values().next().value;
  requirement.isRequired = false;
  const shift = stores.shift.values().next().value;
  shift.startMinute = 420;
  await seed(fake, validateConfig(config()));
  assert.equal(stores.camera.size, 24);
  assert.equal(stores.roomPPERequirement.size, 30);
  assert.equal(camera.connectivityStatus, 'CONNECTED');
  assert.equal(camera.name, 'Operator camera name');
  assert.equal(requirement.isRequired, false);
  assert.equal(shift.startMinute, 420);
});
