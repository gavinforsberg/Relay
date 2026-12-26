'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'app', 'engine.js'), 'utf8');

// Isolate the classic script in a minimal browser environment. No live requests,
// global clock changes or allocations of full-size download bodies are needed.
function browser({ respond = () => ({}), loaded = false, timeout = false } = {}) {
  let clock = 100;
  const requests = [];
  const timers = new Map();
  const entries = new Map();
  const context = {
    AbortController, DOMException,
    performance: {
      now: () => clock,
      getEntriesByName: url => [entries.get(url)]
    },
    setTimeout(fn, ms) {
      timers.set(fn, ms);
      if (timeout && ms === 12000) queueMicrotask(fn);
      return fn;
    },
    clearTimeout(fn) { timers.delete(fn); },
    async fetch(url, options) {
      const endpoint = new URL(url);
      const up = options.method === 'POST';
      const size = up ? options.body.byteLength : Number(endpoint.searchParams.get('bytes'));
      const phase = up ? 'upload' : size ? 'download' : 'latency';
      const request = { url, options, size, phase };
      requests.push(request);
      const mock = respond(request, requests);
      if (mock.stall) {
        return new Promise((_, reject) => {
          options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
        });
      }
      if (loaded && size) {
        for (const [fn, ms] of [...timers]) {
          if (ms === 30) fn();
        }
      }
      const start = clock;
      const duration = mock.ms ?? (size ? size * 8 / 1e6 : 10);
      if (mock.timing) {
        entries.set(url, { requestStart: start, ...mock.timing(start) });
      }
      clock += up || !size ? duration : duration / 2;
      return {
        ok: !mock.status,
        status: mock.status || 200,
        headers: new Headers({ 'cf-meta-colo': 'ORD', ...mock.headers }),
        async arrayBuffer() {
          if (!up && size) clock += duration / 2;
          return { byteLength: mock.length ?? (up ? 0 : size) };
        }
      };
    }
  };
  vm.runInNewContext(source, context);
  return { run: context.SpeedEngine.run, requests, timers };
}

test('classic script and CommonJS expose the same runner', () => {
  const common = { module: { exports: {} } };
  vm.runInNewContext(source, common);
  assert.equal(typeof common.module.exports.run, 'function');
  assert.equal(common.SpeedEngine, common.module.exports);
});

for (const [mode, maxMB, probes] of [['quick', 20, 8], ['standard', 150, 16]]) {
  test(mode + ' stays within its payload budget and reports independent snapshots in order', async () => {
    const { run, requests, timers } = browser();
    const updates = [];
    const result = await run({ mode, onUpdate: state => updates.push(state) });
    assert.equal(result, updates.at(-1));
    assert.deepEqual([...new Set(updates.map(s => s.phase))],
      ['connecting', 'latency', 'download', 'upload', 'complete']);
    assert.equal(updates[0].samples.download.length, 0);
    assert.equal(updates[0].samples.latency.length, 0);
    assert.equal(updates[0].download, null);
    assert.equal(updates[0].progress, 0);
    assert.equal(result.progress, 1);
    assert.ok(updates.slice(0, -1).every(s => s.progress < 1));
    for (let i = 1; i < updates.length; i++) {
      assert.ok(updates[i].progress >= updates[i - 1].progress);
      assert.ok(updates[i].duration >= updates[i - 1].duration);
    }
    assert.equal(result.samples.latency.length, probes);
    assert.equal(result.server, 'ORD');
    assert.equal(result.downLatency, null);
    assert.equal(result.upLatency, null);
    assert.ok(Math.abs(result.download - 1000) < 1e-6);
    assert.ok(Math.abs(result.upload - 1000) < 1e-6);
    assert.equal(result.bytes, requests.reduce((sum, r) => sum + r.size, 0));
    assert.ok(result.bytes <= maxMB * 1e6 && result.bytes > (maxMB - 1) * 1e6);
    assert.equal(new Set(requests.map(r => r.url)).size, requests.length);
    for (const { url, options, phase } of requests) {
      const endpoint = new URL(url);
      assert.equal(endpoint.origin, 'https://speed.cloudflare.com');
      assert.equal(endpoint.pathname, phase === 'upload' ? '/__up' : '/__down');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.redirect, 'error');
      if (phase === 'download') assert.ok(Number(endpoint.searchParams.get('bytes')) <= 10e6, 'Download exceeds 10 MB');
    }
    assert.equal(timers.size, 0);
  });
}

