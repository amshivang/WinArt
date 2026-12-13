// Synthesized ambient sound: wind and rain are filtered looping noise
// generated with WebAudio — no audio files, no network. The AudioContext
// is created lazily on a user gesture (the panel toggle), and a mode
// restored from settings is only remembered until the user interacts,
// which keeps browser autoplay rules satisfied.

export const AMBIENT_MODES = ['off', 'wind', 'rain'];

export function isValidAmbientMode(mode) {
  return AMBIENT_MODES.includes(mode);
}

function noiseBuffer(ctx, seconds = 2) {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

export function createAmbientController() {
  let ctx = null;
  let source = null;
  let gainNode = null;
  let filterNode = null;
  let lfo = null;
  let mode = 'off';
  let desired = 'off';
  let interacted = false;

  function stopNodes() {
    for (const node of [lfo, source]) {
      try { node?.stop?.(); } catch { /* already stopped */ }
      try { node?.disconnect?.(); } catch { /* ignore */ }
    }
    lfo = source = null;
    try { filterNode?.disconnect?.(); } catch { /* ignore */ }
    try { gainNode?.disconnect?.(); } catch { /* ignore */ }
    filterNode = gainNode = null;
  }

  function start(requested) {
    const AC = typeof window !== 'undefined'
      ? window.AudioContext || window.webkitAudioContext : null;
    if (!AC || requested === 'off') return false;
    try {
      ctx ??= new AC();
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      stopNodes();
      source = ctx.createBufferSource();
      source.buffer = noiseBuffer(ctx);
      source.loop = true;
      filterNode = ctx.createBiquadFilter();
      gainNode = ctx.createGain();
      gainNode.gain.value = 0;
      if (requested === 'wind') {
        filterNode.type = 'lowpass';
        filterNode.frequency.value = 380;
        filterNode.Q.value = .6;
        // Slow swell: an LFO rides the filter and the gain.
        lfo = ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = .07;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 140;
        lfo.connect(lfoGain).connect(filterNode.frequency);
        lfo.start();
        gainNode.gain.linearRampToValueAtTime(.14, ctx.currentTime + .8);
      } else {
        filterNode.type = 'bandpass';
        filterNode.frequency.value = 1800;
        filterNode.Q.value = .45;
        lfo = ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = .13;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 350;
        lfo.connect(lfoGain).connect(filterNode.frequency);
        lfo.start();
        gainNode.gain.linearRampToValueAtTime(.075, ctx.currentTime + .8);
      }
      source.connect(filterNode).connect(gainNode).connect(ctx.destination);
      source.start();
      mode = requested;
      return true;
    } catch {
      mode = 'off';
      return false;
    }
  }

  return {
    // fromUser=false (settings sync on load) only remembers the mode;
    // the context is created when the user actually toggles it.
    setMode(next, { fromUser = false } = {}) {
      const requested = isValidAmbientMode(next) ? next : 'off';
      desired = requested;
      if (fromUser) interacted = true;
      // Already playing the requested mode: just make sure the context
      // is running (e.g. after a suspend on hide) — never restart it.
      if (requested !== 'off' && requested === mode && source) {
        if (ctx?.state === 'suspended') void ctx.resume().catch(() => {});
        return mode;
      }
      if (requested === 'off') {
        if (gainNode && ctx) {
          try { gainNode.gain.linearRampToValueAtTime(0, ctx.currentTime + .25); } catch { /* ignore */ }
          const stale = { source, lfo };
          setTimeout(() => {
            if (source === stale.source && mode === 'off') stopNodes();
          }, 350);
        } else stopNodes();
        mode = 'off';
        return mode;
      }
      if (!interacted) return desired;
      return start(requested) ? mode : 'off';
    },
    getMode: () => mode,
    getDesiredMode: () => desired,
    // A real user gesture anywhere in the panel: a mode restored from
    // settings may now start. No-op when nothing is desired, and the
    // setMode guard above prevents restarting a mode already playing.
    unlock() {
      interacted = true;
      if (desired === 'off') return mode;
      if (desired === mode && source) {
        if (ctx?.state === 'suspended') void ctx.resume().catch(() => {});
        return mode;
      }
      return start(desired) ? mode : 'off';
    },
    resume() {
      if (!interacted || desired === 'off') return mode;
      if (desired === mode && source) {
        if (ctx?.state === 'suspended') void ctx.resume().catch(() => {});
        return mode;
      }
      return start(desired) ? mode : 'off';
    },
    // Mute without forgetting the desired mode: used when the flyout
    // closes or the document is hidden. resume()/unlock() brings it back.
    suspend() {
      if (ctx?.state === 'running') void ctx.suspend().catch(() => {});
    },
    stop() {
      desired = 'off';
      mode = 'off';
      stopNodes();
    },
  };
}
