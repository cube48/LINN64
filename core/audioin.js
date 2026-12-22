/* AUDIO IN: one sound input shared by the games that listen (Bands, Dream).
 *
 * The source is another browser tab (getDisplayMedia with tab audio) or a microphone / line input of the
 * computer (getUserMedia). Either way the browser asks the user, and both need a click or key press on the page.
 * The sound only goes to analysers, never to the speakers (no feedback from a microphone, and a tab plays itself).
 *   AudioIn.analyser  large FFT (8192), for fine frequency bands (Bands)
 *   AudioIn.fast      small FFT (1024, about 21 ms), for quick changes such as beats (Dream)
 *   AudioIn.version   changes with every new source (to rebuild bin tables)
 *   AudioIn.on(fn)    called when the source starts, stops or the device list changes
 */
'use strict';
const AudioIn = (() => {
  const listeners = new Set();
  const notify = () => listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
  const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  const st = {
    ctx: null, stream: null, src: null, analyser: null, fast: null,
    kind: null, name: '', deviceId: null, error: null, version: 0, mics: [],
  };

  function context() {
    if (!st.ctx) st.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (st.ctx.state === 'suspended') st.ctx.resume().catch(() => {});
    return st.ctx;
  }
  function connect(stream, kind, name, deviceId = null) {
    stop(true);
    const ctx = context();
    const big = ctx.createAnalyser();
    big.fftSize = 8192; big.smoothingTimeConstant = 0; big.minDecibels = -140; big.maxDecibels = 0;
    const fast = ctx.createAnalyser();
    fast.fftSize = 1024; fast.smoothingTimeConstant = 0; fast.minDecibels = -140; fast.maxDecibels = 0;
    const src = ctx.createMediaStreamSource(stream);
    src.connect(big); src.connect(fast);                       // not to the speakers
    Object.assign(st, { stream, src, analyser: big, fast, kind, name, deviceId, error: null });
    st.version++;
    stream.getAudioTracks().forEach(t => t.addEventListener('ended', () => { if (st.stream === stream) stop(); }));
    LS.sfx('confirm');
    notify();
  }
  function stop(quiet) {
    if (st.stream) st.stream.getTracks().forEach(t => t.stop());
    if (st.src) st.src.disconnect();
    const was = !!st.stream;
    Object.assign(st, { stream: null, src: null, analyser: null, fast: null, kind: null, name: '', deviceId: null });
    if (!quiet && was) notify();
  }
  const fail = msg => { st.error = msg; notify(); return false; };

  // Another tab's sound. Must run from a click or key press on the page.
  async function chooseTab() {
    st.error = null;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) return fail('This browser cannot share a tab');
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'browser' },          // Chrome only offers tab audio together with a (tab) video
        audio: { ...RAW, suppressLocalAudioPlayback: false },
        preferCurrentTab: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'include',
      });
    } catch (e) {
      return fail(e && e.name === 'NotAllowedError' ? 'Sharing was cancelled' : 'Could not share: ' + (e && e.message || e));
    }
    const tracks = stream.getAudioTracks();
    stream.getVideoTracks().forEach(t => t.stop());            // only the sound is needed
    if (!tracks.length) { stream.getTracks().forEach(t => t.stop()); return fail('No sound: tick "Also share tab audio" and choose a tab'); }
    connect(stream, 'tab', tracks[0].label || 'a tab');
    return true;
  }
  // A microphone or line input of the computer ('' or 'default': the system's default input)
  async function chooseMic(deviceId) {
    st.error = null;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return fail('This browser cannot use a microphone here');
    let stream;
    try {
      const id = deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : {};
      stream = await navigator.mediaDevices.getUserMedia({ audio: { ...RAW, ...id }, video: false });
    } catch (e) {
      return fail(e && e.name === 'NotAllowedError' ? 'The microphone was not allowed' : 'No microphone: ' + (e && e.message || e));
    }
    const track = stream.getAudioTracks()[0];
    const settings = track.getSettings ? track.getSettings() : {};
    connect(stream, 'mic', track.label || 'the microphone', deviceId || settings.deviceId || 'default');
    refreshMics();                                             // names are known only once a microphone is allowed
    return true;
  }
  // The computer's sound inputs: [{ id, name }]
  async function refreshMics() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const list = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
      let n = 0;
      st.mics = list.map(d => ({ id: d.deviceId || 'default',
        name: d.label || (d.deviceId === 'default' || !d.deviceId ? 'Default microphone' : `Microphone ${++n}`) }));
      if (!st.mics.length) st.mics = [{ id: 'default', name: 'Default microphone' }];
      st.mics = st.mics.filter((m, i, a) => a.findIndex(o => o.id === m.id) === i);
      notify();
    } catch (e) {}
  }
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener)
    navigator.mediaDevices.addEventListener('devicechange', refreshMics);
  refreshMics();

  return {
    chooseTab, chooseMic, stop: () => stop(), refreshMics,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    get listening() { return !!(st.stream && st.analyser); },
    get analyser() { return st.analyser; },
    get fast() { return st.fast; },
    get sampleRate() { return st.ctx ? st.ctx.sampleRate : 48000; },
    get kind() { return st.kind; },
    get name() { return st.name; },
    get deviceId() { return st.deviceId; },
    get error() { return st.error; },
    get version() { return st.version; },
    get mics() { return st.mics; },
    // a short description for the status line
    get source() { return !st.stream ? '' : st.kind === 'mic' ? st.name : 'the shared tab'; },
  };
})();
