/* BANDS: a spectrum visualiser for the sound of another browser tab or a microphone. Not a game.
 *
 * The page asks the browser to share a tab (Chrome/Edge: pick the tab and tick "Also share tab audio"; the
 * tab keeps playing as usual and this page only listens) or to use a microphone / line input (core/audioin.js). Its sound is split into one band per column
 * (columns 1..N: 16 on a 128, 25 on a 200), spaced evenly in octaves from 40 Hz to 16 kHz.
 * Each band is a bar from the bottom row up. Every row stands for a level (dB): a row lights when the band
 * is at least that loud, in that level's color (from the bottom: light blue, green, yellow-green, yellow,
 * orange, red). The highest point of each bar stays a moment, then falls.
 * Sharing a tab needs a click or key press on the page (the browser's rule), so it starts from the page.
 * On the instrument: tap the upper half for more sensitivity, the lower half for less (3 dB a tap);
 * SPLIT is the menu.
 */
'use strict';
const Bands = (() => {
  const { ROWS, C, clamp } = LS;
  const { CYAN, GREEN, LIME, YELLOW, ORANGE, RED, WHITE } = C;

  const F_LO = 40, F_HI = 16000;           // band range (Hz)
  const FFT = 8192;                        // AudioIn.analyser's size
  // The analyser reads a full-volume sine at -11.2 dB (window and scaling; measured 2026-12-20): add this so
  // 0 dB is full volume. Pink noise at -14 dB RMS (loud music) then reads about -27 dB per band on a 200.
  const CAL_DB = 11.2;
  const STEP_DB = 6;                       // dB per row
  const TOP_DB = -6;                       // the top row's level at sensitivity 0
  // Row r lights at TOP_DB - (7 - r) * STEP_DB, i.e. -48, -42, ... -6 dB (before the sensitivity)
  const ROW_COLORS = [CYAN, CYAN, GREEN, GREEN, LIME, YELLOW, ORANGE, RED];
  const FALL_DB_S = 40;                    // how fast a bar falls (it rises at once)
  const PEAK_HOLD_MS = 700, PEAK_FALL_DB_S = 15;
  const GAINS = [-12, -9, -6, -3, 0, 3, 6, 9, 12, 15, 18, 21, 24];
  const SHOW_GAIN_MS = 1200;
  const MENUS = { pause: { top: ['resume', null, null], bottom: ['mute', 'games', 'exit'] } };

  class BandsGame {
    constructor() {
      this.id = 'bands'; this.title = 'Bands'; this.rotatedView = false;
      let g = 0;
      try { g = +localStorage.getItem('lsgames.bands.gain') || 0; } catch (e) {}
      this.gain = GAINS.includes(g) ? g : 0;
      this.levels = []; this.peaks = [];
    }
    setGeometry(geo) {
      this.N = geo.N;
      // band edges, evenly spaced in octaves
      this.edges = Array.from({ length: this.N + 1 }, (_, i) => F_LO * Math.pow(F_HI / F_LO, i / this.N));
      this.levels = Array(this.N).fill(-200);
      this.peaks = Array.from({ length: this.N }, () => ({ db: -200, t: 0 }));
      this.binsOf = null;
    }
    rowDb(r) { return TOP_DB - (ROWS - 1 - r) * STEP_DB; }
    cellZone(c) { return c === 0 ? 'system' : 'pad'; }
    cellTitle(c, r) {
      if (c === 0 || !this.edges) return '';
      const lo = this.edges[c - 1], hi = this.edges[c], f = Math.sqrt(lo * hi);
      const hz = f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 0 : 1) + ' kHz' : Math.round(f) + ' Hz';
      return `${hz} band · this row lights from ${this.rowDb(r) - this.gain} dB · tap the ${r >= 4 ? 'upper half: more' : 'lower half: less'} sensitive`;
    }
    // The center frequency of each band, under its column (Hz; 1000 and up as 1.2k, 10000 and up as 13k)
    centerHz(i) { return Math.sqrt(this.edges[i] * this.edges[i + 1]); }
    labels() {
      const fmt = f => f >= 9950 ? Math.round(f / 1000) + 'k' : f >= 999.5 ? (f / 1000).toFixed(1) + 'k' : String(Math.round(f));
      return Array.from({ length: this.N }, (_, i) => [i + 1, i + 1, fmt(this.centerHz(i))]);
    }
    configure({ gain }) {
      if (!GAINS.includes(gain)) return;
      this.gain = gain; this.gainShown = performance.now();
      try { localStorage.setItem('lsgames.bands.gain', String(gain)); } catch (e) {}
    }

    /* ---- the sound source: another tab or a microphone (AudioIn, shared with Dream) */
    get listening() { return AudioIn.listening; }
    chooseTab() { return AudioIn.chooseTab(); }          // must run from a click or key press on the page
    chooseMic(id) { return AudioIn.chooseMic(id); }
    stop() { AudioIn.stop(); }
    // Which FFT bins make up each band (a narrow low band with no bin of its own takes the nearest one)
    bands() {
      const hz = AudioIn.sampleRate / FFT, n = this.spec.length;
      return this.edges.slice(0, -1).map((lo, i) => {
        const hi = this.edges[i + 1];
        let a = Math.ceil(lo / hz), b = Math.ceil(hi / hz) - 1;
        if (b < a) a = b = Math.round(Math.sqrt(lo * hi) / hz);
        return [clamp(a, 1, n - 1), clamp(b, 1, n - 1)];
      });
    }
    // Band levels in dB: the power of all bins in a band added up (as in a real octave-band analyser)
    measure(spec) {
      if (!this.binsOf || this.binsVersion !== AudioIn.version) { this.binsOf = this.bands(); this.binsVersion = AudioIn.version; }
      return this.binsOf.map(([a, b]) => {
        let p = 0;
        for (let k = a; k <= b; k++) p += Math.pow(10, spec[k] / 10);
        return 10 * Math.log10(p + 1e-20) + CAL_DB;
      });
    }

    /* ---- state */
    start() {
      this.state = 'play'; this.paused = false; this.exitHold = null;
      this.lastReal = performance.now();
    }
    pause() { this.paused = true; }
    exit() { LS.sfx('exit'); this.paused = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
    deviceLeft() {}
    menuKind() { return this.paused ? 'pause' : null; }
    menuSquares(kind) { return LS.menu.squares((1 + this.N) / 2, MENUS[kind]); }

    update(now) {
      const dt = Math.min(100, now - this.lastReal) / 1000; this.lastReal = now;
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.paused || this.state === 'exited') return;
      let fresh = null;
      const an = AudioIn.analyser;
      if (an) {
        if (!this.spec || this.spec.length !== an.frequencyBinCount) this.spec = new Float32Array(an.frequencyBinCount);
        an.getFloatFrequencyData(this.spec); fresh = this.measure(this.spec);
      }
      for (let i = 0; i < this.N; i++) {
        const v = fresh ? fresh[i] + this.gain : -200;
        this.levels[i] = Math.max(v, this.levels[i] - FALL_DB_S * dt);
        const p = this.peaks[i];
        if (this.levels[i] >= p.db) { p.db = this.levels[i]; p.t = now; }
        else if (now - p.t > PEAK_HOLD_MS) p.db -= PEAK_FALL_DB_S * dt;
      }
    }

    /* ---- input */
    touchDown(c, r) {
      const now = performance.now();
      if (this.state === 'exited' || c === 0) return;
      const kind = this.menuKind();
      if (kind) return this.doAction(LS.menu.at(this.menuSquares(kind), c, r), now, c, r);
      this.nudge(r >= ROWS / 2 ? 1 : -1);
    }
    nudge(d) {
      const i = clamp(GAINS.indexOf(this.gain) + d, 0, GAINS.length - 1);
      if (GAINS[i] === this.gain) { LS.sfx('wall'); this.gainShown = performance.now(); return; }
      this.configure({ gain: GAINS[i] }); LS.sfx(d > 0 ? 'rotate' : 'fast');
    }
    touchUp(c, r) { if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null; }
    touchY() {}
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'mute': LS.sound.toggle(); break;
        case 'resume': this.paused = false; break;
        case 'games': this.host.selectGame('home'); break;
        case 'exit': this.exitHold = { c, r, t: now }; break;
      }
    }
    key(e) {
      const now = performance.now();
      switch (e.code) {
        case 'KeyM': LS.sound.toggle(); return true;
        case 'ArrowUp': case 'ArrowDown': if (!this.paused) this.nudge(e.code === 'ArrowUp' ? 1 : -1); return true;
        case 'Enter': if (!e.repeat) this.chooseTab(); return true;          // a key press may open the share picker
        case 'KeyI': if (!e.repeat) this.chooseMic(AudioIn.deviceId || 'default'); return true;
        case 'Space': case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now);
          else { LS.sfx('ui'); this.pause(); }
          return true;
      }
      return false;
    }

    /* ---- rendering */
    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      const N = this.N;
      if (!this.listening && !this.levels.some(v => v > this.rowDb(0))) {
        // waiting for a tab: a slow light-blue ripple along the bottom row
        const x = 1 + Math.floor(now / 180) % N;
        for (let c = 1; c <= N; c++) if (Math.abs(c - x) <= 1) s.set(c, 0, CYAN);
      }
      for (let i = 0; i < N; i++) {
        const c = 1 + i;
        for (let r = 0; r < ROWS; r++) if (this.levels[i] >= this.rowDb(r)) s.set(c, r, ROW_COLORS[r]);
        // the peak: the highest row it reached, held a moment
        let pr = -1;
        for (let r = 0; r < ROWS; r++) if (this.peaks[i].db >= this.rowDb(r)) pr = r;
        if (pr >= 0) s.set(c, pr, ROW_COLORS[pr]);
      }
      if (this.gainShown && now - this.gainShown < SHOW_GAIN_MS) {
        const txt = (this.gain > 0 ? '+' : '') + this.gain;
        s.fillRect(1, N, 1, 7, C.OFF);
        s.drawText(txt, Math.max(1, Math.floor((N + 2 - LS.textWidth(txt)) / 2)), () => WHITE, 1, N);
      }
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    describe() {
      if (this.state === 'exited') return 'Exited';
      const g = `sensitivity ${this.gain > 0 ? '+' : ''}${this.gain} dB`;
      if (this.paused) return `Menu · ${g}`;
      if (this.listening) return `Listening to ${AudioIn.source} · ${g}`;
      return (AudioIn.error ? AudioIn.error + ' · ' : '') + 'Click "Tab" above and share a tab with its audio, or choose a microphone · ' + g;
    }
  }
  return new BandsGame();
})();
