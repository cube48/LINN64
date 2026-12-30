# LINN64

An 80s-inspired web app that turns your **LinnStrument** into a retro gaming console: 16 small games and
visualisers played on the instrument's own pads and lights, with a Commodore 64-style page around them.

It is an homage to Roger Linn, who gave the world the LinnStrument, and a "thank you" to him and to all
LinnStrumentalists around the globe. The author of this app is not affiliated with Roger Linn or Roger Linn Design.

## The games

| Slot | Game | About | Players | How you play |
|---:|---|---|---|---|
| 1 | Pong | classic [Pong](https://en.wikipedia.org/wiki/Pong) game | 2 | one player at each end of the LinnStrument |
| 2 | Stack | [Tetris](https://en.wikipedia.org/wiki/Tetris) inspired game | 1 | at the left end, stacking falling blocks |
| 3 | Bricks | [Arkanoid](https://en.wikipedia.org/wiki/Arkanoid) inspired game | 1 | at the left end, knocking down a wall of bricks |
| 4 | Pinball | simple [pinball](https://en.wikipedia.org/wiki/Pinball) game | 1 | at the left end, flippers on the red pads of column 1 |
| 5 | Rocket | simple generic space rocket shooter, vaguely inspired by [Space Invaders](https://en.wikipedia.org/wiki/Space_Invaders) | 1 | in front, shooting down aliens |
| 6 | Gems | [Bejeweled](https://en.wikipedia.org/wiki/Bejeweled_%28video_game%29) inspired game (similar to Candy Crush) | 1 | in front, swapping gems into lines of three |
| 7 | Echo | [Simon](https://en.wikipedia.org/wiki/Simon_%28game%29) inspired game | 1 | in front, playing back melodies |
| 8 | Dream | just a color light pattern generator with optional sound input | – | not a game: ever-changing patterns for meditation |
| 9 | Snake | [Snake](https://en.wikipedia.org/wiki/Snake_%28video_game_genre%29) game | 1 | in front, steering a growing snake |
| 10 | Pool | rather a proof of concept, an adaptation of classic pool | 1–2 | in front, potting balls on a small pool table |
| 11 | Golf | [mini-golf](https://en.wikipedia.org/wiki/Miniature_golf) game | 1–6 | in front, 8 to 16 holes |
| 12 | Memo | [Concentration](https://en.wikipedia.org/wiki/Concentration_%28card_game%29) inspired game, sometimes called Memory | 1–6 | in front, finding pairs of colors |
| 13 | Blast | the author's own mashup of several stacking and blasting games | 1 | in front, shooting colors into groups of three |
| 14 | Code | [Master Mind](https://en.wikipedia.org/wiki/Mastermind_%28board_game%29) inspired game | 1 | in front, cracking a hidden code of four colors |
| 15 | Gomoku | [Gomoku](https://en.wikipedia.org/wiki/Gomoku) inspired game | 2 | in front, four (or five) in a row in the players' own colors; dice decide who starts |
| 16 | Bands | [real-time frequency bands analyzer](https://en.wikipedia.org/wiki/Real-time_analyzer) for the LinnStrument, needs sound input | – | not a game: shows the sound of another browser tab or a microphone |

Each game's rules and controls are on the page, next to the simulated LinnStrument.

## What you need

- A **LinnStrument 128 or 200**. Firmware 2.4.0 or later reports the model by itself; on 2.3.x choose the model
  on the page once (it is remembered).
- A browser with **WebMIDI**: Chrome or Edge (or another Chromium-based browser, such as Opera).
  Safari has no WebMIDI; Firefox has it, but the app is not tested there.
- Without a LinnStrument, the on-screen simulator works in any browser: click or drag on the grid, or use the
  keyboard (each game lists its keys).

## Playing

1. Connect the LinnStrument by USB and open the page.
2. Click **Connect LinnStrument** and allow MIDI access. The page switches the instrument into
   *User Firmware Mode*, where the app draws on its lights and reads its touches.
3. Choose a game: on the LinnStrument's own menu (column 1, then column 2: one colored pad per game; swipe the
   title or tap a pad, tap the title to play) or with the cartridges on the page.
4. To give the LinnStrument back, hold **PER-SPL-SET** (lit red in the title menu) for one second, choose Exit
   (red square, hold 1 s) in a game's menu, or click **Release LinnStrument** on the page. It returns to normal
   playing.

The green **SPLIT** button pauses most games; menus on the instrument are 2×2 squares along the top and bottom edges.

Browsers allow WebMIDI only on secure pages: online the app must be served over `https://`.
Sound effects start after your first click or key press on the page (a browser rule).

## If it does not connect

The status screen on the page says what is wrong and lists what to do. The usual causes:

- **The browser never asks for permission:** MIDI is blocked for the site. Click the icon to the left of the page
  address, open *Site settings*, set *MIDI devices* to *Allow* and reload the page.
- **No LinnStrument found:** update and restart the browser, and plug the LinnStrument straight into the computer.
  On a Mac, check that it shows in *Audio MIDI Setup*.
- **The LinnStrument does not answer:** set *MIDI I/O* to *USB* in its Global Settings.

**Copy MIDI report** copies the details (system, browser, permission, MIDI devices), to send to someone who can
help. The page itself sends nothing.

## Running your own copy

Serve the folder from `http://localhost` (WebMIDI needs a secure page, and localhost counts as one), for example:

```bash
python3 -m http.server 8642 --bind 127.0.0.1
```

Run it in the folder that holds `index.html` (`--bind 127.0.0.1` keeps it reachable from your computer only),
then open <http://localhost:8642>.

## Project layout

```
CHANGELOG.md            what changed in each version
LICENSE                 the MIT License
index.html              the page: case, cartridges, status screen, simulator, help for every game
favicon.*, apple-touch-icon.png   the icon for browser tabs, bookmarks and home screens
core/linnstrument.js    shared core: MIDI link and device handling (firmware 2.3.x and 2.4.x), the LED surface,
                        pixel font, menus, start button, setup screens, sound effects, the simulator and the host
core/midihelp.js        help when the LinnStrument does not connect, and the MIDI report
core/audioin.js         the sound input shared by Bands and Dream: another browser tab or a microphone
games/*.js              one file per game (home.js is the title menu)
```

No build step and no dependencies: plain HTML, CSS and JavaScript.

Each game is an object the host runs one at a time (`start`, `update`, `render`, `touchDown`/`touchUp`, `key`,
`describe`, …); the full list is at the top of `core/linnstrument.js`. A new game also needs its `<script>` tag,
a slot in `SLOTS` and an entry in `playable` in `index.html`, plus its help section there.

## Versions

The current version shows on the page (status screen and About). What changed in each version is in
[CHANGELOG.md](CHANGELOG.md).

## Credits and license

Made by cube48. LinnStrument is a product of Roger Linn Design.

Released under the [MIT License](LICENSE): free to use, copy, change and share, keeping the copyright and license notice.
