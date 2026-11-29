# Short Track

A mobile-first short track speed skating race in the browser: you against three AI skaters
on a 108 m oval. Every turn is a left turn, and the turns are where races are won.

## How it plays

- **Tap LEFT and RIGHT**, alternating, to skate. More taps = more speed (each push helps a little less
  near top speed). The same leg twice in a row is a weak push; the next leg glows.
- **Race in portrait**: hold the phone upright with a thumb on each leg button. (Sideways mid-race, the
  game pauses and asks you to turn it back; on Android it also goes fullscreen and locks portrait.)
- **Steer by turning the phone** like a steering wheel: turn left to lean into the turn, right to go wide.
  Your lean is a **ball in a bowl**: gravity pulls it back to the middle, so small wobbles do nothing, a
  clear turn pushes it up the side and the lean builds smoothly, and when you straighten up it rolls back
  to center by itself. The wheel angle is read from the direction of gravity across the screen, so it
  feels the same however you hold the phone. Prefer not to tilt? Pick **Touch** steering (drag pad).
- The rink doesn't rotate while you skate: it's drawn upright (straights running up and down the screen),
  the camera follows you and looks ahead, and only your phone turns.
- **Steering sensitivity** (Dull / Low / Medium / High, in the menu and pause menu) works like mouse
  speed: lower settings need more turn for the same lean and the ball moves more slowly.
- Your blades have a **grip limit**. Carry too much speed into a tight line and you start to
  **slide** (which scrubs speed); slide too far and you fall. The grip bar shows how close you are.
- In hard turns you put a **hand down** for extra grip, at a small cost in speed.
- **Draft** behind other skaters, then pass on the outside or dive inside in a turn.
- Clipping a block or cutting the infield slows you down.

- **Pause** (⏸, top left, or Esc / P on a keyboard) to change steering sensitivity, recenter tilt,
  restart or quit. The race also pauses itself if you switch apps or lock the phone.

Distances: 500 m (4 laps), 1000 m (9 laps), 1500 m (14 laps). Rivals: easy, medium or hard.

## Files

- `public/sim.js`: physics, AI and race rules (no DOM, also runs in Node)
- `public/game.js`: rendering, touch/keyboard input, camera, HUD and race flow
- `public/index.html`, `public/style.css`: page and UI

Keyboard: ← / A lean in, → / D go wide, F = left leg, J = right leg.
`?demo` makes your skater drive itself; `?debug` exposes the race as `window.__st` for tests.

Plain HTML/CSS/JS, no build step. Run locally with any static server, e.g.
`npx serve public` or `python3 -m http.server -d public`.

## Deploy

On Vercel, `vercel.json` serves the `public/` folder. No build command or environment
variables are needed.
