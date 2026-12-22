/* CODE: the code-breaking game (Mastermind rules), one player in front of the instrument.
 *
 * The LinnStrument hides a code of 4 colors (6 colors, repeats allowed). Find it in up to 12 guesses.
 *  Column 1, rows 0-5: the 6 colors; tap one to choose it (the chosen one blinks).
 *  The board (13 columns) sits in the middle of columns 2..N: 12 guess columns, then the code. One column per guess. Rows 0-3 hold the guess (bottom = first peg): tap a pad of the current
 *    column to put the chosen color there (tap it again with the same color to take it out). Empty pads of the
 *    current column flash the chosen color. When all four are set, rows 4-7 of the column blink green: tap
 *    them to submit. The hints then appear in rows 4-7 from the bottom: red for each peg of the right color in
 *    the right place, then white for each right color in the wrong place. Hints hang from the top row down (they say nothing about positions).
 *    Tapping a peg of an earlier guess chooses its color.
 *  The column after the guesses, rows 0-3: the hidden code, covered by white pads. At the end they turn over one by one from
 *    the bottom.
 * Pause: SPLIT, or a tap beside the board. Score: the number of guesses (lower is better).
 */
'use strict';
const Code = (() => {
  const { ROWS, C } = LS;
  const { OFF, RED, YELLOW, GREEN, CYAN, BLUE, MAGENTA, WHITE, ORANGE } = C;

  const COLORS = [YELLOW, GREEN, CYAN, BLUE, MAGENTA, ORANGE];   // column 1, rows 0-5
  const LEN = 4;                     // pegs per code
  const TURNS = 12;                  // columns 2-13
  const WIDTH = TURNS + 1;           // the guesses and the hidden code
  const HINT_ROW = 4;                // hints use rows 4-7, hung from the top row down
  const HINT_MS = 220;               // one hint peg after another
  const REVEAL_MS = 450, REVEAL_WAIT_MS = 500;
  const SEL_BLINK_MS = 300, SLOT_FLASH_MS = 900, SLOT_ON_MS = 260, READY_BLINK_MS = 400;
  const MENUS = {
    pause:    { top: ['resume', 'restart', null], bottom: ['mute', 'games', 'exit'] },
    gameover: { top: ['newgame', null, null],     bottom: ['mute', 'games', 'exit'] },
  };
  const pick = n => Math.floor(Math.random() * n);

  // Mastermind feedback, two passes so nothing is counted twice: exact matches first, then each remaining
  // guess color takes one remaining secret peg of that color.
  function evaluate(secret, guess) {
    let exact = 0, partial = 0;
    const restSecret = [], restGuess = [];
    for (let i = 0; i < secret.length; i++) {
      if (guess[i] === secret[i]) exact++;
      else { restSecret.push(secret[i]); restGuess.push(guess[i]); }
    }
    for (const c of restGuess) {
      const j = restSecret.indexOf(c);
      if (j >= 0) { partial++; restSecret.splice(j, 1); }
    }
    return { exact, partial };
  }

  class CodeGame {
    constructor() {
      this.id = 'code'; this.title = 'Code'; this.rotatedView = false;
      this.t = 0; this.lastReal = performance.now();
      this.evaluate = evaluate;
      try { this.best = +localStorage.getItem('lsgames.code.best') || null; } catch (e) { this.best = null; }
    }
    // Column 1 keeps the colors; the guesses and the code (13 columns) sit in the middle of what is left
    // (columns 3-15 on a 128, 7-19 on a 200)
    setGeometry(geo) {
      this.N = geo.N;
      this.X0 = 2 + Math.floor((geo.N - 1 - WIDTH) / 2);
      this.SC = this.X0 + TURNS;
    }
    turnCol(k) { return this.X0 + k; }
    onBoard(c) { return c >= this.X0 && c <= this.SC; }
    cellZone(c, r) {
      if (c === 0) return 'system';
      if (c === 1) return r < COLORS.length ? 'pad' : '';
      return this.onBoard(c) ? 'pad' : 'ctrl';
    }
    cellTitle(c, r) {
      if (c === 1) return r < COLORS.length ? 'Tap to choose this color' : '';
      if (c === this.SC) return r < LEN ? 'The hidden code' : '';
      if (!this.onBoard(c)) return 'Tap to pause';
      if (this.history) {
        const k = c - this.X0;
        if (k === this.history.length && this.state === 'play') return r < LEN ? 'Tap to set the chosen color' : 'Tap to check the guess (when all 4 are set)';
        if (k < this.history.length) return r < LEN ? 'Tap to choose this color' : 'Hints: red = right place, white = wrong place';
      }
      return '';
    }
    labels() {
      const out = [];
      if (this.X0 > 2) out.push([2, this.X0 - 1, 'pause']);
      out.push([this.X0, this.SC - 1, 'guesses · hints above'], [this.SC, this.SC, 'code']);
      if (this.N > this.SC) out.push([this.SC + 1, this.N, 'pause']);
      return out;
    }

    /* ---- state */
    start() {
      this.state = 'ready';
      this.paused = false; this.exitHold = null; this.menuShown = false;
      this.history = []; this.guess = Array(LEN).fill(null); this.sel = 0;
      this.secret = null; this.checking = null; this.revealStart = null; this.won = false;
    }
    begin() {
      this.start();
      this.secret = Array.from({ length: LEN }, () => COLORS[pick(COLORS.length)]);
      this.state = 'play';
      LS.sfx('start');
    }
    // Submit the current guess: its hints appear one by one, then the game goes on or ends
    submit() {
      if (this.state !== 'play' || this.paused || this.checking || this.guess.includes(null)) return false;
      const guess = this.guess.slice(), fb = evaluate(this.secret, guess);
      this.history.push({ guess, ...fb });
      this.guess = Array(LEN).fill(null);
      this.checking = { start: this.t, shown: 0, n: fb.exact + fb.partial };
      LS.sfx('confirm');
      return true;
    }
    hintsShown(k) {
      const h = this.history[k];
      if (!h) return 0;
      if (this.checking && k === this.history.length - 1) return this.checking.shown;
      return h.exact + h.partial;
    }
    finishCheck() {
      const h = this.history[this.history.length - 1];
      this.checking = null;
      if (h.exact === LEN) this.end(true);
      else if (this.history.length >= TURNS) this.end(false);
    }
    end(won) {
      this.won = won; this.state = 'reveal'; this.revealStart = this.t; this.revealed = 0; this.menuShown = false;
      this.newBest = false;
      if (won) {
        const n = this.history.length;
        if (this.best == null || n < this.best) {
          this.best = n; this.newBest = true;
          try { localStorage.setItem('lsgames.code.best', String(n)); } catch (e) {}
        }
      }
    }
    pause() { this.paused = true; }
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
      if (this.paused || this.state === 'exited' || this.state === 'ready') return;
      const t = (this.t += dt);
      if (this.checking) {
        const c = this.checking, h = this.history[this.history.length - 1];
        const due = Math.min(c.n, Math.floor((t - c.start) / HINT_MS) + 1);
        for (; c.shown < due; c.shown++) {
          // red hints ring high, white ones lower
          LS.sound.tone(c.shown < h.exact ? 1175 : 659, 60, { type: 'triangle', vol: .45 });
        }
        if (t - c.start >= Math.max(1, c.n) * HINT_MS + 250) this.finishCheck();
      }
      if (this.state === 'reveal') {
        // the cover turns over one peg after another from the bottom, each with its own note; then the verdict
        const n = Math.min(LEN, Math.floor((t - this.revealStart - REVEAL_WAIT_MS) / REVEAL_MS) + 1);
        for (; this.revealed < n; this.revealed++)
          LS.sound.tone(523 * Math.pow(2, [0, 4, 7, 12][this.revealed] / 12), 160, { type: 'triangle', vol: .5 });
        if (this.revealed >= LEN && t - this.revealStart >= REVEAL_WAIT_MS + LEN * REVEAL_MS + 250) {
          LS.sfx(this.won ? 'win' : 'over');
          this.state = 'gameover'; this.overAt = t;
        }
      }
    }

    /* ---- input */
    choose(i) {
      if (i === this.sel) return;
      this.sel = i; LS.sfx('pick', i);
    }
    placeAt(r) {
      const color = COLORS[this.sel];
      if (this.guess[r] === color) { this.guess[r] = null; LS.sfx('back'); }
      else { this.guess[r] = color; LS.sfx('select', r); }
    }
    touchDown(c, r) {
      const now = performance.now();
      if (this.state === 'exited' || c === 0) return;
      const kind = this.menuKind();
      if (kind) {
        const action = LS.menu.at(this.menuSquares(kind), c, r);
        // after a game, a tap beside the menu squares hides the menu and shows the finished board again
        if (!action && kind === 'gameover') { LS.sfx('back'); this.menuShown = false; return; }
        return this.doAction(action, now, c, r);
      }
      if (this.state === 'ready') { if (LS.startButton.at((1 + this.N) / 2, c, r)) this.begin(); return; }
      if (this.state === 'reveal') return;
      if (this.state === 'gameover') { LS.sfx('ui'); this.menuShown = true; return; }
      if (c > 1 && !this.onBoard(c)) { LS.sfx('ui'); this.pause(); return; }
      if (c === 1) { if (r < COLORS.length) this.choose(r); return; }
      if (c === this.SC) return;
      const k = c - this.X0, cur = this.history.length;
      if (k < cur && r < LEN) { const i = COLORS.indexOf(this.history[k].guess[r]); if (i >= 0) this.choose(i); return; }
      if (k !== cur || this.checking) return;
      if (r < LEN) this.placeAt(r);
      else if (!this.submit()) LS.sfx('wall');
    }
    touchUp(c, r) {
      if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null;
    }
    touchY() {}
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'mute': LS.sound.toggle(); break;
        case 'resume': this.paused = false; break;
        case 'restart': case 'newgame': this.begin(); break;
        case 'games': this.host.selectGame('home'); break;
        case 'exit': this.exitHold = { c, r, t: now }; break;
      }
    }
    // Keys: 1-6 choose a color, Q W E R (or arrows ↑/↓ for the cursor, Space to set) put it in pegs 1-4,
    // Enter checks the guess, Backspace clears the last set peg
    key(e) {
      const now = performance.now();
      const playing = this.state === 'play' && !this.paused && !this.checking;
      const d = /^Digit([1-6])$/.exec(e.code);
      if (d) { if (playing) this.choose(+d[1] - 1); return true; }
      const slot = { KeyQ: 0, KeyW: 1, KeyE: 2, KeyR: 3 }[e.code];
      if (slot != null) { if (playing && !e.repeat) this.placeAt(slot); return true; }
      switch (e.code) {
        case 'KeyM': LS.sound.toggle(); return true;
        case 'ArrowUp': case 'ArrowDown':
          if (playing) this.choose((this.sel + (e.code === 'ArrowUp' ? 1 : COLORS.length - 1)) % COLORS.length);
          return true;
        case 'Backspace':
          if (playing) { const i = this.guess.map(v => v != null).lastIndexOf(true); if (i >= 0) { this.guess[i] = null; LS.sfx('back'); } }
          return true;
        case 'Space': case 'Enter': {
          if (e.repeat) return true;
          const kind = this.menuKind();
          if (this.state === 'ready') this.begin();
          else if (kind === 'pause') this.doAction('resume', now);
          else if (kind === 'gameover') this.doAction('newgame', now);
          else if (this.state === 'gameover') this.menuShown = true;
          else if (playing) {
            if (e.code === 'Space') { const i = this.guess.indexOf(null); if (i >= 0) this.placeAt(i); else this.submit(); }
            else if (!this.submit()) LS.sfx('wall');
          }
          return true;
        }
        case 'KeyP': case 'Escape':
          if (this.state === 'gameover') { if (this.menuShown) { LS.sfx('back'); this.menuShown = false; } else { LS.sfx('ui'); this.menuShown = true; } }
          else if (this.paused) this.doAction('resume', now);
          else if (this.state === 'play') { LS.sfx('ui'); this.pause(); }
          return true;
      }
      return false;
    }

    /* ---- rendering */
    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      const N = this.N;
      if (this.state === 'ready') { LS.startButton.draw(s, (1 + N) / 2, now); return; }
      const on = (period, duty = period / 2) => now % period < duty;
      const playing = this.state === 'play';
      // column 1: the colors, the chosen one blinking
      COLORS.forEach((col, i) => { if (!playing || i !== this.sel || on(SEL_BLINK_MS * 2)) s.set(1, i, col); });
      // the guesses so far, with their hints (red first, then white, from row 4 up)
      this.history.forEach((h, k) => {
        const c = this.turnCol(k);
        h.guess.forEach((v, r) => s.set(c, r, v));
        const n = this.hintsShown(k);
        for (let j = 0; j < n; j++) s.set(c, ROWS - 1 - j, j < h.exact ? RED : WHITE);
      });
      // the guess being made: set pegs solid, empty ones flash the chosen color; when full, the hint area blinks green
      if (playing && !this.checking && this.history.length < TURNS) {
        const c = this.turnCol(this.history.length);
        this.guess.forEach((v, r) => {
          if (v != null) s.set(c, r, v);
          else if (on(SLOT_FLASH_MS, SLOT_ON_MS)) s.set(c, r, COLORS[this.sel]);
        });
        if (!this.guess.includes(null) && on(READY_BLINK_MS * 2))
          for (let r = HINT_ROW; r < ROWS; r++) s.set(c, r, GREEN);
      }
      // the code column: the cover, turned over from the bottom at the end. A win: the code blinks green above it.
      const shown = this.state === 'reveal' ? this.revealed : this.state === 'gameover' ? LEN : 0;
      for (let r = 0; r < LEN; r++) s.set(this.SC, r, r < shown ? this.secret[r] : WHITE);
      if (this.state === 'gameover' && !this.menuShown && on(800, 500))
        for (let r = HINT_ROW; r < ROWS; r++) s.set(this.SC, r, this.won ? GREEN : RED);
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    scoreBoard() {
      const n = this.history ? this.history.length : 0;
      const sub = this.state === 'ready' || !this.history ? '' :
        this.state === 'gameover' ? (this.won ? `Cracked in ${n}` : 'Not cracked') : `Guess ${Math.min(n + 1, TURNS)} of ${TURNS}`;
      return { value: n, best: this.best != null ? this.best : '-', sub };
    }
    describe() {
      switch (this.state) {
        case 'exited': return 'Exited';
        case 'ready': return `Ready: tap the green square to start` + (this.best != null ? ` · Best ${this.best} guesses` : '');
        case 'reveal': return 'The code turns over…';
        case 'gameover': {
          const n = this.history.length;
          return this.won ? `Cracked in ${n} guess${n === 1 ? '' : 'es'}` + (this.newBest ? ' · new best!' : this.best != null ? ` · Best ${this.best}` : '')
                          : 'Not cracked: the code is shown on the right';
        }
      }
      const h = this.history[this.history.length - 1];
      const last = h ? ` · last: ${h.exact} red, ${h.partial} white` : '';
      return (this.paused ? 'Paused · ' : '') + `Guess ${this.history.length + 1} of ${TURNS}` + last;
    }
  }
  return new CodeGame();
})();
