(function (root) {
  'use strict';

  const origin = 'https://speed.cloudflare.com';
  // Decimal kB. Even at full ramp the profiles leave 200 kB for small replies.
  const profiles = {
    quick: {
      probes: 8, targetMs: 450, phaseMs: 5000,
      download: [50, 100, 250, 500, 1000, 2000, 4000, 4000],
      upload:   [50, 100, 250, 500, 1000, 2000, 2000, 2000]
    },
    standard: {
      probes: 16, targetMs: 700, phaseMs: 9000,
      // Keep downloads at or below 10 MB. Cloudflare rejects some larger sizes with HTTP 403.
      download: [100, 100, 200, 500, 1000, 2000, 6000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000],
      upload:   [100, 100, 200, 500, 1000, 2000, 4000, 8000, 8000, 12000, 12000, 12000]
    }
  };

  function percentile(values, fraction) {
    if (!values.length) return null;
    const sorted = values.slice().sort((a, b) => a - b);
    const pos = (sorted.length - 1) * fraction;
    const low = Math.floor(pos);
    return sorted[low] + (sorted[Math.ceil(pos)] - sorted[low]) * (pos - low);
  }

  function jitter(values) {
    if (values.length < 2) return null;
    let delta = 0;
    for (let i = 1; i < values.length; i++) delta += Math.abs(values[i] - values[i - 1]);
    return delta / (values.length - 1);
  }

  function checkAbort(signal) {
    if (signal?.aborted) throw new DOMException('Test canceled.', 'AbortError');
  }

  function serverCode(value) {
    return /^[A-Z]{3}$/.test(value) ? value : null;
  }

  // Use browser resource timings when exposed. Fall back to monotonic wall time
  // if the webview hides cross-origin timings or its resource buffer is full.
  function elapsed(url, started, headersAt, finished, phase) {
    const timing = performance.getEntriesByName?.(url, 'resource')[0];
    const download = phase === 'download';
    if (timing?.requestStart > 0) {
      const end = download ? timing.responseEnd : timing.finalResponseHeadersStart || timing.responseStart;
      if (end > timing.requestStart) return end - timing.requestStart;
    }
    return (download ? finished : headersAt) - started;
  }

  async function run({ mode = 'standard', signal, onUpdate = () => {}, onNetwork = () => {} } = {}) {
    if (mode !== 'standard' && mode !== 'quick') throw new RangeError('Unknown test mode.');
    checkAbort(signal);
    const profile = profiles[mode];
    const start = performance.now();
    const prefix = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    let seq = 0;
    const samples = { latency: [], download: [], upload: [] };
    const state = {
      download: null, upload: null, latency: null, jitter: null,
      downLatency: null, upLatency: null, server: null, bytes: 0
    };

    function update(phase, progress) {
      checkAbort(signal);
      const snapshot = {
        ...state, phase, progress, duration: (performance.now() - start) / 1000,
        samples: {
          latency: samples.latency.slice(),
          download: samples.download.slice(),
          upload: samples.upload.slice()
        }
      };
      onUpdate(snapshot);
      return snapshot;
    }

    async function request(phase, size = 0, timeout = 12000) {
      checkAbort(signal);
      const upload = phase === 'upload';
      const path = upload ? '/__up?' : '/__down?bytes=' + size + '&';
      const url = origin + path + 'r=' + prefix + '-' + (++seq);
      const controller = new AbortController();
      const abort = () => controller.abort();
      const timer = setTimeout(abort, timeout);
      signal?.addEventListener('abort', abort, { once: true });

      try {
        const options = {
          method: upload ? 'POST' : 'GET', signal: controller.signal,
          cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer'
        };
        // No local files or identifying text are uploaded.
        if (upload) options.body = new Uint8Array(size);

        const sent = performance.now();
        const response = await fetch(url, options);
        const headersAt = performance.now();
        if (!response.ok) {
          if (response.status === 429) throw new Error('Cloudflare is rate limiting tests. Try again later.');
          throw new Error('Cloudflare returned HTTP ' + response.status + '. Try again later.');
        }
        const headers = response.headers;
        const limit = upload ? 8192 : size;
        if (/html/i.test(headers.get('content-type')) || Number(headers.get('content-length')) > limit) {
          throw new Error('Unexpected response from Cloudflare. Check for a Wi-Fi sign-in page.');
        }
        const data = await response.arrayBuffer();
        const finished = performance.now();
        checkAbort(signal);
        if (data.byteLength > limit || (!upload && data.byteLength !== size)) {
          throw new Error('Cloudflare returned an incomplete or unexpected test payload. Try again.');
        }
        if (!state.server) state.server = serverCode(headers.get('cf-meta-colo')) || serverCode(headers.get('colo'));
        const ms = elapsed(url, sent, headersAt, finished, phase);
        onNetwork({ip:headers.get('cf-meta-ip'), city:headers.get('cf-meta-city'), country:headers.get('cf-meta-country')});
        if (!(ms > 0)) throw new Error('Unable to time the test request. Try again.');
        return ms;
      } catch (error) {
        checkAbort(signal);
        if (controller.signal.aborted) throw new Error('The test timed out. Check your connection and try again.');
        controller.abort();
        if (error.name === 'TypeError') {
          throw new Error('Could not reach Cloudflare. Check your internet connection and try again.');
        }
        throw error;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      }
    }

    async function bandwidth(phase, from, to) {
      const plan = profile[phase];
      const field = phase === 'download' ? 'downLatency' : 'upLatency';
      const loaded = [];
      const started = performance.now();
      let maxSize = Infinity;
      update(phase, from);

      for (let i = 0; i < plan.length; i++) {
        const size = Math.min(plan[i] * 1000, maxSize);
        // Probe only while a transfer is in flight. Never turn a missed probe
        // into zero latency or a failed speed test.
        let probe;
        const timer = setTimeout(() => {
          probe = request('latency', 0, 2000).catch(() => null);
        }, Math.max(30, state.latency));

        let ms;
        try {
          ms = await request(phase, size);
        } finally {
          clearTimeout(timer);
          if (probe) {
            const rtt = await probe;
            if (rtt !== null) loaded.push(rtt);
          }
        }
        checkAbort(signal);
        state[field] = percentile(loaded, 0.5);
        state.bytes += size;
        samples[phase].push((size * 8) / (ms * 1000));
        state[phase] = percentile(samples[phase], 0.9);

        // Limit the next payload on slower links. Remove baseline latency only
        // for sizing, leaving the reported rate based on the full request.
        const transferMs = Math.max(ms / 5, ms - state.latency);
        maxSize = Math.max(10000, Math.floor(size * profile.targetMs / transferMs));
        const timeUsed = (performance.now() - started) / profile.phaseMs;
        const fraction = Math.min(0.99, Math.max((i + 1) / plan.length, timeUsed));
        update(phase, from + (to - from) * fraction);
        if (timeUsed >= 1 && i >= 2) break;
      }
    }

    update('connecting', 0);
    // Discard connection setup (DNS, TCP/QUIC and TLS) from the idle samples.
    await request('latency');
    const idleStart = performance.now();
    update('latency', 0.02);
    for (let i = 0; i < profile.probes; i++) {
      samples.latency.push(await request('latency', 0, 4000));
      state.latency = percentile(samples.latency, 0.5);
      state.jitter = jitter(samples.latency);
      update('latency', 0.02 + 0.18 * (i + 1) / profile.probes);
      if (i >= 2 && performance.now() - idleStart > profile.phaseMs) break;
    }
    await bandwidth('download', 0.2, 0.6);
    await bandwidth('upload', 0.6, 1);
    return update('complete', 1);
  }

  const api = Object.freeze({ run });
  root.SpeedEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
