// DOM doubles exercise local page behavior; no photos or model predictions here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');
const source = readFileSync(resolve(__dirname, '../app/static/image-test.js'), 'utf8');

function page({ objects = [], error, valid = true, type = 'image/png', size = 100 } = {}) {
  const nodes = {};
  const drawn = [];
  let calls = 0;
  let closed = false;
  function node(id = '') {
    const value = { hidden: id === 'results', disabled: false, textContent: '', dataset: {},
      children: [], listeners: {}, width: 0, height: 0,
      addEventListener(event, handler) { this.listeners[event] = handler; },
      replaceChildren() { this.children = []; },
      appendChild(child) { this.children.push(child); },
      reportValidity() { return valid; },
      getContext() { return {
        drawImage() { drawn.push(id); }, strokeRect(...box) { drawn.push(box); },
        measureText(text) { return { width: text.length * 8 }; },
        fillRect() {}, fillText() {},
      }; },
    };
    return value;
  }
  for (const id of ['test-form', 'image-file', 'run', 'status', 'results', 'original',
                    'annotated', 'objects', 'summary', 'notice']) nodes[id] = node(id);
  nodes['image-file'].files = [{ type, size }];
  const context = vm.createContext({
    document: {
      getElementById(id) { return nodes[id]; }, createElement() { return node(); },
      documentElement: { dataset: { maxUploadBytes: '1024', maxImagePixels: '10000' } },
    },
    FormData: class { append() {} },
    createImageBitmap: async () => ({ width: 80, height: 60, close() { closed = true; } }),
    fetch: async (url) => {
      calls += 1;
      assert.equal(url, '/api/v1/detect/image');
      return { ok: !error, status: error ? 503 : 200, json: async () => error
        ? { detail: { message: error } }
        : { image_width: 80, image_height: 60, inference_duration_ms: 10, objects,
            safety_notice: 'Raw predictions only' } };
    },
  });
  vm.runInContext(source, context);
  return { nodes, drawn, calls: () => calls, closed: () => closed,
    submit: () => nodes['test-form'].listeners.submit({ preventDefault() {} }),
    change: () => nodes['image-file'].listeners.change(),
  };
}

test('successful run renders original, exact returned boxes and prediction table with one upload', async () => {
  const app = page({ objects: [{ class_name: 'no_mask', class_id: 3, confidence: 0.9,
    bounding_box: { x1: 1, y1: 2, x2: 30, y2: 40 } }] });
  await app.submit();
  assert.equal(app.calls(), 1);
  assert.equal(app.nodes.results.hidden, false);
  assert.equal(app.nodes.original.width, 80);
  assert.equal(app.nodes.annotated.height, 60);
  assert.ok(app.drawn.includes('original') && app.drawn.includes('annotated'));
  assert.deepEqual(Array.from(app.drawn.find(Array.isArray)), [1, 2, 29, 38]);
  assert.equal(app.nodes.objects.children[0].children[0].textContent, 'no_mask');
  assert.equal(app.nodes.objects.children[0].children[2].textContent, '90.0% (0.9000)');
  assert.equal(app.closed(), true);
  assert.equal(app.nodes.run.disabled, false);
});

test('empty predictions show no safety conclusion and image selection clears prior results', async () => {
  const app = page();
  await app.submit();
  assert.equal(app.nodes.results.hidden, false);
  assert.match(app.nodes.status.textContent, /not evidence of compliance or missing PPE/);
  app.change();
  assert.equal(app.nodes.results.hidden, true);
  assert.equal(app.nodes.original.width, 0);
});

test('permission, file type and byte limit validation prevent uploading', async () => {
  for (const options of [{ valid: false }, { type: 'text/plain' }, { size: 1025 }, { size: 0 }]) {
    const app = page(options);
    await app.submit();
    assert.equal(app.calls(), 0);
    assert.equal(app.nodes.results.hidden, true);
  }
});

test('model error is shown without stale results and controls are restored', async () => {
  const app = page({ error: 'Local YOLO model is missing' });
  await app.submit();
  assert.equal(app.nodes.results.hidden, true);
  assert.equal(app.nodes.status.textContent, 'Local YOLO model is missing');
  assert.equal(app.nodes.status.dataset.error, 'true');
  assert.equal(app.nodes.run.disabled, false);
  assert.equal(app.nodes['image-file'].disabled, false);
  assert.equal(app.closed(), true);
});

test('model strings render as text rather than HTML', async () => {
  const app = page({ objects: [{ class_name: '<img onerror=alert(1)>', class_id: 0,
    confidence: 0.9, bounding_box: { x1: 1, y1: 2, x2: 3, y2: 4 } }] });
  await app.submit();
  assert.equal(app.nodes.objects.children[0].children[0].textContent, '<img onerror=alert(1)>');
});
