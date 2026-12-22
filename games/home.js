/* Top menu on the instrument.
 * Column 1: one pad per game in its rainbow color, first game at the top. The chosen game blinks.
 * Games 9-16 continue in column 2 (the rainbow again, from the top): the one after the bottom pad of
 * column 1 is the top pad of column 2.
 * The columns after a one-column gap: the chosen game's title. Swipe it up to bring in the next game (lower in column 1),
 * down for the previous one, as on the instrument's own menus. Tap it to play.
 * Tapping a game's pad in column 1 chooses that game; tapping the blinking pad plays it.
 * On page load (and when the instrument first connects) an intro draws "LINN64" pixel by pixel.
 * PER-SPL-SET (c0r8) is red: hold it 1 s to leave User Firmware Mode, as with the Exit square in the games' menus.
 */
'use strict';
const Home = (() => {
  const { ROWS, C, textWidth } = LS;
  const SWIPE_ROWS = 1.4;      // finger travel, in rows, that moves the choice by one game
  const TAP_MAX_ROWS = 0.8;    // a touch that travels further than this is not a tap
  const REJOIN_MS = 120;       // a touch this soon after the last one lifted continues the same swipe
  const SLIDE_MS = 200;        // title slide when the choice changes
  const SCROLL_MS = 110;       // per column, for titles too wide to fit
  const BLINK_MS = 250;
  const EXIT_ROW = 7, EXIT_HOLD_MS = 1000;   // PER-SPL-SET
  // Intro
  const INTRO = 'LINN64';      // 25 columns: just fits a 200, scrolls on a 128
  const PIXEL_MS = 24;          // one pixel drawn every this long
  const LETTER_PAUSE_MS = 100;  // extra pause after each letter
  const CAM_MS = 35;            // the view scrolls one column per this long to keep the pen in sight
  const HOLD_MS = 1000;         // the finished word stays this long
  const MELODY = [72, 76, 79, 84, 79, 88];   // one note per letter (MIDI note numbers): up for LINN, a jump for 64

  class HomeScreen {
    constructor(games) {
      this.id = 'home'; this.title = 'Games'; this.rotatedView = false;
      this.games = games; this.sel = 0; this.state = 'menu';
      // pad columns: 1 for slots 0-7, 2 for slots 8-15; the title starts after a one-column gap
      this.padCols = Math.ceil((Math.max(...games.map(g => g.slot)) + 1) / ROWS);
      this.TEXT_L = this.padCols + 2;
      this.gest = null; this.slide = null; this.shownAt = 0;
    }
    setGeometry(geo) { this.N = geo.N; }
    start() { this.state = 'menu'; this.exitHold = null; this.intro = null; this.gest = null; this.slide = null; this.shownAt = performance.now(); }

    /* ---- intro */
    playIntro() {
      const px = [];
      let x = 0, t = 0;
      [...INTRO].forEach((ch, i) => {
        const glyph = LS.FONT[ch], w = glyph[0].length, color = LS.RAINBOW[i % LS.RAINBOW.length];
        let first = true;
        for (let gx = 0; gx < w; gx++) for (let gy = 0; gy < 5; gy++) {   // column by column, top to bottom
          if (glyph[gy][gx] !== '1') continue;
          px.push({ x: x + gx, r: 6 - gy, color, t, letter: i, end: x + w - 1, first });
          first = false; t += PIXEL_MS;
        }
        t += LETTER_PAUSE_MS; x += w + 1;
      });
      this.gest = null; this.slide = null;
      this.intro = { px, start: performance.now(), drawn: 0, done: t, cam: 0, camT: 0, ended: false };
      this.state = 'intro';
    }
    endIntro() { this.start(); }
    remember(id) { const i = this.games.findIndex(g => g.id === id); if (i >= 0) this.sel = i; }
    // Each game has a fixed slot: 0 = top of column 1 ... 7 = bottom, 8 = top of column 2 ...; empty slots stay dark.
    padAt(slot) { return [1 + Math.floor(slot / ROWS), ROWS - 1 - slot % ROWS]; }
    indexAt(c, r) { return c >= 1 && c <= this.padCols ? this.games.findIndex(g => g.slot === (c - 1) * ROWS + ROWS - 1 - r) : -1; }
    cellZone(c, r) { return c === 0 ? (r === EXIT_ROW ? 'pad' : 'system') : c <= this.padCols ? (this.indexAt(c, r) >= 0 ? 'pad' : 'dead') : c >= this.TEXT_L ? 'ctrl' : 'dead'; }
    cellTitle(c, r) { if (c === 0 && r === EXIT_ROW) return 'PER-SPL-SET: hold 1 s to exit'; const g = this.games[this.indexAt(c, r)]; return g ? g.title : ''; }
    labels() { return [[1, this.padCols, 'games'], [this.TEXT_L, this.N, 'title: swipe ↕ to choose, tap to play']]; }

    choose(i, now = performance.now()) {
      if (i < 0 || i >= this.games.length || i === this.sel) return;
      // dir +1: the titles move up (the next game comes in from below), as with a swipe up.
      this.slide = { from: this.sel, dir: i > this.sel ? 1 : -1, t: now };
      this.sel = i; this.shownAt = now;
      LS.sfx('select', i);
    }
    play() { LS.sfx('start'); this.host.selectGame(this.games[this.sel].id); }

    /* ---- input */
    touchDown(c, r) {
      const now = performance.now();
      if (this.state === 'intro') return this.endIntro();     // any tap skips the intro
      if (this.state === 'exited') return;
      if (c === 0) { if (r === EXIT_ROW) this.exitHold = { t: now }; return; }
      if (c >= 1 && c <= this.padCols) {
        const i = this.indexAt(c, r);
        if (i < 0) return;
        if (i === this.sel) this.play(); else this.choose(i, now);
        return;
      }
      if (c < this.TEXT_L) return;
      const g = this.gest;
      if (g && (g.touches.size || now - g.liftedAt < REJOIN_MS)) g.liftedAt = null;
      else this.gest = { origin: null, start: null, moved: false, far: false, seq: 0, liftedAt: null, touches: new Map() };
      this.gest.touches.set(c * ROWS + r, { r, y: null, seq: ++this.gest.seq });
      this.track(now);
    }
    touchY(c, r, v) {
      const t = this.gest && this.gest.touches.get(c * ROWS + r);
      if (!t) return;
      const first = t.y == null && this.gest.touches.size === 1 && this.gest.start === r + 0.5 && !this.gest.moved;
      t.y = v;
      if (first) this.gest.origin = this.gest.start = r + v / 127;   // the first exact position replaces the cell's middle
      this.track(performance.now());
    }
    touchUp(c, r) {
      if (c === 0 && r === EXIT_ROW) this.exitHold = null;
      const g = this.gest;
      if (!g || !g.touches.delete(c * ROWS + r)) return;
      if (!g.touches.size) g.liftedAt = performance.now();
    }
    track(now) {
      const g = this.gest;
      let last = null;
      for (const t of g.touches.values()) if (!last || t.seq > last.seq) last = t;
      if (!last) return;
      const pos = last.r + (last.y == null ? 0.5 : last.y / 127);
      if (g.start == null) g.origin = g.start = pos;
      if (Math.abs(pos - g.origin) > TAP_MAX_ROWS) g.far = true;
      while (Math.abs(pos - g.start) >= SWIPE_ROWS) {
        const up = pos > g.start;
        this.choose(this.sel + (up ? 1 : -1), now);    // swiping up brings in the next game
        g.start += up ? SWIPE_ROWS : -SWIPE_ROWS;
        g.moved = true;
      }
    }
    key(e) {
      if (this.state === 'intro') { if (!['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'MetaLeft'].includes(e.code)) this.endIntro(); return true; }
      if (this.state === 'exited') return false;
      if (e.code === 'KeyI') { this.playIntro(); return true; }
      if (e.code === 'KeyM') { LS.sound.toggle(); return true; }
      if (e.code === 'ArrowUp') { this.choose(this.sel - 1); return true; }
      if (e.code === 'ArrowDown') { this.choose(this.sel + 1); return true; }
      if (e.code === 'Enter' || e.code === 'Space') { this.play(); return true; }
      // number keys: 1-9 for slots 1-9, 0 for slot 10
      const k = /^Digit(\d)$/.exec(e.code), i = k ? this.games.findIndex(g => g.slot === (+k[1] + 9) % 10) : -1;
      if (i >= 0) { this.choose(i); this.play(); return true; }
      return false;
    }

    /* ---- clock and drawing */
    update(now) {
      if (this.exitHold && now - this.exitHold.t >= EXIT_HOLD_MS) {
        this.exitHold = null; LS.sfx('exit'); this.state = 'exited'; this.host.exit(); return;
      }
      if (this.state === 'exited') return;
      const it = this.intro;
      if (it) {
        const e = now - it.start, W = this.N;          // the intro uses columns 1..N
        while (it.drawn < it.px.length && it.px[it.drawn].t <= e) {
          const p = it.px[it.drawn++];
          if (p.first) LS.sfx('introNote', MELODY[p.letter]);
          LS.sfx('introPixel', p.r);
        }
        const last = it.px[Math.max(0, it.drawn - 1)];
        const target = Math.max(0, last.end + 1 - W);
        if (it.cam < target && now - it.camT >= CAM_MS) { it.cam++; it.camT = now; }
        if (!it.ended && e >= it.done) { it.ended = true; LS.sfx('introEnd'); }
        if (e >= it.done + HOLD_MS) this.endIntro();
        return;
      }
      const g = this.gest;
      if (g && g.liftedAt != null && now - g.liftedAt >= REJOIN_MS) {
        this.gest = null;
        if (!g.moved && !g.far) this.play();
      }
      if (this.slide && now - this.slide.t >= SLIDE_MS) this.slide = null;
    }
    drawTitle(s, i, dy, now) {
      const game = this.games[i], text = (game.menuTitle || game.title).toUpperCase(), w = textWidth(text);
      const TEXT_L = this.TEXT_L, areaW = this.N - TEXT_L + 1;
      let x = TEXT_L + Math.floor((areaW - w) / 2);
      if (w > areaW) {     // too wide (e.g. on a 128): show the start for a moment, then scroll round
        const steps = Math.max(0, Math.floor((now - this.shownAt - 800) / SCROLL_MS));
        x = TEXT_L - steps % (w + 4);
        s.drawText(text, x + w + 4, () => game.color, TEXT_L, this.N, dy);
      }
      s.drawText(text, x, () => game.color, TEXT_L, this.N, dy);
    }
    render(s, now) {
      s.clear();
      const it = this.intro;
      if (it) {
        for (let i = 0; i < it.drawn; i++) { const p = it.px[i]; s.set(1 + p.x - it.cam, p.r, p.color); }
        return;
      }
      if (this.state === 'exited') return;
      // PER-SPL-SET: exit (blinks fast while held)
      if (!(this.exitHold && Math.floor(now / 90) % 2)) s.set(0, EXIT_ROW, C.RED);
      this.games.forEach((g, i) => {
        if (i === this.sel && Math.floor(now / BLINK_MS) % 2) return;
        const [c, r] = this.padAt(g.slot);
        s.set(c, r, g.color);
      });
      const sl = this.slide;
      if (sl) {
        const shift = Math.min(ROWS - 1, Math.round((now - sl.t) / SLIDE_MS * (ROWS - 1)));
        this.drawTitle(s, sl.from, sl.dir * shift, now);
        this.drawTitle(s, this.sel, sl.dir * (shift - (ROWS - 1)), now);
      } else this.drawTitle(s, this.sel, 0, now);
    }
    deviceLeft() {}
    describe() { if (this.state === 'exited') return 'Exited'; if (this.intro) return 'Intro (tap or press a key to skip)'; return `Menu: ${this.games[this.sel].title} (swipe the title or tap a game pad to choose, tap the title to play)`; }
  }
  return HomeScreen;
})();
