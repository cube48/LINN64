# Changelog

Versions follow MAJOR.MINOR.PATCH: a new game or a noticeable new feature raises MINOR, a fix or small tweak
raises PATCH, a big change that breaks how people use the app raises MAJOR.

## 1.1.1 (2026-12-30)

- Simulator: the column 0 buttons are smaller (a third of a pad high, two thirds wide) and stand further from the
  playing surface, so they are easier to tell apart from it. The area that reacts to clicks is still a full pad.
- Each game's info screen and the README say what the game is based on, with links to read more.
- The page has its own icon in browser tabs and bookmarks: L64 on a C64-blue screen above a rainbow.
- The About screen links to the source code on GitHub.

## 1.1.0 (2026-12-29)

- When the LinnStrument does not connect, the status screen says why and lists what to do: MIDI blocked for the
  site, permission not given yet, no LinnStrument found (with the MIDI devices the browser does see), no answer
  from the LinnStrument, and so on. Before, most failures just said "Access denied".
- "Copy MIDI report" copies the details of the connection (system, browser, permission, MIDI devices, what
  happened) to send to someone who can help. The page itself sends nothing.
- The page connects by itself once MIDI is allowed in the browser's settings, if the browser reports the change.
- A MIDI port without a name no longer stops the connection.

## 1.0.0 (2026-12-22)

First public release.

- 16 games and visualisers for the LinnStrument 128 and 200: Pong, Stack, Bricks, Pinball, Rocket, Gems, Echo,
  Dream, Snake, Pool, Golf, Memo, Blast, Code, Gomoku and Bands.
- A title menu on the instrument (one colored pad per game, in two columns) and C64 cartridges on the page.
- Works with LinnStrument firmware 2.3.x and 2.4.x (2.4.0 and later report the model by themselves).
- An on-screen simulator with keyboard controls and labels under the surface, so the games can be tried
  without an instrument.
- Bands and Dream listen to another browser tab or a microphone; Dream can follow the music's beat and loudness.
- Final scores slide in and stop in the middle of the surface.
- Synthesized sound effects with even loudness.
- Beige or dark case, an About screen, and help for every game on the page.
