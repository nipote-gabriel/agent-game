# Agent Game

A small multiplayer party game for exactly 3 players.

- One player creates a lobby and shares the 4-letter code; the others join with it (max 3 per lobby).
- Everyone picks a public figure as their avatar (Arnold Schwarzenegger, LeBron James, Taylor Swift...). The host sets how many rounds to play.
- The host can start once exactly 3 players are in.
- At the start of each game, one random player becomes the **Agent** (for the whole game) and a secret
  **phrase** of at least 16 letters is picked (e.g. "Barking up the wrong tree"). The two **Citizens** see the
  whole phrase; the Agent only sees blanks. The Agent starts with the first letter of the first word plus a one-word
  synonym as a hint (e.g. "Taboo"), and gets one more random letter every round, Wheel of Fortune style: every copy of a revealed letter shows up.
- Each round has a **Judge**, highlighted in gold on the name tags. It rotates around the table each round,
  starting from a random player.
- The cards stay up all game (tap yours to hide it). **Next round** needs all 3 players to press it;
  each new round reveals one more letter on the Agent's card.
  The last round (the host's round count) can't be skipped.
- **Lock-ins:** at any time, tap a name tag to lock in who you think the Agent is (tap again to unlock).
  Everyone has this, so the Agent's screen looks the same, and nobody can see anyone else's lock.
  The game is decided the moment:
  - both Citizens are locked in on the Agent → **Citizens win**
  - both Citizens are locked in on different players → **the Agent wins**
  - the Agent and a Citizen are locked in on the same player → **the Agent wins**
- **The Agent's guess:** once per round the Agent can type a guess at the phrase. Right → **the Agent wins**
  (if the Citizens haven't already caught them).
- The result screen shows who won and why, the Agent, the phrase, both Citizens' lock-ins and the Agent's
  wrong guesses, with **New Game** (back to the lobby with the same players) and **Home**.

## Password

The site asks for a password before anything else, and the API rejects requests without it.
The built-in password is set in `lib/auth.js` (capitals and spaces are ignored). Because this
repo is public, set your own with a `SITE_PASSWORD` environment variable in Vercel
(Settings → Environment Variables), then redeploy. Players who saved the old password are sent
back to the password screen.

## Deploy on Vercel

1. In your Vercel project, connect this GitHub repo (Settings → Git), or import it as a new project.
   Framework preset: **Other**. No build command needed (`vercel.json` serves `public/`).
2. Add Redis: in the project, open **Storage** (or the Marketplace), add **Upstash for Redis** (free tier is fine)
   and connect it to the project. That sets the `KV_REST_API_URL` / `KV_REST_API_TOKEN`
   (or `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`) environment variables.
3. Redeploy so the functions pick up the new variables.
4. Check `https://<your-domain>/api/health`. It should show `"ok": true` and `"storage": "redis"`.
   It lists the Redis env var names it found (never their values) and the deployed commit.

## Run locally

```bash
npm install
npm run local
# open http://localhost:3000 in three browser tabs
```

Without the Redis env vars, lobbies are stored in memory. That's fine for local testing.

## How it works

- `api/action.js`: every change (create, join, avatar, rounds, start, vote, lock, guess, new game, leave).
- `api/state.js`: each browser polls this about once a second (one Redis read), and pings every 5s
  to say it's still there. That's about 1.4 Redis commands per player per second. Players who stop pinging are removed
  (after 30s in the lobby, or 5 min during a game, so locking your phone briefly doesn't end it).
- `lib/game.js`: game rules. `lib/words.js`: the phrase list (about 200, each
  with a one-word hint). Recently dealt phrases are remembered across all lobbies, so a phrase only
  comes back once most of the list has been played. `lib/store.js`: Redis or in-memory storage.
- `public/`: plain HTML/CSS/JS frontend, no build step.
- Reloading the page puts you back in your lobby.
