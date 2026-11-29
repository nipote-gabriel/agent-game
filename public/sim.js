// Short track physics and race logic. No DOM here, so it runs in the browser and
// in Node (for tests and tuning).
//
// World units are meters and seconds, y points up. Skaters go counterclockwise,
// so every turn is a left turn: "steer" is how hard you lean into the turn.
(function (root) {
  const PI = Math.PI;
  const TAU = PI * 2;

  // Track: two straights joined by two half-circles around the blocks.
  const Lh = 14.43; // half the straight length
  const R = 8.0; // block radius around each turn center
  const L = 4 * Lh + TAU * R; // one lap along the block line (~108 m)
  const RINK = { hx: 30, hy: 15, r: 8 }; // boards: 60 x 30 m rounded rectangle
  const BLOCK_ANGLES = [-90, -60, -30, 0, 30, 60, 90].map((d) => (d * PI) / 180);

  // Physics tuning
  const P = {
    GRIP: 16, // m/s² of sideways grip from the blades
    HAND_GRIP: 5, // extra grip with a hand on the ice
    HAND_DRAG: 0.18, // speed cost of the hand
    KMAX: 1 / 4.8, // tightest turn (curvature at full lean)
    DRAG: 0.0042, // air drag
    ICE: 0.012, // ice friction
    SKID: 1.7, // speed lost per m/s of sideways slide, per second
    FALL_SLIP: 3.4, // sliding faster than this sideways = fall
    STROKE: 0.85, // speed added by one push (at low speed)
    VMAX: 20, // pushes help less and less as you approach this speed
    DRAFT: 0.45, // drag multiplier when tucked in behind someone
    RADIUS: 0.42, // skater body radius for bumps
    FALL_TIME: 1.2,
  };

  const wrap = (a) => {
    a = (a + PI) % TAU;
    return a < 0 ? a + TAU - PI : a - PI;
  };
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  // Distance along the block line (0..L), starting at the left end of the bottom straight.
  function trackS(x, y) {
    if (x > Lh) {
      const a = Math.atan2(y, x - Lh); // -90°..90°
      return 2 * Lh + (clamp(a, -PI / 2, PI / 2) + PI / 2) * R;
    }
    if (x < -Lh) {
      let a = Math.atan2(y, x + Lh); // 90°..270°
      if (a < 0) a += TAU;
      return 4 * Lh + PI * R + (clamp(a, PI / 2, 1.5 * PI) - PI / 2) * R;
    }
    return y < 0 ? x + Lh : 2 * Lh + PI * R + (Lh - x);
  }

  // Signed distance outside the block line (negative = cutting into the infield).
  function innerDist(x, y) {
    if (x > Lh) return Math.hypot(x - Lh, y) - R;
    if (x < -Lh) return Math.hypot(x + Lh, y) - R;
    return Math.abs(y) - R;
  }

  const inTurn = (x) => Math.abs(x) > Lh;

  // Point at distance s along the track, `o` meters outside the block line.
  function pointAt(s, o) {
    s = ((s % L) + L) % L;
    const rr = R + o;
    if (s < 2 * Lh) return { x: s - Lh, y: -rr, h: 0, turn: false };
    s -= 2 * Lh;
    if (s < PI * R) {
      const a = s / R - PI / 2;
      return { x: Lh + rr * Math.cos(a), y: rr * Math.sin(a), h: a + PI / 2, turn: true };
    }
    s -= PI * R;
    if (s < 2 * Lh) return { x: Lh - s, y: rr, h: PI, turn: false };
    s -= 2 * Lh;
    const a = s / R + PI / 2;
    return { x: -Lh + rr * Math.cos(a), y: rr * Math.sin(a), h: a + PI / 2, turn: true };
  }

  const blocks = () => {
    const out = [];
    for (const [cx, base] of [[Lh, 0], [-Lh, PI]])
      for (const a of BLOCK_ANGLES) out.push({ x: cx + R * Math.cos(a + base), y: R * Math.sin(a + base), hit: 0 });
    return out;
  };

  const START_S = Lh - 4; // start/finish line on the bottom straight

  function makeSkater(id, name, color, lane, ai) {
    const p = pointAt(START_S, 0.6 + lane * 1.15);
    return {
      id, name, color, ai,
      x: p.x - 0.6, y: p.y, h: 0, vx: 0, vy: 0,
      steer: 0, input: 0, // current lean and target lean (-1..1)
      lastStroke: -9, strokeLeg: 1, legsUsed: 0, sameLeg: false, strokeAnim: 0,
      fallen: 0, slip: 0, load: 0, hand: false, draft: false,
      blockCooldown: 0, offLine: false,
      s: START_S, dist: 0, finished: false, finishTime: 0, place: 0,
      pushQuality: 0,
    };
  }

  function createRace({ laps = 4, players = [] } = {}) {
    const skaters = players.map((p, i) => makeSkater(i, p.name, p.color, i, p.ai ? aiProfile(p.ai, i) : null));
    return { t: 0, laps, skaters, blocks: blocks(), started: false, finishedCount: 0, events: [] };
  }

  // A push with one leg: -1 = left, 1 = right. More pushes = more speed (each
  // one helps less as you near top speed). You have to alternate legs: the same
  // leg twice in a row is a weak push. With no leg given, it alternates for you.
  function stroke(race, sk, leg) {
    if (!race.started || sk.fallen > 0 || sk.finished) return 0;
    if (!leg) leg = -sk.strokeLeg;
    const sameLeg = sk.legsUsed > 0 && leg === sk.strokeLeg;
    const q = sameLeg ? 0.2 : 1;
    const dir = { x: Math.cos(sk.h), y: Math.sin(sk.h) };
    const f = sk.vx * dir.x + sk.vy * dir.y;
    let dv = P.STROKE * q * Math.max(0, 1 - Math.max(f, 0) / P.VMAX);
    if (Math.abs(sk.steer) > 0.45) dv *= 0.88; // crossovers in a turn are a bit weaker
    sk.vx += dir.x * dv;
    sk.vy += dir.y * dv;
    sk.lastStroke = race.t;
    sk.strokeLeg = leg;
    sk.legsUsed = (sk.legsUsed || 0) + 1;
    sk.strokeAnim = 1;
    sk.pushQuality = q;
    sk.sameLeg = sameLeg;
    return q;
  }

  function physics(race, sk, dt) {
    // Remote skaters (other phones in an online race) are positioned from the
    // network, not simulated here.
    if (sk.remote) return;
    sk.strokeAnim = Math.max(0, sk.strokeAnim - dt * 3.2);
    sk.blockCooldown = Math.max(0, sk.blockCooldown - dt);

    if (sk.fallen > 0) {
      // Sliding on the ice after a fall.
      sk.fallen -= dt;
      const k = Math.max(0, 1 - 1.6 * dt);
      sk.vx *= k;
      sk.vy *= k;
      sk.h += dt * 2.2;
      sk.x += sk.vx * dt;
      sk.y += sk.vy * dt;
      sk.load = 0;
      sk.slip = 0;
      sk.hand = false;
      if (sk.fallen <= 0) {
        // Back up, facing along the track.
        const p = pointAt(trackS(sk.x, sk.y) + 1, 0);
        sk.h = p.h;
        const sp = Math.hypot(sk.vx, sk.vy);
        sk.vx = Math.cos(sk.h) * sp;
        sk.vy = Math.sin(sk.h) * sp;
      }
      boundaries(race, sk, dt);
      return;
    }

    // Lean follows input quickly but not instantly.
    sk.steer += clamp(sk.input - sk.steer, -5 * dt, 5 * dt);

    let dir = { x: Math.cos(sk.h), y: Math.sin(sk.h) };
    let f = sk.vx * dir.x + sk.vy * dir.y;

    // Turning: the blade carves an arc; the body's heading rotates...
    const yaw = sk.steer * P.KMAX * Math.max(f, 1.5);
    sk.h += yaw * dt;
    dir = { x: Math.cos(sk.h), y: Math.sin(sk.h) };
    const nrm = { x: -dir.y, y: dir.x }; // skater's left
    f = sk.vx * dir.x + sk.vy * dir.y;
    let l = sk.vx * nrm.x + sk.vy * nrm.y;

    // ...and the blades pull the velocity round with limited grip.
    const needed = Math.abs(f * yaw);
    sk.hand = sk.steer > 0.5 && f > 7.5 && needed > P.GRIP * 0.8;
    const grip = P.GRIP + (sk.hand ? P.HAND_GRIP : 0);
    sk.load = needed / grip;
    l -= clamp(l, -grip * dt, grip * dt);

    // Sliding sideways scrubs speed; slide too much and you go down.
    sk.slip = Math.abs(l);
    f -= P.SKID * sk.slip * dt * Math.sign(f);

    // Drafting: tucked in close behind someone means less air drag.
    sk.draft = false;
    for (const o of race.skaters) {
      if (o === sk || o.fallen > 0) continue;
      const dx = o.x - sk.x, dy = o.y - sk.y;
      const ahead = dx * dir.x + dy * dir.y;
      const side = Math.abs(dx * nrm.x + dy * nrm.y);
      if (ahead > 0.6 && ahead < 4.5 && side < 1.0) sk.draft = true;
    }
    const drag = P.DRAG * f * Math.abs(f) * (sk.draft ? P.DRAFT : 1) + P.ICE * f + (sk.hand ? P.HAND_DRAG * f : 0);
    f -= drag * dt;
    if (f < 0 && !race.started) f = 0;

    sk.vx = f * dir.x + l * nrm.x;
    sk.vy = f * dir.y + l * nrm.y;

    if (sk.slip > P.FALL_SLIP) fall(race, sk, "slid out");

    sk.x += sk.vx * dt;
    sk.y += sk.vy * dt;
    boundaries(race, sk, dt);
  }

  function fall(race, sk, why) {
    if (sk.fallen > 0 || sk.finished) return;
    sk.fallen = P.FALL_TIME;
    sk.steer = sk.input = 0;
    race.events.push({ type: "fall", id: sk.id, why });
  }

  function boundaries(race, sk, dt) {
    // Crash pads around the rink.
    const ax = Math.max(Math.abs(sk.x) - (RINK.hx - RINK.r), 0);
    const ay = Math.max(Math.abs(sk.y) - (RINK.hy - RINK.r), 0);
    const d = Math.hypot(ax, ay);
    const lim = RINK.r - 1.0 - P.RADIUS; // stay on the ice, off the 1 m crash pads
    if (d > lim) {
      const nx = (ax / d) * Math.sign(sk.x), ny = (ay / d) * Math.sign(sk.y);
      sk.x -= nx * (d - lim);
      sk.y -= ny * (d - lim);
      const vn = sk.vx * nx + sk.vy * ny;
      if (vn > 0) {
        if (vn > 7) fall(race, sk, "hit the pads");
        sk.vx -= nx * vn * 1.3;
        sk.vy -= ny * vn * 1.3;
        sk.vx *= 0.7;
        sk.vy *= 0.7;
      }
    }
    // The block line: clipping a block in a turn costs speed; cutting the
    // infield is heavily slowed (and pushed back out if you go deep).
    const id = innerDist(sk.x, sk.y);
    sk.offLine = id < -0.35;
    if (inTurn(sk.x) && id < -0.05 && sk.fallen <= 0) {
      for (const b of race.blocks) {
        if (Math.hypot(b.x - sk.x, b.y - sk.y) < 0.55 && sk.blockCooldown <= 0) {
          b.hit = 1;
          sk.blockCooldown = 0.6;
          sk.vx *= 0.9;
          sk.vy *= 0.9;
          race.events.push({ type: "block", id: sk.id });
        }
      }
    }
    if (sk.offLine) {
      const k = Math.max(0, 1 - 2.2 * dt);
      sk.vx *= k;
      sk.vy *= k;
      if (id < -1.2) {
        // push back toward the line
        const s = trackS(sk.x, sk.y);
        const p = pointAt(s, -1.2);
        sk.x += (p.x - sk.x) * 0.2;
        sk.y += (p.y - sk.y) * 0.2;
      }
    }
  }

  function collisions(race) {
    const sks = race.skaters;
    const r2 = P.RADIUS * 2;
    for (let i = 0; i < sks.length; i++)
      for (let j = i + 1; j < sks.length; j++) {
        const a = sks[i], b = sks[j];
        if (a.remote && b.remote) continue; // their phones handle that
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d >= r2 || d === 0) continue;
        const nx = dx / d, ny = dy / d;
        const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (a.remote || b.remote) {
          // Bumping a skater from another phone: only our own skater is moved
          // (theirs is moved by their phone, which sees the same bump).
          const mine = a.remote ? b : a, sgn = a.remote ? 1 : -1;
          mine.x += sgn * nx * (r2 - d);
          mine.y += sgn * ny * (r2 - d);
          if (vn < 0) {
            mine.vx += sgn * nx * -vn * 0.6;
            mine.vy += sgn * ny * -vn * 0.6;
            if (-vn > 5.5) fall(race, mine, "collision");
            else if (-vn > 1.5) race.events.push({ type: "bump", ids: [a.id, b.id] });
          }
          continue;
        }
        const push = (r2 - d) / 2;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        if (vn >= 0) continue;
        const j2 = -vn * 0.6;
        a.vx -= nx * j2; a.vy -= ny * j2;
        b.vx += nx * j2; b.vy += ny * j2;
        if (-vn > 5.5) {
          fall(race, a, "collision");
          fall(race, b, "collision");
        } else if (-vn > 1.5) race.events.push({ type: "bump", ids: [a.id, b.id] });
      }
  }

  function progress(race, sk) {
    if (sk.remote) return; // distance comes from their phone
    const s = trackS(sk.x, sk.y);
    let ds = s - sk.s;
    if (ds < -L / 2) ds += L;
    if (ds > L / 2) ds -= L;
    sk.s = s;
    sk.dist += ds;
    if (!sk.finished && sk.dist >= race.laps * L) {
      sk.finished = true;
      sk.finishTime = race.t;
      sk.place = ++race.finishedCount;
      race.events.push({ type: "finish", id: sk.id, place: sk.place });
    }
  }

  // ---------- Lanes ----------
  // Skaters follow the track by themselves; what you control is your line: how
  // far outside the blocks you skate. There's a comfortable racing band in the
  // middle where you move freely (to pass, or to block). Getting tighter than
  // the band (toward the blocks) or wider (toward the pads) takes an aggressive,
  // held push, and if you ease off the band's edge eases you back in.
  const LANE = {
    IN_SOFT: 0.8, // inner edge of the free band (m outside the blocks)
    OUT_SOFT: 3.8, // outer edge of the free band
    MIN: -0.45, // a full, held push can take you into the blocks...
    MAX: 6.2, // ...or the pads
    SPEED: 2.4, // m/s across the track at full push (inside the band)
    DEAD: 0.15, // pushes smaller than this hold your line (so it stops when you straighten up)
    AGGRESSIVE: 0.8, // pushes weaker than this can't leave the band toward the pads...
    AGGRESSIVE_IN: 0.6, // ...or (easier) toward the inside / blocks
    IN_PUSH: 1.0, // how fast a hard push carries you past the band's inner edge (outer: 0.6)
    FLARE: 1.3, // m/s you drift wide in a turn at ~43 km/h if you don't turn in (more when faster)
    FLARE_HOLD: 0.5, // turning in this much (or more) cancels the drift
    FLARE_MAX: 4.9, // a flare can carry you out to here (by the pads, without scraping them)
    RETURN: 0.9, // m/s the band's edge eases you back
  };

  // Steer along a line `lane` meters outside the blocks (pure pursuit).
  function followLane(sk, lane) {
    const sp = Math.hypot(sk.vx, sk.vy);
    const tgt = pointAt(trackS(sk.x, sk.y) + 3 + sp * 0.3, lane);
    const dx = tgt.x - sk.x, dy = tgt.y - sk.y;
    const alpha = wrap(Math.atan2(dy, dx) - sk.h);
    sk.input = clamp((2 * Math.sin(alpha)) / Math.max(Math.hypot(dx, dy), 0.1) / P.KMAX, -1, 1);
  }

  // Player control: push in -1..1 (positive = toward the inside / blocks).
  function laneControl(race, sk, push, dt) {
    if (sk.fallen > 0) {
      sk.lane = null;
      return;
    }
    const actual = innerDist(sk.x, sk.y);
    if (sk.lane == null) sk.lane = clamp(actual, LANE.IN_SOFT, LANE.OUT_SOFT);
    const mag = Math.abs(push);
    if (mag < LANE.DEAD) push = 0;
    const over = (limit) => (mag > limit ? (mag - limit) / (1 - limit) : 0);
    const hardIn = push > 0 ? over(LANE.AGGRESSIVE_IN) : 0;
    const hardOut = push < 0 ? over(LANE.AGGRESSIVE) : 0;
    let v = -push * LANE.SPEED;
    if (v < 0 && sk.lane < LANE.IN_SOFT) v *= hardIn * LANE.IN_PUSH;
    if (v > 0 && sk.lane > LANE.OUT_SOFT) v *= hardOut * 0.6;
    if (sk.lane < LANE.IN_SOFT && !hardIn) v += LANE.RETURN;
    // In a turn you have to turn in: if you don't, you flare wide (faster = more),
    // right out past the band toward the pads.
    const sp = Math.hypot(sk.vx, sk.vy);
    const flare = inTurn(sk.x)
      ? LANE.FLARE * Math.min(1.6, (sp / 12) ** 2) * clamp(1 - Math.max(push, 0) / LANE.FLARE_HOLD, 0, 1)
      : 0;
    if (flare > 0) {
      v += flare; // turning in works against the drift
      if (sk.lane >= LANE.FLARE_MAX && !hardOut) v = Math.min(v, 0);
    } else if (sk.lane > LANE.OUT_SOFT && !hardOut) v -= LANE.RETURN;
    sk.lane = clamp(sk.lane + v * dt, LANE.MIN, LANE.MAX);
    // Too fast for your line: the slide carries you wide (you lose ground, not
    // the race). And if a bump knocks you off your line, your line shifts too.
    if (sk.slip > 0.5 && actual > sk.lane) sk.lane += (actual - sk.lane) * Math.min(1, dt * 6);
    if (Math.abs(actual - sk.lane) > 1.2) sk.lane += (actual - sk.lane) * Math.min(1, dt * 2);
    followLane(sk, sk.lane);
  }

  // ---------- AI ----------
  function aiProfile(level, i) {
    const skill = { easy: 0.82, medium: 0.93, hard: 1.0 }[level] || 0.93;
    return {
      skill,
      block: { easy: 0.25, medium: 0.6, hard: 0.9 }[level] ?? 0.6, // how hard they cover a skater behind
      baseLane: 0.7 + (i % 3) * 0.55,
      lane: 1,
      cadence: { easy: 0.27, medium: 0.2, hard: 0.155 }[level] * (1 + Math.random() * 0.06), // seconds between pushes
      jitter: Math.random() * 10,
      passTimer: 0,
    };
  }

  function aiControl(race, sk, dt) {
    const ai = sk.ai;
    if (sk.fallen > 0 || sk.finished) {
      sk.input = 0;
      if (sk.finished && sk.fallen <= 0) sk.input = 0.15;
      return;
    }
    const sp = Math.hypot(sk.vx, sk.vy);

    // Lane choice: settle on a preferred line; swing out to pass someone slower ahead.
    ai.passTimer = Math.max(0, ai.passTimer - dt);
    for (const o of race.skaters) {
      if (o === sk) continue;
      const gap = o.dist - sk.dist;
      const theirLane = innerDist(o.x, o.y);
      if (gap > 0.3 && gap < 3.2 && Math.abs(theirLane - ai.lane) < 1.0) {
        const theirSp = Math.hypot(o.vx, o.vy);
        if (sp > theirSp - 0.3 || o.fallen > 0) ai.passTimer = 1.6;
      }
    }
    const wobble = Math.sin(race.t * 0.7 + ai.jitter) * 0.25;
    let want = ai.passTimer > 0 ? ai.baseLane + 1.6 : ai.baseLane + wobble;
    // Blocking: someone right behind us? Move across to cover their line.
    if (ai.passTimer <= 0) {
      let chaser = null;
      for (const o of race.skaters) {
        if (o === sk || o.fallen > 0) continue;
        const gap = sk.dist - o.dist;
        if (gap > 0.4 && gap < 3 && (!chaser || gap < sk.dist - chaser.dist)) chaser = o;
      }
      if (chaser) want += (clamp(innerDist(chaser.x, chaser.y), LANE.IN_SOFT, LANE.OUT_SOFT) - want) * ai.block;
      ai.blocking = Boolean(chaser);
    }
    want = clamp(want, LANE.IN_SOFT, LANE.OUT_SOFT);
    // Covering someone is a reaction, so it's a bit slower than a planned move.
    const laneRate = ai.blocking && ai.passTimer <= 0 ? 0.8 : 1.2;
    ai.lane += clamp(want - ai.lane, -laneRate * dt, laneRate * dt);
    followLane(sk, ai.lane);

    // Speed: don't carry more into the turn than the grip can hold.
    const ahead = pointAt(sk.s + 6 + sp * 0.5, ai.lane);
    let vlim = 99;
    if (ahead.turn || inTurn(sk.x)) {
      const rr = R + ai.lane;
      vlim = Math.sqrt((P.GRIP + P.HAND_GRIP * 0.8) * rr) * ai.skill;
    }
    const finalLap = sk.dist > (race.laps - 1) * L;
    const cad = ai.cadence * (finalLap ? 0.85 : 1);
    if (sp < vlim - 0.2 && race.t - sk.lastStroke >= cad) stroke(race, sk);
  }

  // One fixed physics step for the whole race.
  function step(race, dt) {
    if (race.started) race.t += dt;
    for (const sk of race.skaters) if (sk.ai && !sk.remote && race.started) aiControl(race, sk, dt);
    for (const sk of race.skaters) physics(race, sk, dt);
    collisions(race);
    if (race.started) for (const sk of race.skaters) progress(race, sk);
    for (const b of race.blocks) b.hit = Math.max(0, b.hit - dt * 1.5);
  }

  // Race order: finished first (by place), then by distance covered.
  function standings(race) {
    return [...race.skaters].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return b.dist - a.dist;
    });
  }

  const api = {
    P, Lh, R, L, RINK, START_S,
    trackS, innerDist, pointAt, inTurn, wrap, clamp,
    createRace, stroke, step, standings, laneControl, LANE,
    makeAI: (level, i) => aiProfile(level, i),
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Sim = api;
})(typeof self !== "undefined" ? self : this);
