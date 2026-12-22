/* BLAST: shoot colors into a stack that keeps coming closer. Played from the front of the instrument.
 *
 * The stack hangs from the right end (the last column) and grows to the left, toward the shooter; each of
 * the 8 rows is a lane. Column 1 holds the white aiming pad, column 2 the blinking colored pixel next to it:
 * touch or slide up and down column 1 to move both to another lane, then tap the colored pixel to shoot it
 * to the right along its lane. It sticks to the front (left end) of that lane's stack.
 * Three or more of a color touching each other, in any shape (side by side along a lane or across lanes),
 * explode: the group goes, and so do all 8 pads around each of its pixels, whatever their color. A group of
 * BIG or more makes a bigger explosion that also takes every other pad of the next ring out (those 2 pads
 * away straight or diagonally). Whatever is left behind a gap falls back toward the right end to close it,
 * which can join more groups (a chain: more points). A new line comes every LINE_MS, counted down by beeps and by the bar in column 0 (PER-SPL-SET .. SWITCH 2).
 * The game ends when the stack reaches column 2. Pause: SPLIT.
 *
 * Lanes: lanes[r] lists the colors of row r from the right end: index i is on column N - i.
 */
'use strict';
const Blast = (() => {
  const { ROWS, C, textWidth, clamp } = LS;
  const { OFF, RED, YELLOW, GREEN, BLUE, MAGENTA, WHITE } = C;

  const COLORS = [RED, YELLOW, GREEN, BLUE, MAGENTA];
  const LINE_MS = 6000;            // a new line this often
  const START_LINES = 3;
  const SHOT_MS = 22;              // flight time per column
  const CLEAR_MS = 420;            // the explosion: the group flashes, then the blast spreads out
  const RING1_MS = 120, RING2_MS = 230;   // when the blast reaches the first and second ring
  const MATCH = 3;                 // groups of this many or more explode
  const BIG = 4;                   // groups of this many or more make the bigger explosion
  const CELL_POINTS = 10;          // per cell, times the chain step
  const SLIDE_JOIN_MS = 90;        // column 2 ignores touches while column 1 is held and this long after (a slide drifting over)
  const AMMO_BLINK_MS = 300;       // the colored pixel blinks: tap it to shoot
  const TIMER_PADS = [7, 6, 5, 4, 3, 2];   // column 0: PER-SPL-SET .. SWITCH 2
  const WIPE_MS = 45, TICKER_MS = 80, SCORE_HOLD_MS = 2200;
  const MENUS = {
    pause:    { top: ['resume', 'restart', null], bottom: ['mute', 'games', 'exit'] },
    gameover: { top: ['newgame', null, null],     bottom: ['mute', 'games', 'exit'] },
  };
  const pick = a => a[Math.floor(Math.random() * a.length)];
  // Explosions made of beeps (no noise): a falling zap and a quick tumbling arpeggio; the big one adds a
  // second, lower zap, a longer tumble and a deep thump. Each step of a chain sounds a whole tone higher.
  const boom = (big, chain) => {
    const s = LS.sound, k = Math.pow(2, 2 * Math.min(chain - 1, 5) / 12), f = a => a.map(x => x * k);
    s.tone(1046 * k, 90, { to: 262 * k, vol: .35 });
    s.notes(f([784, 622, 523, 392, 311]), 32, { type: 'triangle', vol: .4, at: 40 });
    s.tone(196 * k, 160, { type: 'triangle', to: 65, vol: .55, at: 20 });
    if (!big) return;
    s.tone(1568 * k, 140, { to: 196 * k, vol: .3, at: 110 });
    s.notes(f([1046, 880, 698, 587, 466, 392, 311, 262]), 30, { vol: .22, at: 150 });
    s.tone(98, 320, { type: 'triangle', to: 41, vol: .7, at: 140 });
  };

  class BlastGame {
    constructor() {
      this.id = 'blast'; this.title = 'Blast'; this.rotatedView = false;
      this.t = 0; this.lastReal = performance.now();
      try { this.best = +localStorage.getItem('lsgames.blast.best') || 0; } catch (e) { this.best = 0; }
    }
    setGeometry(geo) { this.N = geo.N; this.maxLen = geo.N - 2; }     // the stack may fill columns 3..N
    cellZone(c, r) { return c === 0 ? 'system' : c <= 2 ? 'pad' : ''; }
    cellTitle(c, r) {
      if (c === 0) return TIMER_PADS.includes(r) ? 'Time to the next line' : '';
      if (c === 1) return 'Touch or slide up and down to aim';
      if (c === 2) return r === this.sr ? 'Tap the blinking color to shoot it' : '';
      return '';
    }
    labels() { return [[1, 2, 'aim · shoot'], [3, this.N, 'stack']]; }

    /* ---- state */
    start() {
      this.lanes = Array.from({ length: ROWS }, () => []);
      this.score = 0; this.cleared = 0; this.linesIn = 0;
      this.sr = 3; this.ammo = null; this.shot = null; this.clearing = null; this.pendingLines = 0;
      this.touches = new Set(); this.upAt = null;
      this.paused = false; this.resuming = false; this.exitHold = null; this.menuShown = false;
      this.lastSec = null;
      this.state = 'ready';
    }
    begin() {
      this.start();
      for (let i = 0; i < START_LINES; i++) this.pushLine();
      this.ammo = this.pickColor();
      this.nextLine = this.t + LINE_MS;
      LS.sfx('start');
      this.state = 'play';
    }
    // The next color to shoot: one that is in the stack (any color while it is empty)
    pickColor() {
      const present = [...new Set(this.lanes.flat())];
      return pick(present.length ? present : COLORS);
    }
    // A new line at the right end, its colors chosen so it makes no group of three: lane by lane, a color
    // whose group (with what is already there) stays smaller than MATCH
    pushLine() {
      this.lanes.forEach(l => l.unshift(undefined));
      for (let r = 0; r < ROWS; r++) {
        const ok = COLORS.filter(c => { this.lanes[r][0] = c; return this.groupAt(r, 0).length < MATCH; });
        this.lanes[r][0] = pick(ok.length ? ok : COLORS);
      }
      this.linesIn++;
      if (this.lanes.some(l => l.length > this.maxLen)) this.gameOver();
    }
    // The group of one color that (r, i) belongs to: neighbours along the lane (i ± 1) and across (r ± 1, same i)
    groupAt(r, i) {
      const L = this.lanes, color = L[r][i], seen = new Set([r * 100 + i]), todo = [[r, i]];
      if (color === undefined) return [];
      while (todo.length) {
        const [a, b] = todo.pop();
        for (const [x, y] of [[a, b - 1], [a, b + 1], [a - 1, b], [a + 1, b]]) {
          if (x < 0 || x >= ROWS || y < 0 || L[x][y] !== color || seen.has(x * 100 + y)) continue;
          seen.add(x * 100 + y); todo.push([x, y]);
        }
      }
      return [...seen];
    }
    // All cells in groups of MATCH or more
    findMatches() {
      const hit = new Set(), done = new Set();
      this.lanes.forEach((l, r) => l.forEach((_, i) => {
        if (done.has(r * 100 + i)) return;
        const g = this.groupAt(r, i);
        for (const k of g) done.add(k);
        if (g.length >= MATCH) for (const k of g) hit.add(k);
      }));
      return hit;
    }
    // The explosion of every group of MATCH or more: the groups, the pads all round them (ring1), and for big
    // groups every other pad of the next ring (ring2: 2 pads away, straight or diagonally). Null if none.
    explosion(chain) {
      const L = this.lanes, has = (x, y) => x >= 0 && x < ROWS && y >= 0 && L[x][y] !== undefined;
      const groups = [], done = new Set();
      L.forEach((l, r) => l.forEach((_, i) => {
        if (done.has(r * 100 + i)) return;
        const g = this.groupAt(r, i);
        for (const k of g) done.add(k);
        if (g.length >= MATCH) groups.push(g);
      }));
      if (!groups.length) return null;
      const group = new Set(groups.flat()), ring1 = new Set(), ring2 = new Set();
      for (const g of groups) for (const k of g) {
        // ring2 alternates on one checkerboard per group (anchored on its first pixel), so it stays every other
        // pad even along a long group
        const r = Math.floor(k / 100), i = k % 100, ar = Math.floor(g[0] / 100), ai = g[0] % 100;
        for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
          const x = r + dx, y = i + dy, d = Math.max(Math.abs(dx), Math.abs(dy)), key = x * 100 + y;
          if (!d || !has(x, y) || group.has(key)) continue;
          if (d === 1) ring1.add(key);
          else if (g.length >= BIG && (x - ar + y - ai) % 2 === 0) ring2.add(key);
        }
      }
      for (const k of ring1) ring2.delete(k);
      const big = groups.some(g => g.length >= BIG);
      boom(big, chain);
      return { group, ring1, ring2, hit: new Set([...group, ...ring1, ...ring2]), big, start: this.t, chain };
    }
    shoot() {
      if (this.state !== 'play' || this.paused || this.resuming || !this.ammo || this.shot) return;
      this.shot = { r: this.sr, color: this.ammo, col: 2 };
      this.ammo = null;
      LS.sfx('shot');
    }
    land() {
      const { r, color } = this.shot, l = this.lanes[r];
      this.shot = null;
      if (this.N - l.length < 3) return this.gameOver();        // no room left in front of the shooter
      l.push(color);
      this.clearing = this.explosion(1);
      if (this.clearing) return;
      LS.sfx('wall');
      this.ammo = this.pickColor();
    }
    finishClear() {
      const { hit, chain } = this.clearing;
      this.lanes = this.lanes.map((l, r) => l.filter((_, i) => !hit.has(r * 100 + i)));   // the rest move up
      this.score += hit.size * CELL_POINTS * chain;
      this.cleared += hit.size;
      this.clearing = this.explosion(chain + 1);
      if (this.clearing) return;
      for (; this.pendingLines > 0 && this.state === 'play'; this.pendingLines--) { this.pushLine(); LS.sfx('land'); }
      if (this.state === 'play') this.ammo = this.pickColor();
    }
    gameOver() {
      this.shot = null; this.clearing = null;
      LS.sfx('over');
      this.state = 'gameover'; this.goStart = this.t; this.menuShown = false;
      this.newBest = this.score > this.best;
      if (this.newBest) { this.best = this.score; try { localStorage.setItem('lsgames.blast.best', String(this.best)); } catch (e) {} }
    }
    pause() { this.paused = true; this.resuming = false; this.touches.clear(); this.upAt = null; }
    exit() { LS.sfx('exit'); this.paused = false; this.resuming = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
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
      LS.resumeTick(this, now);
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.paused || this.resuming || this.state === 'exited' || this.state === 'ready') return;
      const t = (this.t += dt);
      if (this.state === 'gameover') {
        if (!this.menuShown && t >= this.scoreDoneAt()) this.menuShown = true;
        return;
      }
      if (this.shot) {
        this.shot.col += dt / SHOT_MS;
        if (this.shot.col >= this.N - this.lanes[this.shot.r].length) this.land();
      }
      if (this.clearing && t - this.clearing.start >= CLEAR_MS) this.finishClear();
      if (this.state !== 'play') return;
      // the countdown to the next line: soft ticks, beeps for the last three seconds, then the line
      if (t >= this.nextLine) {
        this.nextLine += LINE_MS; this.lastSec = null;
        if (this.clearing) this.pendingLines++;
        else { LS.sfx('land'); this.pushLine(); }
        return;
      }
      const sec = Math.ceil((this.nextLine - t) / 1000);
      if (sec !== this.lastSec) {
        if (this.lastSec != null && sec < LINE_MS / 1000) LS.sfx(sec <= 3 ? 'count' : 'tick');
        this.lastSec = sec;
      }
    }

    /* ---- input */
    // Column 1 aims: a touch or a slide moves the shooter to that row. Column 2 shoots: a tap on the blinking
    // color, unless column 1 is held or was just let go (a slide drifting sideways).
    aimDown(r) {
      if (r !== this.sr) { this.sr = r; LS.sfx('move'); }
      this.touches.add(r);
    }
    aimUp(r, now) { if (this.touches.delete(r) && !this.touches.size) this.upAt = now; }
    fireDown(r, now) {
      if (this.touches.size || (this.upAt != null && now - this.upAt < SLIDE_JOIN_MS)) return;
      if (r === this.sr) this.shoot();
    }
    touchDown(c, r) {
      const now = performance.now();
      if (this.state === 'exited' || c === 0) return;
      const kind = this.menuKind();
      if (kind) return this.doAction(LS.menu.at(this.menuSquares(kind), c, r), now, c, r);
      if (this.state === 'ready') { if (LS.startButton.at((1 + this.N) / 2, c, r)) this.begin(); return; }
      if (this.state === 'gameover') { if (c >= 3) { LS.sfx('ui'); this.menuShown = true; } return; }
      if (c === 1) this.aimDown(r);
      else if (c === 2) this.fireDown(r, now);
    }
    touchUp(c, r) {
      if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null;
      if (c === 1) this.aimUp(r, performance.now());
    }
    touchY() {}
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'mute': LS.sound.toggle(); break;
        case 'resume': this.paused = false; this.resuming = true; this.resumeEnd = now + 1500; break;
        case 'restart': case 'newgame': this.begin(); break;
        case 'games': this.host.selectGame('home'); break;
        case 'exit': this.exitHold = { c, r, t: now }; break;
      }
    }
    key(e) {
      const now = performance.now();
      const playing = this.state === 'play' && !this.paused;
      switch (e.code) {
        case 'KeyM': LS.sound.toggle(); return true;
        case 'ArrowUp': case 'ArrowDown':
          if (playing) { const r = clamp(this.sr + (e.code === 'ArrowUp' ? 1 : -1), 0, ROWS - 1); if (r !== this.sr) { this.sr = r; LS.sfx('move'); } }
          return true;
        case 'ArrowRight': case 'Space': case 'Enter': {
          if (e.repeat) return true;
          const kind = this.menuKind();
          if (this.state === 'ready') this.begin();
          else if (kind === 'pause') this.doAction('resume', now);
          else if (kind === 'gameover') this.doAction('newgame', now);
          else if (this.state === 'gameover') this.menuShown = true;
          else this.shoot();
          return true;
        }
        case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now);
          else if (this.state === 'play' && !this.resuming) { LS.sfx('ui'); this.pause(); }
          return true;
      }
      return false;
    }

    /* ---- texts, the right way up from the front: the score runs in from the right and out to the left */
    tickerStart() { return this.goStart + (this.N - 2) * WIPE_MS + 300; }
    // the final score slides in from the right and stops in the middle (one too wide for the surface runs through)
    scoreTargetX() { const str = String(this.score); return textWidth(str) <= this.N ? LS.textCenterX(str, this.N) : 1 - textWidth(str); }
    tickerX() { return Math.max(this.scoreTargetX(), this.N + 1 - Math.floor((this.t - this.tickerStart()) / TICKER_MS)); }
    scoreDoneAt() {
      const fits = textWidth(String(this.score)) <= this.N;
      return this.tickerStart() + (this.N + 1 - this.scoreTargetX()) * TICKER_MS + (fits ? SCORE_HOLD_MS : 0);
    }

    /* ---- rendering */
    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      const N = this.N;
      if (this.state === 'ready') { LS.startButton.draw(s, (1 + N) / 2, now); return; }
      const blink = ms => Math.floor(now / ms) % 2 === 0;
      // the stack (wiped from the shooter's end at game over)
      const wipe = this.state === 'gameover' ? 3 + Math.floor((this.t - this.goStart) / WIPE_MS) : 0;
      this.lanes.forEach((l, r) => l.forEach((v, i) => {
        const c = N - i;
        if (c < 3 || c < wipe) return;
        const x = this.clearing, k = r * 100 + i;
        if (x && x.hit.has(k)) {
          // the group flashes white, then the blast spreads: first ring, then the second (yellow, then white)
          const e = this.t - x.start;
          if (x.group.has(k)) v = e < RING1_MS ? (Math.floor(e / 40) % 2 ? OFF : WHITE) : WHITE;
          else if (x.ring1.has(k) && e >= RING1_MS) v = e < RING1_MS + 60 ? YELLOW : WHITE;
          else if (x.ring2.has(k) && e >= RING2_MS) v = e < RING2_MS + 60 ? YELLOW : WHITE;
        }
        s.set(c, r, v);
      }));
      if (this.state === 'gameover') {
        if (!this.menuShown && this.t >= this.tickerStart())
          s.drawText(String(this.score), this.tickerX(), () => this.newBest ? YELLOW : WHITE, 1, N);
      } else {
        if (this.shot) s.set(clamp(Math.floor(this.shot.col), 3, N), this.shot.r, this.shot.color);
        s.set(1, this.sr, WHITE);
        if (this.ammo && Math.floor(now / AMMO_BLINK_MS) % 2 === 0) s.set(2, this.sr, this.ammo);
        // column 0: the time left to the next line, yellow, red for the last 3 seconds
        const left = Math.max(0, this.nextLine - this.t);
        const n = Math.ceil(left / LINE_MS * TIMER_PADS.length);
        TIMER_PADS.forEach((r, i) => { if (i < n) s.set(0, r, left <= 3000 ? RED : YELLOW); });
        if (this.resuming) s.drawText(String(clamp(Math.ceil((this.resumeEnd - now) / 500), 1, 3)), Math.floor((N + 1) / 2) - 1, () => WHITE, 1, N);
      }
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    scoreBoard() {
      const next = this.state === 'play' ? ` · next line in ${Math.max(0, Math.ceil((this.nextLine - this.t) / 1000))} s` : '';
      return { value: this.score, best: this.best, sub: `Cleared ${this.cleared}${next}` };
    }
    describe() {
      switch (this.state) {
        case 'exited': return 'Exited';
        case 'ready': return `Ready: tap the green square to start · Best ${this.best}`;
        case 'gameover': return `Game over · Score ${this.score}` + (this.newBest ? ' · new best!' : ` · Best ${this.best}`);
      }
      const front = Math.min(...this.lanes.map(l => this.N - l.length));
      const stats = `Score ${this.score} · Cleared ${this.cleared} · the stack is ${front - 2} column${front - 2 === 1 ? '' : 's'} away`;
      return (this.paused ? 'Paused · ' : '') + stats;
    }
  }
  return new BlastGame();
})();
