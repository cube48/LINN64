/* GOMOKU: four (or five) in a row, two players taking turns, standing in front of the instrument.
 *
 * The board is every pad between the players' columns: columns 2 to N-1, all 8 rows (14 x 8 on a 128,
 * 23 x 8 on a 200). Four stones of your color in a row, a column or a diagonal win the round (five with the
 * "In a row" setting; longer lines count too). A full board without one is a draw.
 * Colors first, as in Pong and Tic Tac Toe: player 1 chooses in column 1, player 2 in the last column. Each
 * column shows the rainbow (red at the top): tap a color (it blinks), tap it again to confirm. When both are
 * ready, the green start square blinks in the middle. Then two dice roll in the middle (each framed in its
 * player's color): the higher one starts the first round; after that the players take turns to start.
 * A turn: tap an empty pad, it blinks in your color; tap it again to place the stone (tap another pad to move
 * it). Whose turn it is: that player's column is lit in their color. The last stone placed flickers briefly.
 * Hints (optional): an empty pad that would win for a player, or give them an open line one short of a win
 * (both ends free, so it can no longer be stopped), blinks slowly in that player's color.
 * Pause: SPLIT, or a tap on a player's column.
 */
'use strict';
const Gomoku = (() => {
  const { ROWS, C } = LS;
  const { WHITE, OFF } = C;

  const PALETTE = [...LS.RAINBOW].reverse();      // row 0 (bottom) .. row 7 (top), red at the top
  const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];
  const SEL_BLINK_MS = 180, PREVIEW_MS = 180, BLINK_MS = 220;
  const LAST_PERIOD_MS = 1000, LAST_OFF_MS = 140;  // the last stone: briefly off once a second
  const HINT_MS = 600;                            // hints: slow blink
  const ROLL_MS = 1900, ROLLED_MS = 1500;         // dice rolling, then the result shown
  const WIN_MS = 2600, SCORE_MS = 1800;
  const STORE = 'lsgames.gomoku.hints', STORE_K = 'lsgames.gomoku.k';
  const WORDS = { 4: 'four', 5: 'five' };
  const MENUS = {
    select: { top: ['resume', null, null],         bottom: ['mute', 'games', 'exit'] },
    pause:  { top: ['resume', 'restart', 'colors'], bottom: ['mute', 'games', 'exit'] },
  };
  // Die pips in a 3 x 3 grid (x, y from the bottom left, 0..2)
  const PIPS = [null,
    [[1, 1]],
    [[0, 2], [2, 0]],
    [[0, 2], [1, 1], [2, 0]],
    [[0, 0], [0, 2], [2, 0], [2, 2]],
    [[0, 0], [0, 2], [1, 1], [2, 0], [2, 2]],
    [[0, 0], [0, 1], [0, 2], [2, 0], [2, 1], [2, 2]]];
  const d6 = () => 1 + Math.floor(Math.random() * 6);

  class GomokuGame {
    constructor() {
      this.id = 'gomoku'; this.title = 'Gomoku'; this.rotatedView = false;
      this.t = 0; this.lastReal = performance.now();
      this.players = [{ sel: null, conf: false, color: null }, { sel: null, conf: false, color: null }];
      let h = null, k = null;
      try { h = localStorage.getItem(STORE); k = localStorage.getItem(STORE_K); } catch (e) {}
      this.hints = h === 'on';
      this.k = k === '5' ? 5 : 4;        // the setting: stones in a row to win
      this.K = this.k;                   // the rule of the round being played
    }
    get colors() { return this.players.map(p => p.color); }
    get bothReady() { return this.players[0].conf && this.players[1].conf; }
    sideOf(c) { return c === 1 ? 0 : c === this.N ? 1 : -1; }      // the players' columns
    onBoard(c, r) { return c >= 2 && c <= this.N - 1 && r >= 0 && r < ROWS; }
    setGeometry(geo) {
      this.N = geo.N;
      this.cx = (1 + geo.N) / 2;
      // the dice: 7 x 7 each, rows 0-6, one or two columns apart around the middle
      const g0 = Math.floor(this.cx), g1 = Math.ceil(this.cx);
      this.diceX = [g0 - 7, g1 + 1];
      if (this.cells) this.clearBoard();
    }
    configure({ hints, k }) {
      if (hints != null) {
        this.hints = !!hints;
        try { localStorage.setItem(STORE, this.hints ? 'on' : 'off'); } catch (e) {}
      }
      if (k === 4 || k === 5) {
        this.k = k;
        try { localStorage.setItem(STORE_K, String(k)); } catch (e) {}
        // a round with stones on the board keeps its rule; the new one applies from the next round
        if (!(this.state === 'play' && this.stones > 0) && this.state !== 'won') this.K = k;
        this.relabel();
      }
      this.findHints();
    }
    relabel() { if (this.host && this.host.game === this && this.host.refreshLabels) this.host.refreshLabels(); }
    cellZone(c, r) { return c === 0 ? 'system' : this.onBoard(c, r) ? 'pad' : 'ctrl'; }
    cellTitle(c, r) {
      if (c === 0) return '';
      const side = this.sideOf(c);
      if (this.state === 'select') {
        if (side >= 0) return `Player ${side + 1}: tap a color, tap it again to confirm`;
        return this.bothReady && LS.startButton.at(this.cx, c, r) ? 'Tap to start' : 'Tap to open the menu';
      }
      if (side >= 0) return `Player ${side + 1}: lit when it is your turn · tap to pause`;
      return this.state === 'play' ? 'Tap to choose this pad, tap again to place your stone' : '';
    }
    labels() { return [[1, 1, 'P1'], [2, this.N - 1, `board: ${WORDS[this.K]} in a row`], [this.N, this.N, 'P2']]; }

    /* ---- state */
    start() {
      this.paused = false; this.exitHold = null;
      this.toSelect();
    }
    clearBoard() {
      this.cells = Array.from({ length: this.N + 1 }, () => Array(ROWS).fill(null));
      this.stones = 0; this.last = null; this.pre = null; this.line = null; this.hintMap = new Map();
    }
    // Choosing colors (as in Pong): last game's colors come preselected, waiting to be confirmed
    toSelect() {
      for (const p of this.players) { p.conf = false; p.sel = p.color != null ? PALETTE.indexOf(p.color) : null; }
      this.wins = [0, 0]; this.draws = 0; this.starter = 0;
      this.clearBoard();
      this.state = 'select';
    }
    colorTap(p, r) {
      const pl = this.players[p], other = this.players[1 - p], color = PALETTE[r];
      if (pl.conf) {                       // change of mind: un-confirm
        pl.conf = false;
        if (pl.sel === r) { LS.sfx('back'); return; }
      }
      if (other.conf && other.color === color) return;
      if (pl.sel === r) {
        pl.conf = true; pl.color = color; LS.sfx('confirm');
        if (!other.conf && other.sel != null && PALETTE[other.sel] === color) other.sel = null;
      } else { pl.sel = r; LS.sfx('pick', ROWS - 1 - r); }
    }
    // A new match: score 0:0, the dice decide who starts
    begin() {
      this.wins = [0, 0]; this.draws = 0;
      this.clearBoard();
      this.dice = [d6(), d6()]; this.rollAt = this.t; this.nextFlip = this.t;
      this.state = 'roll';
      LS.sfx('start');
    }
    updateRoll() {
      const e = this.t - this.rollAt;
      if (e >= ROLL_MS) {
        // the final throw: no tie
        while (this.dice[0] === this.dice[1]) this.dice = [d6(), d6()];
        this.starter = this.dice[0] > this.dice[1] ? 0 : 1;
        this.state = 'rolled'; this.endAt = this.t;
        LS.sfx('confirm');
        return;
      }
      if (this.t >= this.nextFlip) {
        // a new face, a little slower each time
        this.dice = this.dice.map(v => { let n; do n = d6(); while (n === v); return n; });
        this.nextFlip = this.t + 50 + 260 * Math.pow(e / ROLL_MS, 2);
        LS.sfx('tick');
      }
    }
    newRound() {
      this.clearBoard();
      this.K = this.k;
      this.turn = this.starter;
      this.relabel();
      this.state = 'play';
      LS.sfx('serve');
    }
    endRound() { this.state = 'won'; this.endAt = this.t; this.pre = null; }
    showScore() { this.state = 'score'; this.endAt = this.t; }
    nextRound() { this.starter = 1 - this.starter; this.newRound(); }

    /* ---- the board */
    at(c, r) { return this.onBoard(c, r) ? this.cells[c][r] : undefined; }
    // the stones of player p in a row through (c, r) along (dx, dy), as if (c, r) held one: [cells, open ends]
    run(c, r, dx, dy, p) {
      const line = [[c, r]];
      let open = 0;
      for (const s of [1, -1]) {
        let x = c + s * dx, y = r + s * dy;
        while (this.at(x, y) === p) { line.push([x, y]); x += s * dx; y += s * dy; }
        if (this.at(x, y) === null) open++;
      }
      return { line, open };
    }
    place(c, r) {
      if (this.cells[c][r] != null) { LS.sfx('wall'); return; }
      const p = this.turn;
      this.cells[c][r] = p; this.stones++; this.last = [c, r]; this.pre = null;
      LS.sfx('select', p ? 4 : 0);
      for (const [dx, dy] of DIRS) {
        const { line } = this.run(c, r, dx, dy, p);
        if (line.length >= this.K) { this.line = line; this.wins[p]++; this.endRound(); LS.sfx('win'); return; }
      }
      if (this.stones >= (this.N - 2) * ROWS) { this.draws++; this.endRound(); LS.sfx('over'); return; }
      this.turn = 1 - p;
      this.findHints();
    }
    // Hints: empty pads where a player would win, or make an open line one short of it; key c*ROWS+r -> bit per player
    findHints() {
      this.hintMap = new Map();
      if (!this.hints || !this.cells) return;
      for (let c = 2; c <= this.N - 1; c++) for (let r = 0; r < ROWS; r++) {
        if (this.cells[c][r] !== null) continue;
        let bits = 0;
        for (const p of [0, 1]) for (const [dx, dy] of DIRS) {
          const { line, open } = this.run(c, r, dx, dy, p);
          if (line.length >= this.K || (line.length === this.K - 1 && open === 2)) { bits |= 1 << p; break; }
        }
        if (bits) this.hintMap.set(c * ROWS + r, bits);
      }
    }

    pause() { this.paused = true; }
    exit() { LS.sfx('exit'); this.paused = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
    deviceLeft() { if (this.state !== 'exited') this.pause(); }
    menuKind() { return this.paused ? (this.state === 'select' ? 'select' : 'pause') : null; }
    menuSquares(kind) { return LS.menu.squares(this.cx, MENUS[kind]); }

    update(now) {
      const dt = Math.min(100, now - this.lastReal); this.lastReal = now;
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.paused || this.state === 'exited') return;
      this.t += dt;
      if (this.state === 'roll') this.updateRoll();
      else if (this.state === 'rolled' && this.t - this.endAt >= ROLLED_MS) this.newRound();
      else if (this.state === 'won' && this.t - this.endAt >= WIN_MS) this.showScore();
      else if (this.state === 'score' && this.t - this.endAt >= SCORE_MS) this.nextRound();
    }

    /* ---- input */
    touchDown(c, r) {
      const now = performance.now();
      if (this.state === 'exited' || c === 0) return;
      const kind = this.menuKind();
      if (kind) return this.doAction(LS.menu.at(this.menuSquares(kind), c, r), now, c, r);
      const side = this.sideOf(c);
      if (this.state === 'select') {
        if (side >= 0) this.colorTap(side, r);
        else if (this.bothReady && LS.startButton.at(this.cx, c, r)) this.begin();
        else { LS.sfx('ui'); this.pause(); }                          // any other tap opens the menu
        return;
      }
      if (side >= 0) { LS.sfx('ui'); this.pause(); return; }
      switch (this.state) {
        case 'rolled': this.newRound(); return;                       // a tap skips ahead
        case 'won': this.showScore(); return;
        case 'score': this.nextRound(); return;
        case 'play': this.choose(c, r); return;
      }
    }
    // First tap: the pad blinks in your color; a second tap on it places the stone
    choose(c, r) {
      if (!this.onBoard(c, r)) return;
      if (this.cells[c][r] != null) { LS.sfx('wall'); return; }
      if (this.pre && this.pre[0] === c && this.pre[1] === r) this.place(c, r);
      else { this.pre = [c, r]; LS.sfx('pick', r); }
    }
    touchUp(c, r) { if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null; }
    touchY() {}
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'mute': LS.sound.toggle(); break;
        case 'resume': this.paused = false; break;
        case 'restart': this.paused = false; this.begin(); break;
        case 'colors': this.paused = false; this.toSelect(); break;
        case 'games': this.host.selectGame('home'); break;
        case 'exit': this.exitHold = { c, r, t: now }; break;
      }
    }
    // Arrows move the chosen pad, Space or Enter places the stone there; H turns hints on and off
    key(e) {
      const now = performance.now();
      const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.code];
      if (arrow) {
        if (this.paused || this.state !== 'play') return true;
        if (!this.pre) this.pre = [Math.round(this.cx), 3];
        else {
          const c = Math.max(2, Math.min(this.N - 1, this.pre[0] + arrow[0]));
          const r = Math.max(0, Math.min(ROWS - 1, this.pre[1] + arrow[1]));
          this.pre = [c, r];
        }
        LS.sfx('move');
        return true;
      }
      switch (e.code) {
        case 'KeyM': LS.sound.toggle(); return true;
        case 'KeyH': this.configure({ hints: !this.hints }); LS.sfx('ui'); return true;
        case 'Space': case 'Enter':
          if (e.repeat) return true;
          if (this.paused) this.doAction('resume', now);
          else if (this.state === 'select') { if (this.bothReady) this.begin(); }
          else if (this.state === 'rolled') this.newRound();
          else if (this.state === 'won') this.showScore();
          else if (this.state === 'score') this.nextRound();
          else if (this.state === 'play' && this.pre) this.place(this.pre[0], this.pre[1]);
          return true;
        case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now);
          else { LS.sfx('ui'); this.pause(); }
          return true;
      }
      return false;
    }

    /* ---- rendering */
    drawDie(s, x0, value, frame) {
      for (let i = 0; i < 7; i++) { s.set(x0 + i, 0, frame); s.set(x0 + i, 6, frame); s.set(x0, i, frame); s.set(x0 + 6, i, frame); }
      for (const [x, y] of PIPS[value]) s.set(x0 + 1 + 2 * x, 1 + 2 * y, WHITE);
    }
    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      const blink = Math.floor(now / BLINK_MS) % 2 === 0;
      if (this.state === 'score') {
        // P1:P2 in the players' colors, the colon white
        const txt = `${this.wins[0]}:${this.wins[1]}`, i0 = txt.indexOf(':');
        s.drawText(txt, LS.textCenterX(txt, this.N), i => i < i0 ? this.colors[0] : i > i0 ? this.colors[1] : WHITE, 1, this.N);
      } else if (this.state === 'select') {
        // each player's column: the palette (the chosen color blinking), or filled once confirmed
        this.players.forEach((pl, p) => {
          const col = p ? this.N : 1, other = this.players[1 - p];
          if (pl.conf) return s.fillCol(col, pl.color);
          for (let r = 0; r < ROWS; r++) {
            const color = PALETTE[r];
            if (other.conf && other.color === color) continue;
            if (pl.sel === r && Math.floor(now / SEL_BLINK_MS) % 2) continue;
            s.set(col, r, color);
          }
        });
        if (this.bothReady) LS.startButton.draw(s, this.cx, now);
      } else if (this.state === 'roll' || this.state === 'rolled') {
        // the dice, framed in the players' colors; once thrown, the winner's die blinks
        [0, 1].forEach(p => {
          if (this.state === 'rolled' && p === this.starter && !blink) return;
          this.drawDie(s, this.diceX[p], this.dice[p], this.colors[p]);
        });
      } else {
        for (let c = 2; c <= this.N - 1; c++) for (let r = 0; r < ROWS; r++) {
          const p = this.cells[c][r];
          if (p != null) { s.set(c, r, this.colors[p]); continue; }
          const bits = this.state === 'play' && this.hintMap.get(c * ROWS + r);
          if (bits && Math.floor(now / HINT_MS) % 2 === 0) {
            const who = bits === 3 ? Math.floor(now / (2 * HINT_MS)) % 2 : bits - 1;
            s.set(c, r, this.colors[who]);
          }
        }
        if (this.state === 'play') {
          if (this.last && now % LAST_PERIOD_MS < LAST_OFF_MS) s.set(this.last[0], this.last[1], OFF);
          if (this.pre) s.set(this.pre[0], this.pre[1], Math.floor(now / PREVIEW_MS) % 2 ? OFF : this.colors[this.turn]);
          s.fillCol(this.turn ? this.N : 1, this.colors[this.turn]);
        } else if (this.state === 'won') {
          if (this.line) { if (!blink) this.line.forEach(([c, r]) => s.set(c, r, OFF)); }
          else if (!blink) s.fillRect(2, this.N - 1, 0, ROWS - 1, OFF);       // a draw: the whole board blinks
        }
      }
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    scoreBoard() {
      if (this.state === 'select' || !this.colors[1]) return null;
      const css = LS.LED_CSS;
      return { parts: [{ text: String(this.wins[0]).padStart(2, '0'), color: css[this.colors[0]] }, { text: ':' },
                       { text: String(this.wins[1]).padStart(2, '0'), color: css[this.colors[1]] }],
               sub: `Draws ${this.draws}` };
    }
    describe() {
      const name = col => (LS.COLOR_NAMES && LS.COLOR_NAMES[col]) || '';
      switch (this.state) {
        case 'exited': return 'Exited';
        case 'select': {
          const d = p => p.conf ? `${name(p.color)} ✓` : p.sel != null ? `${name(PALETTE[p.sel])}?` : '…';
          return (this.paused ? 'Menu · ' : '') + `Choosing colors: ${d(this.players[0])} / ${d(this.players[1])}` +
            (this.bothReady ? ' · tap the green square to start' : '');
        }
      }
      const score = `Player 1 ${this.wins[0]} : ${this.wins[1]} Player 2 · draws ${this.draws}`;
      if (this.paused) return 'Paused · ' + score;
      switch (this.state) {
        case 'roll': return 'Rolling the dice: the higher one starts';
        case 'rolled': return `Dice ${this.dice[0]} : ${this.dice[1]} · Player ${this.starter + 1} starts`;
        case 'play': return `Player ${this.turn + 1} (${name(this.colors[this.turn])}) to play · ${this.K} in a row · ` + score + (this.hints ? ' · hints on' : '') +
          (this.k !== this.K ? ` · ${this.k} in a row from the next round` : '');
      }
      return (this.line ? `Player ${this.cells[this.line[0][0]][this.line[0][1]] + 1} wins the round` : 'A draw') + ' · ' + score;
    }
  }
  return new GomokuGame();
})();
