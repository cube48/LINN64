/* ROCKET: a space shooter played from the front of the instrument. Aliens come from the right.
 *
 * The rocket is 2 white pixels (columns 2-3) in one row. Slide or tap in column 1 to move it to that row.
 * The fire pad is the lower right corner pixel (red): tap it to fire, hold to keep firing.
 * Tap anywhere else in space (column 5 on) to pause. Columns 2-4 ignore touches.
 * Column 0 shows the spare rockets (white, from the top).
 * Aliens, by color:
 *   cyan     drifter: flies straight in
 *   lime     weaver: zigzags across the rows
 *   magenta  heavy: 2x2, takes two hits (pink after the first)
 *   orange   gunner: stops, follows your row and fires orange shots
 * Hit aliens burst into a star, an X, a plus or a ring; the rocket bursts into a big star or a half ring.
 */
'use strict';
const Rocket = (() => {
  const { ROWS, C, textWidth, clamp } = LS;
  const { WHITE, CYAN, LIME, MAGENTA, PINK, RED, ORANGE, BLUE, YELLOW } = C;

  const DEAD_TO = 4;
  const FIRE_W = 1, FIRE_H = 1;            // fire pad: the last FIRE_W columns, bottom FIRE_H rows
  const MAGAZINE = [7, 6, 5, 4, 3, 2, 1];  // c0r8 .. c0r2
  // Extra rocket at 2000 points, then each further one needs 1500 more points than the last gap
  // (2000, 5500, 10500, ...), and at most 3 spares are kept.
  const LIVES = 3, MAX_SPARES = 3, FIRST_EXTRA = 2000, EXTRA_GROWTH = 1500;
  const SHOT_MS = 30, FIRE_COOLDOWN_MS = 220, MAX_SHOTS = 3;
  const ENEMY_SHOT_MS = 120;
  const KILLS_PER_LEVEL = 20;
  const HIT_MS = 1300, INVULNERABLE_MS = 1600;
  const SCORE_SLIDE_MS = 70, SCORE_HOLD_MS = 2200;
  const TYPES = {
    drifter: { color: CYAN,    hp: 1, points: 10, speed: 1.0 },
    weaver:  { color: LIME,    hp: 1, points: 15, speed: 1.15 },
    heavy:   { color: MAGENTA, hp: 2, points: 30, speed: 1.7, size: 2 },
    gunner:  { color: ORANGE,  hp: 1, points: 25, speed: 0.9 },
  };
  const WEAVE = [0, 1, 1, 0, -1, -1];
  const MENUS = {
    pause:    { top: ['resume', 'restart', null], bottom: ['mute', 'games', 'exit'] },
    gameover: { top: ['newgame', null, null],     bottom: ['mute', 'games', 'exit'] },
  };

  // Explosion patterns: offsets at ring k (1, 2, 3 ...)
  const ring = k => { const out = []; for (let dx = -k; dx <= k; dx++) for (let dy = -k; dy <= k; dy++) {
    const d = Math.hypot(dx, dy); if (d > k - 0.5 && d <= k + 0.5) out.push([dx, dy]); } return out; };
  const PATTERNS = {
    star:  k => [[k, 0], [-k, 0], [0, k], [0, -k], [k, k], [k, -k], [-k, k], [-k, -k]],
    x:     k => [[k, k], [k, -k], [-k, k], [-k, -k]],
    plus:  k => [[k, 0], [-k, 0], [0, k], [0, -k]],
    ring,
    half:  k => ring(k).filter(([dx]) => dx >= 0),          // opens toward the aliens
  };
  const ALIEN_BURSTS = ['star', 'x', 'plus', 'ring'];
  const ROCKET_BURSTS = ['star', 'half'];
  // Phases of a burst: [until ms, ring, color]; 'own' = the alien's color.
  const ALIEN_PHASES = [[70, 0, WHITE], [150, 1, 'own'], [240, 2, ORANGE], [320, 2, RED]];
  const ROCKET_PHASES = [[100, 0, WHITE], [250, 1, YELLOW], [420, 2, ORANGE], [620, 3, ORANGE], [850, 3, RED]];

  class RocketGame {
    constructor() {
      this.id = 'rocket'; this.title = 'Rocket'; this.rotatedView = false;
      this.t = 0; this.lastReal = performance.now();
      try { this.best = +localStorage.getItem('lsgames.rocket.best') || 0; } catch (e) { this.best = 0; }
    }
    setGeometry(geo) { this.N = geo.N; this.fireL = geo.N - FIRE_W + 1; }
    inFire(c, r) { return c >= this.fireL && c <= this.N && r >= 0 && r < FIRE_H; }
    cellZone(c, r) {
      if (c === 0) return 'system';
      if (c === 1 || this.inFire(c, r)) return 'pad';
      if (c <= DEAD_TO) return 'dead';
      return 'ctrl';
    }
    cellTitle(c, r) {
      if (c === 0) return MAGAZINE.includes(r) ? 'Spare rockets' : '';
      if (c === 1) return 'Move the rocket here';
      return this.inFire(c, r) ? 'Fire (hold to keep firing)' : '';
    }
    labels() { return [[1, 1, 'move'], [2, DEAD_TO, 'rocket'], [DEAD_TO + 1, this.fireL - 1, 'space · tap to pause'], [this.fireL, this.N, 'fire: pad']]; }

    /* ---- state */
    start() {
      this.score = 0; this.lives = LIVES; this.level = 1; this.kills = 0; this.extraGap = FIRST_EXTRA; this.nextExtra = FIRST_EXTRA;
      this.row = 4; this.touches = new Map(); this.touchSeq = 0; this.fireTouches = new Set(); this.fireKey = false;
      this.clearField();
      this.stars = Array.from({ length: 4 }, () => ({ c: 5 + Math.floor(Math.random() * (this.N - 5)), r: FIRE_H + Math.floor(Math.random() * (ROWS - FIRE_H)), next: 0 }));
      this.paused = false; this.resuming = false; this.exitHold = null; this.menuShown = false;
      this.invulnerableUntil = 0;
      this.state = 'ready';
    }
    clearField() { this.enemies = []; this.shots = []; this.eshots = []; this.bursts = []; this.lastFire = -1e9; this.nextSpawn = this.t + 600; }
    begin() { LS.sfx('start'); this.state = 'play'; this.clearField(); }
    get pace() { return Math.pow(0.92, this.level - 1); }          // smaller = faster
    addScore(n) {
      this.score += n;
      if (this.score >= this.nextExtra) {
        this.extraGap += EXTRA_GROWTH; this.nextExtra += this.extraGap;
        if (this.lives - 1 < MAX_SPARES) { this.lives++; LS.sfx('powerCatch'); }
      }
    }
    pause() { this.paused = true; this.resuming = false; this.fireTouches.clear(); }
    exit() { LS.sfx('exit'); this.paused = false; this.resuming = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
    deviceLeft() { if (['play', 'hit'].includes(this.state)) this.pause(); }
    menuKind() {
      if (this.state === 'gameover' && this.menuShown) return 'gameover';
      if (this.paused) return 'pause';
      return null;
    }
    menuSquares(kind) { return LS.menu.squares((1 + this.N) / 2, MENUS[kind]); }
    canPlay() { return this.state === 'play' && !this.paused && !this.resuming; }

    /* ---- entities */
    spawn() {
      const L = this.level, roll = Math.random();
      const type = L >= 3 && roll < 0.2 ? 'gunner' : L >= 2 && roll < 0.4 ? 'heavy' : roll < 0.6 ? 'weaver' : 'drifter';
      const T = TYPES[type], size = T.size || 1;
      const r = Math.floor(Math.random() * (ROWS - size + 1));
      // rows next to the fire pad enter from its left edge
      const c = r < FIRE_H ? this.fireL - size : this.N - size + 1;
      const e = { type, hp: T.hp, size, c, r, base: r, step: 0, period: Math.max(70, 260 * T.speed * this.pace), next: this.t };
      if (type === 'gunner') { e.stopCol = Math.min(c, this.N - 3 - Math.floor(Math.random() * 5)); e.leaveAt = Infinity; e.fireAt = 0; }
      if (this.blocked(e, e.c, e.r)) return;               // no room right now
      this.enemies.push(e);
    }
    covers(e, c, r) { return c >= e.c && c < e.c + e.size && r >= e.r && r < e.r + e.size; }
    enemyAt(c, r) { return this.enemies.find(e => !e.dead && this.covers(e, c, r)); }
    // Another alien or the fire pad is in the way.
    blocked(e, c, r) {
      for (let i = 0; i < e.size; i++) for (let j = 0; j < e.size; j++) if (this.inFire(c + i, r + j)) return true;
      return this.enemies.some(o => o !== e && !o.dead && c < o.c + o.size && o.c < c + e.size && r < o.r + o.size && o.r < r + e.size);
    }
    burst(c, r, pattern, phases, color) { this.bursts.push({ c, r, pattern, phases, color, t: this.t }); }
    hitEnemy(e) {
      e.hp--;
      if (e.hp > 0) { LS.sfx('tough'); e.flash = this.t; return; }
      e.dead = true; this.kills++;
      this.addScore(TYPES[e.type].points * this.level);
      const pattern = ALIEN_BURSTS[Math.floor(Math.random() * ALIEN_BURSTS.length)];
      this.burst(e.c + (e.size - 1) / 2, e.r + (e.size - 1) / 2, pattern, ALIEN_PHASES, TYPES[e.type].color);
      LS.sfx('boom');
      if (this.kills % KILLS_PER_LEVEL === 0) { this.level++; LS.sfx('level'); }
    }
    rocketAt(c, r) { return r === this.row && (c === 2 || c === 3); }
    rocketHit() {
      if (this.t < this.invulnerableUntil || this.state !== 'play') return;
      LS.sfx('lose');
      this.lives--;
      this.burst(2.5, this.row, ROCKET_BURSTS[Math.floor(Math.random() * ROCKET_BURSTS.length)], ROCKET_PHASES, WHITE);
      this.state = 'hit'; this.hitAt = this.t;
    }
    fire() {
      if (!this.canPlay() || this.t - this.lastFire < FIRE_COOLDOWN_MS || this.shots.length >= MAX_SHOTS) return;
      this.lastFire = this.t;
      const s = { c: 4, r: this.row, next: this.t + SHOT_MS };
      LS.sfx('shot');
      if (!this.shotHits(s)) this.shots.push(s);
    }
    // A player shot at its cell: hits an alien or an alien shot. Returns true if it is used up.
    shotHits(s) {
      if (this.inFire(s.c, s.r)) return true;
      const e = this.enemyAt(s.c, s.r);
      if (e) { this.hitEnemy(e); return true; }
      const i = this.eshots.findIndex(b => b.c === s.c && b.r === s.r);
      if (i >= 0) { this.eshots.splice(i, 1); this.addScore(5); this.burst(s.c, s.r, 'plus', ALIEN_PHASES.slice(0, 2), ORANGE); return true; }
      return false;
    }

    /* ---- clock */
    update(now) {
      const dt = Math.min(100, now - this.lastReal); this.lastReal = now;
      LS.resumeTick(this, now);
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.paused || this.resuming || this.state === 'exited') return;
      const t = (this.t += dt);
      for (const s of this.stars) {                     // slow background stars
        if (t >= s.next) { s.next = t + 420; if (--s.c < 5) { s.c = this.N; s.r = FIRE_H + Math.floor(Math.random() * (ROWS - FIRE_H)); } }
      }
      this.bursts = this.bursts.filter(b => t - b.t < b.phases[b.phases.length - 1][0]);
      if (this.state === 'hit') {
        if (t - this.hitAt >= HIT_MS) {
          if (this.lives > 0) { this.clearField(); this.state = 'play'; this.invulnerableUntil = t + INVULNERABLE_MS; }
          else this.gameOver();
        }
        return;
      }
      if (this.state === 'gameover') { if (!this.menuShown && t >= this.scoreDoneAt()) this.menuShown = true; return; }
      if (this.state !== 'play') return;

      if (this.fireTouches.size || this.fireKey) this.fire();     // holding fires again after the cooldown
      // player shots
      for (const s of this.shots) {
        while (!s.done && t >= s.next) {
          s.next += SHOT_MS; s.c++;
          if (s.c > this.N || this.shotHits(s)) s.done = true;
        }
      }
      this.shots = this.shots.filter(s => !s.done);
      // alien shots
      for (const b of this.eshots) {
        while (!b.done && t >= b.next) {
          b.next += ENEMY_SHOT_MS * Math.max(0.6, this.pace); b.c--;
          if (this.rocketAt(b.c, b.r)) { b.done = true; this.rocketHit(); }
          else if (b.c < 2) b.done = true;
          else { const i = this.shots.findIndex(s => s.c === b.c && s.r === b.r); if (i >= 0) { this.shots.splice(i, 1); b.done = true; this.addScore(5); } }
        }
      }
      this.eshots = this.eshots.filter(b => !b.done);
      if (this.state !== 'play') return;
      // aliens
      for (const e of this.enemies) {
        while (!e.dead && t >= e.next) {
          e.next += e.period;
          this.moveEnemy(e, t);
          if (e.dead) break;
          for (const s of this.shots) if (!s.done && this.covers(e, s.c, s.r)) { s.done = true; this.hitEnemy(e); if (e.dead) break; }
          if (!e.dead && (this.covers(e, 2, this.row) || this.covers(e, 3, this.row))) { e.dead = true; this.rocketHit(); }
          if (e.c + e.size - 1 < 2) e.dead = true;     // flew past
        }
      }
      this.enemies = this.enemies.filter(e => !e.dead);
      this.shots = this.shots.filter(s => !s.done);
      if (t >= this.nextSpawn) { this.spawn(); this.nextSpawn = t + Math.max(330, 1150 * this.pace) * (0.7 + Math.random() * 0.6); }
    }
    moveEnemy(e, t) {
      e.step++;
      if (e.type === 'weaver') {
        const r = clamp(e.base + WEAVE[e.step % WEAVE.length], 0, ROWS - 1);
        if (!this.blocked(e, e.c - 1, r)) e.r = r;
        e.c--;
        return;
      }
      if (e.type === 'gunner') {
        if (e.c > e.stopCol || t >= e.leaveAt) { e.c--; return; }
        if (e.leaveAt === Infinity) { e.leaveAt = t + 6000; e.fireAt = t + 500; }
        // hover: follow the rocket's row, fire along it
        const dr = Math.sign(this.row - e.r);
        if (dr && !this.blocked(e, e.c, e.r + dr)) e.r += dr;
        if (t >= e.fireAt) {
          e.fireAt = t + Math.max(700, 1600 * this.pace);
          this.eshots.push({ c: e.c - 1, r: e.r, next: t + ENEMY_SHOT_MS });
          LS.sfx('eshot');
        }
        return;
      }
      e.c--;
    }
    gameOver() {
      LS.sfx('over');
      this.state = 'gameover'; this.goStart = this.t; this.menuShown = false;
      if (this.score > this.best) { this.best = this.score; try { localStorage.setItem('lsgames.rocket.best', String(this.best)); } catch (e) {} }
    }

    /* ---- input */
    touchDown(c, r) {
      const now = performance.now();
      if (this.state === 'exited' || c === 0) return;
      if (c === 1) { this.touches.set(r, ++this.touchSeq); return this.track(); }
      const kind = this.menuKind();
      if (kind) { const a = LS.menu.at(this.menuSquares(kind), c, r); if (a) this.doAction(a, now, c, r); return; }
      if (c <= DEAD_TO) return;
      if (this.inFire(c, r)) {
        if (this.state === 'ready') return this.begin();
        this.fireTouches.add(c * ROWS + r); this.fire(); return;
      }
      if (this.state === 'ready') return this.begin();
      LS.sfx('ui');
      if (this.state === 'gameover') { this.menuShown = true; return; }
      if (!this.resuming) this.pause();
    }
    touchUp(c, r) {
      if (c === 1) { this.touches.delete(r); return this.track(); }
      this.fireTouches.delete(c * ROWS + r);
      if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null;
    }
    touchY() {}
    track() {   // the rocket goes to the row of the latest finger in column 1
      let best = null;
      for (const [r, seq] of this.touches) if (!best || seq > best.seq) best = { r, seq };
      if (best && this.state !== 'hit') this.row = best.r;
    }
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'resume': this.paused = false; this.resuming = true; this.resumeEnd = now + 1500; break;
        case 'restart': case 'newgame': this.start(); this.begin(); break;
        case 'games': this.host.selectGame('home'); break;
        case 'mute': LS.sound.toggle(); break;
        case 'exit': this.exitHold = { c, r, t: now }; break;
      }
    }
    key(e) {
      const now = performance.now();
      switch (e.code) {
        case 'KeyM': LS.sound.toggle(); return true;
        case 'ArrowUp': case 'KeyW': if (this.state !== 'hit') this.row = clamp(this.row + 1, 0, ROWS - 1); return true;
        case 'ArrowDown': case 'KeyS': if (this.state !== 'hit') this.row = clamp(this.row - 1, 0, ROWS - 1); return true;
        case 'Space': {
          if (e.repeat) return true;
          const kind = this.menuKind();
          if (this.state === 'ready') this.begin();
          else if (kind === 'pause') this.doAction('resume', now);
          else if (kind === 'gameover') this.doAction('newgame', now);
          else if (this.state === 'gameover') this.menuShown = true;
          else { this.fireKey = true; this.fire(); }
          return true;
        }
        case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now);
          else if (['play', 'hit'].includes(this.state) && !this.resuming) { LS.sfx('ui'); this.pause(); }
          return true;
      }
      return false;
    }
    keyUp(e) { if (e.code === 'Space') { this.fireKey = false; return true; } return false; }

    /* ---- final score: slides in from the right and stops in the middle of space */
    scoreTargetX() { return LS.textCenterX(String(this.score), this.N); }
    scoreX() { return Math.max(this.scoreTargetX(), this.N + 1 - Math.floor((this.t - this.goStart - 600) / SCORE_SLIDE_MS)); }
    scoreDoneAt() { return this.goStart + 600 + (this.N + 1 - this.scoreTargetX()) * SCORE_SLIDE_MS + SCORE_HOLD_MS; }

    /* ---- rendering */
    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      const t = this.t, N = this.N, blink = ms => Math.floor(now / ms) % 2 === 0;
      const center = Math.round((5 + this.fireL - 1) / 2);
      if (this.state === 'gameover') {
        if (!this.menuShown && t - this.goStart > 600) s.drawText(String(this.score), this.scoreX(), () => WHITE, 1, N);
      } else {
        for (const st of this.stars) s.set(st.c, st.r, BLUE);
        for (const e of this.enemies) {
          const color = e.type === 'heavy' && e.hp < TYPES.heavy.hp ? PINK : TYPES[e.type].color;
          const flash = e.flash != null && t - e.flash < 80;
          for (let i = 0; i < e.size; i++) for (let j = 0; j < e.size; j++) s.set(e.c + i, e.r + j, flash ? WHITE : color);
        }
        for (const b of this.eshots) s.set(b.c, b.r, ORANGE);
        for (const sh of this.shots) s.set(sh.c, sh.r, YELLOW);
        // rocket (blinks while it can't be hit)
        if (this.state !== 'hit' && (t >= this.invulnerableUntil || blink(100))) { s.set(2, this.row, WHITE); s.set(3, this.row, WHITE); }
        // bursts
        for (const b of this.bursts) {
          const age = t - b.t, ph = b.phases.find(p => age < p[0]);
          if (!ph) continue;
          const [, k, col] = ph, color = col === 'own' ? b.color : col;
          const offs = k === 0 ? [[0, 0]] : PATTERNS[b.pattern](k);
          for (const [dx, dy] of offs) {
            const c = Math.round(b.c + dx), r = Math.round(b.r + dy);
            if (c >= 2 && r >= 0 && r < ROWS && !this.inFire(c, r)) s.set(c, r, color);
          }
        }
        // fire pad: red, white for a moment after each shot
        const padColor = t - this.lastFire < 70 ? WHITE : RED;
        s.fillRect(this.fireL, N, 0, FIRE_H - 1, padColor);
        s.set(1, this.row, this.color || C.GREEN);                       // where your finger is
        if (this.state === 'ready') LS.startButton.draw(s, (1 + this.N) / 2, now);
        MAGAZINE.forEach((r, i) => { if (i < this.lives - 1) s.set(0, r, WHITE); });
      }
      if (this.resuming) s.drawText(String(clamp(Math.ceil((this.resumeEnd - now) / 500), 1, 3)), center - 1, () => WHITE, 5, this.fireL - 1);
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    scoreBoard() { return { value: this.score, best: this.best, sub: `Level ${this.level} · Rockets ${this.lives}` }; }
    describe() {
      switch (this.state) {
        case 'exited': return 'Exited';
        case 'ready': return `Ready: tap the green square or the fire pad to start · Best ${this.best}`;
        case 'gameover': return `Game over · Score ${this.score} · Best ${this.best}`;
        case 'hit': return 'Hit!';
      }
      return (this.paused ? 'Paused · ' : '') + `Level ${this.level} · Rockets ${this.lives} · Score ${this.score}`;
    }
  }
  return new RocketGame();
})();
