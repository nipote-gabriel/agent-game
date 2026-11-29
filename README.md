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
  ball in the red ends of the bowl (the inside gives way a bit more easily than the outside). Ease off
  and the band's edge eases you back in.
- **Turn in on the turns.** If you don't, you flare wide (the faster you're going, the more), right out
  toward the pads. About half a turn of the phone holds your line through a bend; more takes you inside.
- The race is about **mashing for speed** and **choosing your moment**: draft, swing out to pass, cut back
  in. Rivals move across to block a skater right behind them. Carry too much speed into a tight line and
  you slide wide, losing ground.
- **View: 3D** (default) puts the camera low behind your skater, looking down the track and round the
  turns, with 3D skaters that crouch, lean, push and put a hand down. **Top-down** shows the whole rink
  from above (upright in portrait, never rotating). Switch in the menu or the pause menu.
- **Before your first race** each visit (tilt steering), a checklist asks you to turn on **rotation
  lock** (so tilting doesn't flip the screen; with iPhone/Android instructions) and to **allow motion &
  orientation** (the browser's permission prompt), and checks tilt readings actually arrive. If they
  don't, it explains how to fix it or lets you steer by touch instead.
- **Steering sensitivity** (Dull / Low / Medium / High, in the menu and pause menu) works like mouse
  speed: lower settings need more turn for the same lean and the ball moves more slowly.
- The **grip bar** shows how hard your blades are working; past the line you start to slide wide.
- In hard turns you put a **hand down** for extra grip, at a small cost in speed.
- **Draft** behind other skaters, then pass on the outside or dive inside in a turn.
- Clipping a block or cutting the infield slows you down.

- **Pause** (⏸, top left, or Esc / P on a keyboard) to change steering sensitivity, recenter tilt,
  restart or quit. The race also pauses itself if you switch apps or lock the phone.

Distances: 500 m (4 laps), 1000 m (9 laps), 1500 m (14 laps). Rivals: easy, medium or hard.

## Online racing

Up to 4 phones race together; empty spots can be filled with AI skaters. One player creates a race
and shares the 4-letter code (or invite link); the host picks the distance and AI, then starts.

How it works: every phone simulates its own skater (so controls stay instant) and sends its state
~15 times a second through a small race server; other skaters are drawn ~110 ms in the past and
smoothly interpolated. Phones share the server's clock, so everyone's countdown ends together. The
host's phone runs the AI skaters; if the host leaves, the next player takes over.

Switching apps drops a phone's connection, so the server keeps a disconnected player's spot for 60
seconds (others see them as "away"). The phone reconnects by itself (immediately when you come back
to the app, with a heartbeat to catch dead connections) and carries on in the same race; if the page
was reloaded, it rejoins where your skater was last seen. Leaving on purpose frees the spot at once.

The race server is in `server/`: a Cloudflare Worker named `agent-game` with one Durable Object
per race code (free plan), deployed by Cloudflare from this repo on every push to `main`
(`wrangler.jsonc` at the repo root mirrors `server/wrangler.jsonc`, so either build folder works). The site finds it through `public/config.js` (`window.ST_SERVER`), or `?server=` in the
page address for testing. Online racing stays hidden until it's set.

Run the server locally with `cd server && npm install && npx wrangler dev`, then open the site with
`?server=http://127.0.0.1:8787`.

## Files

- `public/sim.js`: physics, AI and race rules (no DOM, also runs in Node)
- `public/game.js`: top-down rendering, touch/tilt/keyboard input, HUD and race flow
- `public/view3d.js`: the 3D chase view (three.js)
- `public/online.js`: online racing client (lobby, clock sync, sending/interpolating skaters)
- `public/config.js`: the race server address
- `server/`: the race server (Cloudflare Worker + Durable Objects)
- `public/vendor/three.min.js`: three.js r149 (MIT license, see `vendor/three.LICENSE.txt`)
- `public/index.html`, `public/style.css`: page and UI

Keyboard: ← / A lean in, → / D go wide, F = left leg, J = right leg.
`?demo` makes your skater drive itself; `?debug` exposes the race as `window.__st` for tests.

Plain HTML/CSS/JS, no build step. Run locally with any static server, e.g.
`npx serve public` or `python3 -m http.server -d public`.

## Deploy

On Vercel, `vercel.json` serves the `public/` folder. No build command or environment
variables are needed.