test('warmup is excluded, jitter uses consecutive samples, speed uses interpolated p90', async () => {
  const idle = [400, 10, 20, 10, 20, 10, 20, 10, 20];
  let index = 0;
  const { run } = browser({
    respond({ phase, size }) {
      if (phase === 'latency') return { ms: idle.shift() };
      if (phase === 'download') return { ms: size * 8 / (++index * 10 * 1000) };
      return {};
    }
  });
  const result = await run({ mode: 'quick' });
  assert.equal(result.latency, 15);
  assert.equal(result.jitter, 10);
  assert.ok(Math.abs(result.download - 73) < 1e-6);
});

test('resource timing prefers final response headers and ignores browser overhead', async () => {
  const { run } = browser({
    respond: ({ size }) => ({
      ms: 100, headers: { 'cf-meta-colo': 'invalid' },
      timing: t => ({
        responseStart: t + 1,
        finalResponseHeadersStart: t + (size ? size * 8 / 500000 : 4),
        responseEnd: t + size * 8 / 400000
      })
    })
  });
  const result = await run({ mode: 'quick' });
  assert.equal(result.latency, 4);
  assert.ok(Math.abs(result.download - 400) < 1e-6);
  assert.ok(Math.abs(result.upload - 500) < 1e-6);
  assert.equal(result.server, null);
});

test('slow connections scale down the transfer sizes', async () => {
  const { run } = browser({ respond: ({ size }) => ({ ms: size ? size * 8 / 1000 : 10 }) });
  const result = await run();
  assert.ok(Math.abs(result.download - 1) < 1e-6);
  assert.ok(Math.abs(result.upload - 1) < 1e-6);
  assert.ok(result.bytes < 3e6);
  assert.ok(result.duration < 20);
});

test('loaded latency uses concurrent probes and tolerates missed ones', async () => {
  let active;
  const { run, timers } = browser({
    loaded: true,
    respond({ phase }) {
      if (phase !== 'latency') active = phase;
      else if (active === 'download') return { timing: t => ({ responseStart: t + 35 }) };
      else if (active === 'upload') return { status: 503 };
      return {};
    }
  });
  const result = await run({ mode: 'quick' });
  assert.equal(result.latency, 10);
  assert.equal(result.downLatency, 35);
  assert.equal(result.upLatency, null);
  assert.equal(timers.size, 0);
});

test('canceling before start or mid-transfer stops network and callbacks', async () => {
  const controller = new AbortController();
  const { run, requests, timers } = browser({
    respond({ phase }) {
      if (phase === 'download') {
        queueMicrotask(() => controller.abort());
        return { stall: true };
      }
      return {};
    }
  });
  const updates = [];
  const options = { signal: controller.signal, onUpdate: s => updates.push(s) };
  await assert.rejects(run(options), { name: 'AbortError' });
  assert.equal(requests.at(-1).phase, 'download');
  assert.equal(updates.at(-1).phase, 'download');
  assert.equal(timers.size, 0);
  const before = [requests.length, updates.length];
  await assert.rejects(run(options), { name: 'AbortError' });
  assert.deepEqual([requests.length, updates.length], before);
});

test('timeout aborts a stalled fetch and releases its timer', async () => {
  const { run, timers } = browser({ timeout: true, respond: () => ({ stall: true }) });
  await assert.rejects(run(), /timed out/);
  assert.equal(timers.size, 0);
});

test('HTTP failures, intercepts and bad payloads never produce a complete result', async () => {
  for (const [respond, message] of [
    [() => ({ status: 429 }), /rate limiting/],
    [() => ({ status: 503 }), /HTTP 503/],
    [() => ({ headers: { 'content-type': 'text/html' } }), /sign-in/],
    [() => { throw new TypeError('failed'); }, /reach Cloudflare/],
    [({ phase }) => phase === 'download' ? { length: 10 } : {}, /payload/],
    [({ phase }) => phase === 'upload' ? { status: 403 } : {}, /HTTP 403/]
  ]) {
    const { run, timers } = browser({ respond });
    let phase;
    await assert.rejects(run({ mode: 'quick', onUpdate: s => { phase = s.phase; } }), message);
    assert.notEqual(phase, 'complete');
    assert.equal(timers.size, 0);
  }
});
