/* ECHO: melody memory, played from the front of the instrument.
 *
 * The surface shows big colored keys (3 rows tall) in two banks: the bottom bank (rows 0-2) and the
 * top bank (rows 5-7); notes rise left to right along the bottom bank, then along the top bank.
 * The LinnStrument plays a melody by lighting keys white with their notes; you play it back.
 * Each round adds one note. Rounds 1-4 use 4 keys (C E G C), 5-8 six keys, from round 9 all eight
 * (a C major scale). A wrong key flickers red, the right one blinks white, and you lose a life (column 0, white);
 * the melody is played again. The playback gets faster as the melody grows.
 * Before a game the keys are free to play (free play); the green 2x2 square in the middle starts.
 * Tap column 1 to pause.
 */
'use strict';
const Echo = (() => {
  const { ROWS, C, textWidth, clamp } = LS;
  const { WHITE, RED, OFF } = C;

  const SCALE = [261.63, 293.66, 329.63, 349.23, 392.0, 440.0, 493.88, 523.25];   // C4 .. C5
  const KEY_COLORS = LS.RAINBOW;                // red .. magenta, one per scale degree
  const SETS = { 4: [0, 2, 4, 7], 6: [0, 1, 2, 4, 5, 7], 8: [0, 1, 2, 3, 4, 5, 6, 7] };
  const BANKS = [[0, 2], [5, 7]];               // rows of the bottom and the top bank
  const MAGAZINE = [7, 6, 5, 4, 3, 2, 1];
  const LIVES = 3, START_LEN = 2;
  const GAP_MS = 130, LEAD_MS = 700, NEXT_MS = 900, WRONG_MS = 1300;
  const SCORE_SLIDE_MS = 70, SCORE_HOLD_MS = 2200;
  const MENUS = {
    pause:    { top: ['resume', 'restart', null], bottom: ['mute', 'games', 'exit'] },
    gameover: { top: ['newgame', null, null],     bottom: ['mute', 'games', 'exit'] },
  };

  class EchoGame {
    constructor() {
      this.id = 'echo'; this.title = 'Echo'; this.rotatedView = false;
      this.t = 0; this.lastReal = performance.now();
      try { this.best = +localStorage.getItem('lsgames.echo.best') || 0; } catch (e) { this.best = 0; }
    }
    setGeometry(geo) { this.N = geo.N; this.layoutFor(this.keyCount || 8); }
    cellZone(c) { return c === 0 ? 'system' : c === 1 ? 'pad' : 'ctrl'; }
    cellTitle(c, r) { return c === 0 ? (MAGAZINE.includes(r) ? 'Lives' : '') : c === 1 ? 'Tap to pause' : ''; }
    labels() { return [[1, 1, 'pause'], [2, this.N, 'keys: bottom bank low notes, top bank high']]; }

    /* ---- keys: rectangles laid out for n keys (n/2 per bank), centered in columns 2..N */
    layoutFor(n) {
      this.keyCount = n;
      const field = this.N - 1, per = n / 2;
      const w = Math.min(7, Math.floor((field - (per - 1)) / per));
      const total = per * w + per - 1, x0 = 2 + Math.floor((field - total) / 2);
      this.keys = SETS[n].map((deg, i) => {
        const bank = BANKS[Math.floor(i / per)], c0 = x0 + (i % per) * (w + 1);
        return { deg, c0, c1: c0 + w - 1, r0: bank[0], r1: bank[1] };
      });
    }
    keyAt(c, r) { return this.keys.find(k => c >= k.c0 && c <= k.c1 && r >= k.r0 && r <= k.r1); }
    keyOf(deg) { return this.keys.find(k => k.deg === deg); }
    keysForRound(round) { return round <= 4 ? 4 : round <= 8 ? 6 : 8; }
    noteMs() { return Math.max(200, 460 - 18 * (this.seq.length - START_LEN)); }
    play(deg, ms) { LS.sound.tone(SCALE[deg], ms, { type: 'triangle', vol: .55 }); }

    /* ---- state */
    start() {
      this.score = 0; this.lives = LIVES; this.round = 0; this.seq = [];
      this.lit = new Map();          // degree -> { until, color }
      this.touchKeys = new Map();    // touch cell -> degree
      this.paused = false; this.exitHold = null; this.menuShown = false;
      this.layoutFor(8);
      this.state = 'ready';
    }
    begin() { LS.sfx('start'); this.state = 'play'; this.nextRound(); }
    addNote() {
      const set = SETS[this.keyCount];
      let d;
      do d = set[Math.floor(Math.random() * set.length)];
      while (this.seq.length >= 2 && d === this.seq[this.seq.length - 1] && d === this.seq[this.seq.length - 2]);
      this.seq.push(d);
    }
    nextRound() {
      this.round++;
      const n = this.keysForRound(this.round);
      if (n !== this.keyCount) { this.layoutFor(n); if (this.round > 1) LS.sfx('level'); }
      if (this.round === 1) while (this.seq.length < START_LEN) this.addNote(); else this.addNote();
      this.showMelody(this.round === 1 ? LEAD_MS : NEXT_MS);
    }
    // Play the melody from the start after `delay` ms.
    showMelody(delay) {
      this.phase = 'show'; this.lit.clear(); this.touchKeys.clear();
      const ms = this.noteMs();
      this.steps = this.seq.map((deg, i) => ({ deg, at: this.t + delay + i * (ms + GAP_MS), ms }));
      this.showEnd = this.t + delay + this.seq.length * (ms + GAP_MS);
    }
    pause() { this.paused = true; this.touchKeys.clear(); }
    resume() { this.paused = false; if (this.state === 'play' && this.phase !== 'gameover') this.showMelody(LEAD_MS); }
    exit() { LS.sfx('exit'); this.paused = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
    deviceLeft() { if (this.state === 'play') this.pause(); }
    menuKind() {
      if (this.state === 'gameover' && this.menuShown) return 'gameover';
      if (this.paused) return 'pause';
      return null;
    }
    menuSquares(kind) { return LS.menu.squares((1 + this.N) / 2, MENUS[kind]); }

    /* ---- clock */
    update(now) {
      const dt = Math.min(100, now - this.lastReal); this.lastReal = now;
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.paused || this.state === 'exited') return;
      const t = (this.t += dt);
      if (this.state === 'gameover') { if (!this.menuShown && t >= this.scoreDoneAt()) this.menuShown = true; return; }
      if (this.state !== 'play') return;
      switch (this.phase) {
        case 'show':
          while (this.steps.length && t >= this.steps[0].at) {
            const s = this.steps.shift();
            this.lit.set(s.deg, { until: s.at + s.ms, color: WHITE });
            this.play(s.deg, s.ms);
          }
          if (t >= this.showEnd) { this.phase = 'input'; this.pos = 0; }
          break;
        case 'done': if (t >= this.phaseEnd) this.nextRound(); break;
        case 'wrong':
          if (t >= this.phaseEnd) {
            if (this.lives <= 0) return this.gameOver();
            this.showMelody(LEAD_MS);
          }
          break;
      }
    }
    gameOver() {
      LS.sfx('over');
      this.state = 'gameover'; this.goStart = this.t; this.menuShown = false;
      if (this.score > this.best) { this.best = this.score; try { localStorage.setItem('lsgames.echo.best', String(this.best)); } catch (e) {} }
    }

    /* ---- input */
    touchDown(c, r) {
      const now = performance.now();
      if (this.state === 'exited' || c === 0) return;
      const kind = this.menuKind();
      if (kind) { const a = LS.menu.at(this.menuSquares(kind), c, r); if (a) this.doAction(a, now, c, r); return; }
      if (this.state === 'gameover') { LS.sfx('ui'); this.menuShown = true; return; }
      if (c === 1) { if (this.state === 'play') { LS.sfx('ui'); this.pause(); } return; }
      if (this.state === 'ready' && LS.startButton.at((1 + this.N) / 2, c, r)) return this.begin();
      const key = this.keyAt(c, r);
      if (!key) return;
      if (this.state === 'ready') return this.press(key, c, r, WHITE);          // free play
      if (this.phase !== 'input') return;
      const want = this.seq[this.pos];
      if (key.deg === want) {
        this.press(key, c, r, WHITE);
        if (++this.pos === this.seq.length) {
          this.score += this.seq.length * 10;
          this.phase = 'done'; this.phaseEnd = this.t + NEXT_MS;
          setTimeout(() => LS.sfx('confirm'), 250);
        }
      } else {
        // wrong: the key flashes red, the right one blinks
        LS.sfx('back');
        this.lives--;
        this.lit.set(key.deg, { until: this.t + 500, color: RED, blink: 60 });                 // red flicker (visible on the red key too)
        this.lit.set(want, { until: this.t + WRONG_MS - 200, color: WHITE, blink: 120 });
        this.phase = 'wrong'; this.phaseEnd = this.t + WRONG_MS;
      }
    }
    press(key, c, r, color) {
      this.touchKeys.set(c * ROWS + r, key.deg);
      this.lit.set(key.deg, { until: this.t + 180, color, held: true });
      this.play(key.deg, 320);
    }
    touchUp(c, r) {
      this.touchKeys.delete(c * ROWS + r);
      if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null;
    }
    touchY() {}
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'resume': this.resume(); break;
        case 'restart': case 'newgame': this.start(); this.begin(); break;
        case 'games': this.host.selectGame('home'); break;
        case 'mute': LS.sound.toggle(); break;
        case 'exit': this.exitHold = { c, r, t: now }; break;
      }
    }
    key(e) {
      const now = performance.now();
      // number keys 1..8 play the keys from the lowest note up (only the keys shown)
      const m = /^Digit([1-8])$/.exec(e.code);
      if (m && !e.repeat) {
        const k = this.keys[+m[1] - 1];
        if (k && !this.menuKind() && this.state !== 'gameover') { this.touchDown(k.c0, k.r0); this.touchUp(k.c0, k.r0); }
        return true;
      }
      switch (e.code) {
        case 'KeyM': LS.sound.toggle(); return true;
        case 'Space': case 'Enter': {
          if (e.repeat) return true;
          const kind = this.menuKind();
          if (this.state === 'ready') this.begin();
          else if (kind === 'pause') this.doAction('resume', now);
          else if (kind === 'gameover') this.doAction('newgame', now);
          else if (this.state === 'gameover') this.menuShown = true;
          return true;
        }
        case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now);
          else if (this.state === 'play') { LS.sfx('ui'); this.pause(); }
          return true;
      }
      return false;
    }

    /* ---- final score: slides in from the right and stops in the middle */
    scoreTargetX() { return LS.textCenterX(String(this.score), this.N); }
    scoreX() { return Math.max(this.scoreTargetX(), this.N + 1 - Math.floor((this.t - this.goStart - 600) / SCORE_SLIDE_MS)); }
    scoreDoneAt() { return this.goStart + 600 + (this.N + 1 - this.scoreTargetX()) * SCORE_SLIDE_MS + SCORE_HOLD_MS; }

    /* ---- rendering */
    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      const t = this.t, blink = ms => Math.floor(now / ms) % 2 === 0;
      if (this.state === 'gameover') {
        if (!this.menuShown && t - this.goStart > 600) s.drawText(String(this.score), this.scoreX(), () => WHITE, 1, this.N);
      } else {
        const held = new Set(this.touchKeys.values());
        for (const k of this.keys) {
          const l = this.lit.get(k.deg);
          let color = KEY_COLORS[k.deg];
          if (l && (t < l.until || (l.held && held.has(k.deg)))) color = l.blink && !blink(l.blink) ? OFF : l.color;
          s.fillRect(k.c0, k.c1, k.r0, k.r1, color);
        }
        if (this.state === 'ready') LS.startButton.draw(s, (1 + this.N) / 2, now);
        MAGAZINE.forEach((r, i) => { if (i < this.lives) s.set(0, r, WHITE); });
      }
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    scoreBoard() { return { value: this.score, best: this.best, sub: `Round ${this.round} · Lives ${this.lives}` }; }
    describe() {
      switch (this.state) {
        case 'exited': return 'Exited';
        case 'ready': return `Free play: the keys are yours. Tap the green square to start · Best ${this.best}`;
        case 'gameover': return `Game over · Score ${this.score} · Best ${this.best}`;
      }
      if (this.paused) return `Paused · Round ${this.round}`;
      const what = { show: 'Listen…', input: `Your turn: note ${this.pos + 1} of ${this.seq.length}`, done: 'Right!', wrong: 'Wrong key' }[this.phase];
      return `Round ${this.round} (${this.seq.length} notes) · ${what} · Lives ${this.lives}`;
    }
  }
  return new EchoGame();
})();
