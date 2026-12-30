// Cleans the microphone with RNNoise before it reaches the call.
// The call always gets the same output track, so switching on or off
// never needs replaceTrack() or a renegotiation.
const asset = f => new URL('./vendor/noise/' + f, import.meta.url).href;
const micOptions = suppress => ({ echoCancellation: true, autoGainControl: true, channelCount: 1, noiseSuppression: !suppress });

async function buildGraph() {
  const ctx = new AudioContext({ sampleRate: 48000 });
  try {
    ctx.resume().catch(() => {}); // called right after the click, which iOS and Safari require
    const lib = await import(asset('index.js'));
    const wasmBinary = await lib.loadRnnoise({ url: asset('rnnoise.wasm'), simdUrl: asset('rnnoise_simd.wasm') });
    if (!WebAssembly.validate(wasmBinary)) throw new Error('RNNoise .wasm file is missing or broken');
    await ctx.audioWorklet.addModule(asset('rnnoiseWorklet.js'));
    const rnnoise = new lib.RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary });
    const out = ctx.createMediaStreamDestination();
    out.channelCount = 1;
    return { ctx, rnnoise, out };
  } catch (e) {
    ctx.close();
    throw e;
  }
}

async function open({ video, suppress }) {
  const graph = buildGraph().catch(e => { console.warn('Noise suppression unavailable:', e); return null; });
  let raw;
  try {
    raw = await navigator.mediaDevices.getUserMedia({ audio: micOptions(suppress), video });
  } catch (e) {
    graph.then(g => g?.ctx.close());
    throw e;
  }
  let g = await graph, mic = raw.getAudioTracks()[0], source, on = suppress, closed = false, queue = Promise.resolve();

  const route = () => {
    source.disconnect();
    g.rnnoise.disconnect();
    if (on) source.connect(g.rnnoise).connect(g.out);
    else source.connect(g.out);
  };

  if (g) {
    try {
      // A suspended context would send silence, so give up on it if it won't start.
      await Promise.race([g.ctx.resume(), new Promise(r => setTimeout(r, 1500))]);
      if (g.ctx.state !== 'running') throw new Error('AudioContext did not start');
      source = g.ctx.createMediaStreamSource(new MediaStream([mic])); // throws in some browsers if rates differ
      route();
      g.rnnoise.onprocessorerror = () => { on = false; route(); };
      g.ctx.onstatechange = () => { if (!closed && g.ctx.state !== 'running') g.ctx.resume().catch(() => {}); };
    } catch (e) {
      console.warn('Noise suppression unavailable:', e);
      g.ctx.close();
      g = null;
    }
  }

  // Without RNNoise, fall back to the browser's own noise suppression.
  if (!g && suppress) {
    mic.stop();
    mic = (await navigator.mediaDevices.getUserMedia({ audio: micOptions(false) })).getAudioTracks()[0];
  }

  const stream = new MediaStream([g ? g.out.stream.getAudioTracks()[0] : mic, ...raw.getVideoTracks()]);

  // Browsers can't reliably change noiseSuppression on a live track, so reopen the mic.
  async function swap(next) {
    if (closed || next === on) return;
    const deviceId = mic.getSettings().deviceId;
    source.disconnect();
    mic.stop();
    let fresh;
    try {
      fresh = await navigator.mediaDevices.getUserMedia({ audio: { ...micOptions(next), deviceId } });
    } catch {
      fresh = await navigator.mediaDevices.getUserMedia({ audio: micOptions(next) });
    }
    mic = fresh.getAudioTracks()[0];
    if (closed) return mic.stop();
    source = g.ctx.createMediaStreamSource(fresh);
    on = next;
    route();
  }

  return {
    stream,
    available: !!g,
    set(next) {
      if (!g) return Promise.resolve();
      const run = queue.then(() => swap(next));
      queue = run.catch(() => {});
      return run;
    },
    close() {
      if (closed) return;
      closed = true;
      mic.stop();
      stream.getTracks().forEach(t => t.stop());
      if (g) { g.rnnoise.destroy(); g.ctx.close(); }
    }
  };
}

window.JamNoise = { open };
