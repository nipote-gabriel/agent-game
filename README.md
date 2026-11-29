# Short Track

A mobile-first short track speed skating race in the browser: you against three AI skaters
on a 108 m oval. Every turn is a left turn, and the turns are where races are won.

## How it plays

- **Tap LEFT and RIGHT**, alternating, to skate. More taps = more speed (each push helps a little less
  near top speed). The same leg twice in a row is a weak push; the next leg glows.
- **Race in portrait**: hold the phone upright with a thumb on each leg button. (Sideways mid-race, the
  game pauses and asks you to turn it back; on Android it also goes fullscreen and locks portrait.)
- **Your skater follows the track by themselves.** You steer your *line*: turn the phone like a steering
  wheel (left = toward the inside, right = toward the outside, straight = hold your line). Steering is a
  **ball in a bowl**: gravity pulls it back to the middle, so small wobbles do nothing. The wheel angle is
  read from the direction of gravity across the screen, so it feels the same however you hold the phone.
  Prefer not to tilt? Pick **Touch** steering and drag the ball in the bowl.
- There's a **racing band** (about 0.8 to 3.8 m outside the blocks) where you move freely to pass or
  block. Getting tighter (into the blocks) or wider (into the pads) takes an aggressive, held push: the
  ball in the red ends of the bowl. Ease off and the band's edge eases you back in.
- The race is about **mashing for speed** and **choosing your moment**: draft, swing out to pass, cut back
  in. Rivals move across to block a skater right behind them. Carry too much speed into a tight line and
  you slide wide, losing ground.
- The rink doesn't rotate while you skate: it's drawn upright (straights running up and down the screen),
  the camera follows you and looks ahead, and only your phone turns.
- **Steering sensitivity** (Dull / Low / Medium / High, in the menu and pause menu) works like mouse
  speed: lower settings need more turn for the same lean and the ball moves more slowly.
- The **grip bar** shows how hard your blades are working; past the line you start to slide wide.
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
