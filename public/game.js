// Short Track: rendering, input and race flow. Physics lives in sim.js.
(() => {
  const $ = (id) => document.getElementById(id);
  const { L, Lh, R, RINK, P } = Sim;

  const canvas = $("view");
  const ctx = canvas.getContext("2d");
  const mini = $("minimap");
  const mctx = mini.getContext("2d");

  const COLORS = [
    { name: "You", color: "#ff3b5c", helmet: "#ffffff" },
    { name: "Ava", color: "#2ec4ff", helmet: "#0f2a5a" },
    { name: "Kim", color: "#ffc53d", helmet: "#3a2a00" },
    { name: "Liu", color: "#3ddc84", helmet: "#0c3b22" },
  ];

  let race = null;
  let me = null;
  let settings = { laps: 4, ai: "medium", sens: "low", steer: "tilt", view: "3d" };
  try {
    Object.assign(settings, JSON.parse(localStorage.getItem("st-settings")) || {});
  } catch {}
  const saveSettings = () => {
    try {
      localStorage.setItem("st-settings", JSON.stringify(settings));
    } catch {}
  };
  // ?demo: your skater drives itself (for testing / showing off).
  const DEMO = new URLSearchParams(location.search).has("demo");
  let state = "menu"; // menu | countdown | race | done
  let paused = false;
  let countdown = 0;
  let cam = { x: 0, y: 0, h: 0 };
  let particles = [];
  let callout = { text: "", t: 0, color: "#fff" };

  // ---------- Pre-rendered rink ----------
  const PPM = 16; // pixels per meter for the rink texture
  const rinkImg = document.createElement("canvas");
  function buildRink() {
    const W = RINK.hx * 2, H = RINK.hy * 2;
    rinkImg.width = W * PPM;
    rinkImg.height = H * PPM;
    const g = rinkImg.getContext("2d");
    // world (x, y up) -> texture pixels
    g.setTransform(PPM, 0, 0, -PPM, RINK.hx * PPM, RINK.hy * PPM);
    // ice
    const grad = g.createLinearGradient(-RINK.hx, 0, RINK.hx, 0);
    grad.addColorStop(0, "#e6f1fa");
    grad.addColorStop(0.5, "#f4f9fd");
    grad.addColorStop(1, "#e6f1fa");
    g.fillStyle = grad;
    roundRect(g, -RINK.hx, -RINK.hy, W, H, RINK.r);
    g.fill();
    // skate scratches
    g.save();
    roundRect(g, -RINK.hx, -RINK.hy, W, H, RINK.r);
    g.clip();
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    g.lineWidth = 0.03;
    for (let i = 0; i < 900; i++) {
      const s = rnd() * L, o = rnd() * 6 - 1;
      const p = Sim.pointAt(s, o), q = Sim.pointAt(s + 2 + rnd() * 5, o + (rnd() - 0.5) * 1.2);
      g.strokeStyle = `rgba(150, 180, 210, ${0.08 + rnd() * 0.12})`;
      g.beginPath();
      g.moveTo(p.x, p.y);
      g.quadraticCurveTo((p.x + q.x) / 2 + (rnd() - 0.5), (p.y + q.y) / 2 + (rnd() - 0.5), q.x, q.y);
      g.stroke();
    }
    g.restore();
    // infield tint and center logo ring
    g.fillStyle = "rgba(46, 140, 220, 0.06)";
    stadium(g, R - 0.3);
    g.fill();
    g.strokeStyle = "rgba(46, 120, 200, 0.18)";
    g.lineWidth = 0.25;
    g.beginPath();
    g.arc(0, 0, 4, 0, Math.PI * 2);
    g.stroke();
    // painted block positions for alternate tracks (faint)
    g.strokeStyle = "rgba(20, 60, 120, 0.12)";
    g.lineWidth = 0.08;
    for (const off of [1.2, 2.4]) {
      g.setLineDash([0.4, 0.6]);
      stadium(g, R + off);
      g.stroke();
    }
    g.setLineDash([]);
    // block line
    g.strokeStyle = "rgba(20, 60, 120, 0.35)";
    g.lineWidth = 0.06;
    stadium(g, R);
    g.stroke();
    // start / finish line
    const sp = Sim.pointAt(Sim.START_S, 0);
    g.fillStyle = "#d81f43";
    g.fillRect(sp.x - 0.08, -RINK.hy + 1, 0.16, RINK.hy - 1 - R + 0.1);
    // boards / crash pads
    g.lineWidth = 1.0;
    g.strokeStyle = "#1f4fa8";
    roundRect(g, -RINK.hx + 0.5, -RINK.hy + 0.5, W - 1, H - 1, RINK.r - 0.5);
    g.stroke();
    g.lineWidth = 0.18;
    g.strokeStyle = "#ffffff";
    roundRect(g, -RINK.hx + 1.05, -RINK.hy + 1.05, W - 2.1, H - 2.1, RINK.r - 1.05);
    g.stroke();
  }
  function stadium(g, r) {
    g.beginPath();
    g.arc(Lh, 0, r, -Math.PI / 2, Math.PI / 2);
    g.arc(-Lh, 0, r, Math.PI / 2, (3 * Math.PI) / 2);
    g.closePath();
  }
  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
  buildRink();

  // 3D chase view (falls back to top-down if WebGL isn't available).
  const canvas3d = $("view3d");
  const view3d = window.createView3D ? window.createView3D({ canvas: canvas3d, rinkImg, colors: COLORS }) : null;
  const use3d = () => Boolean(view3d) && settings.view !== "2d";

  // ---------- Canvas sizing ----------
  let W = 0, H = 0, DPR = 1;
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    if (view3d) view3d.resize(W, H, DPR);
  }
  window.addEventListener("resize", resize);
  resize();

  // ---------- Input ----------
  const input = { padSteer: 0, padActive: false, keyIn: false, keyOut: false, keySteer: 0 };
  // Touch steering: drag the ball in the bowl (used when tilt is off or unavailable).
  const pad = $("tiltBox");
  let padStart = 0, padId = null;
  pad.addEventListener("pointerdown", (e) => {
    if (useTilt() || e.target.closest("button")) return;
    padId = e.pointerId;
    padStart = e.clientX;
    pad.setPointerCapture(e.pointerId);
    pad.classList.add("active");
    input.padActive = true;
    e.preventDefault();
  });
  pad.addEventListener("pointermove", (e) => {
    if (e.pointerId !== padId) return;
    const range = Math.min(140, pad.clientWidth * 0.4);
    input.padSteer = Sim.clamp((padStart - e.clientX) / range, -1, 1); // drag left = toward the inside
  });
  const padUp = (e) => {
    if (e.pointerId !== padId) return;
    padId = null;
    input.padActive = false;
    input.padSteer = 0;
    pad.classList.remove("active");
  };
  pad.addEventListener("pointerup", padUp);
  pad.addEventListener("pointercancel", padUp);

  // Leg buttons: alternate LEFT and RIGHT to skate.
  const legBtns = { "-1": $("legL"), "1": $("legR") };
  for (const btn of Object.values(legBtns)) {
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      btn.classList.add("down");
      legPush(+btn.dataset.leg);
    });
    const up = () => btn.classList.remove("down");
    btn.addEventListener("pointerup", up);
    btn.addEventListener("pointercancel", up);
    btn.addEventListener("pointerleave", up);
  }

  // Keyboard shortcuts never apply while you're typing in a text box.
  const typing = (e) => {
    const el = e.target;
    return el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
  };
  window.addEventListener("keydown", (e) => {
    if (e.repeat || typing(e)) return;
    if (["ArrowLeft", "KeyA"].includes(e.code)) input.keyIn = true;
    else if (["ArrowRight", "KeyD"].includes(e.code)) input.keyOut = true;
    else if (["KeyF", "KeyZ"].includes(e.code)) legPush(-1);
    else if (["KeyJ", "KeyX"].includes(e.code)) legPush(1);
    else return;
    e.preventDefault();
  });
  window.addEventListener("keyup", (e) => {
    if (["ArrowLeft", "KeyA"].includes(e.code)) input.keyIn = false;
    if (["ArrowRight", "KeyD"].includes(e.code)) input.keyOut = false;
  });
  // stop iOS double-tap zoom / long-press menus
  document.addEventListener("contextmenu", (e) => e.preventDefault());
  document.addEventListener("dblclick", (e) => e.preventDefault());

  function legPush(leg) {
    if (!race || !me || me.ai || (paused && mode !== "online")) return;
    if (state === "countdown") return; // false starts just don't count
    const q = Sim.stroke(race, me, leg);
    if (q === 0) return;
    if (me.sameLeg) {
      say("Alternate legs!", "#ffc53d", 0.7);
      const b = legBtns[leg];
      b.classList.remove("bad");
      void b.offsetWidth;
      b.classList.add("bad");
    }
  }

  // ---------- Tilt steering ----------
  // Turn the phone like a steering wheel: turn left to lean in, right to go wide.
  // We measure the wheel angle from the direction of gravity across the screen,
  // which reads the same however far back you hold the phone (the raw left/right
  // "gamma" reading doesn't: it's sluggish when the phone is flat-ish and wildly
  // exaggerated when it's upright).
  const tilt = { ok: false, asked: false, roll: 0, zero: 0, steer: 0, flat: false, has: false };
  // Steering is a ball in a bowl. Your lean is where the ball is. Gravity always
  // pulls it back to the middle (straight), so small wobbles don't move it at
  // all; a clear turn of the phone pushes it up the side and the lean builds
  // smoothly; straighten up and it rolls back to center by itself.
  // Sensitivity: range = degrees of phone turn for a full push; spring = how
  // strongly and quickly the bowl pulls back (lower = slower, heavier ball).
  const SENS = {
    dull: { range: 45, spring: 4.5 },
    low: { range: 38, spring: 7 },
    medium: { range: 32, spring: 10 },
    high: { range: 26, spring: 15 },
  };
  const BALL_GRAVITY = 0.18; // pushes below 18% of full don't move the ball at all
  const ball = { p: 0, v: 0 };
  function stepBall(push, dt) {
    const S = sens();
    const k = S.spring / (1 - BALL_GRAVITY); // full push holds the ball at the edge
    const force = k * push;
    const grav = BALL_GRAVITY * k;
    // Resting in the middle and the push can't beat gravity: stay put.
    if (ball.p === 0 && Math.abs(force) <= grav) {
      ball.v = 0;
      return;
    }
    const a = force - grav * Math.sign(ball.p || force) - S.spring * ball.p - 1.4 * Math.sqrt(S.spring) * ball.v;
    ball.v += a * dt;
    const before = ball.p;
    ball.p += ball.v * dt;
    // Rolled back through the middle with nothing pushing: settle there.
    if (Math.sign(before) !== Math.sign(ball.p) && Math.abs(force) <= grav) ball.p = ball.v = 0;
    if (Math.abs(ball.p) > 1) {
      ball.p = Math.sign(ball.p);
      ball.v = 0;
    }
  }
  const sens = () => SENS[settings.sens] || SENS.low;
  const D2R = Math.PI / 180;
  const wrapDeg = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
  function onOrient(e) {
    if (e.gamma == null || e.beta == null) return;
    // Gravity across the screen, in device axes (x right, y up the screen).
    const b = e.beta * D2R, g = e.gamma * D2R;
    const gx = -Math.cos(b) * Math.sin(g), gy = Math.sin(b);
    // Lying (nearly) flat: there's no wheel angle to read, so hold the last one.
    tilt.flat = Math.hypot(gx, gy) < 0.3;
    if (tilt.flat) return;
    const angle = Math.atan2(gx, gy) / D2R; // positive = turned left (counterclockwise)
    if (!tilt.has) {
      tilt.has = true;
      tilt.roll = angle;
    }
    // Light smoothing to take the edge off hand shake and tap jolts.
    tilt.roll = wrapDeg(tilt.roll + wrapDeg(angle - tilt.roll) * 0.35);
    if (!tilt.ok) {
      tilt.ok = true;
      recenter();
      showSteering();
      updateSetup();
    }
  }
  // Start listening for tilt and ask the browser for permission where it needs it
  // (iPhone/iPad and some newer browsers; must be called from a tap). Resolves to
  // "granted", "denied", "error" or "unsupported".
  let listening = false;
  async function enableTilt() {
    const D = window.DeviceOrientationEvent;
    if (!D) return "unsupported";
    // Listen regardless: if no readings ever arrive (no sensor, or permission
    // refused), tilt just stays off and touch steering is used instead.
    if (!listening) {
      window.addEventListener("deviceorientation", onOrient);
      listening = true;
    }
    if (typeof D.requestPermission !== "function") return "granted";
    try {
      return await D.requestPermission();
    } catch {
      return "error";
    }
  }
  function recenter() {
    tilt.zero = tilt.roll;
  }
  $("recenterBtn").addEventListener("click", recenter);
  const useTilt = () => tilt.ok && settings.steer !== "touch";
  function showSteering() {
    pad.classList.toggle("touch", !useTilt());
    $("recenterBtn").hidden = !useTilt();
    $("steerHint").textContent = useTilt() ? "" : "drag";
  }

  function updatePlayerInput(dt) {
    const S = sens();
    // What you're pushing with: drag pad, keys, or the phone's wheel angle.
    let push = 0;
    if (input.padActive) push = input.padSteer;
    else if (input.keyIn) push = 1;
    else if (input.keyOut) push = -0.7;
    else if (useTilt()) push = Sim.clamp(wrapDeg(tilt.roll - tilt.zero) / S.range, -1, 1);
    input.raw = push;
    stepBall(push, dt);
    // The skater follows the track; the ball moves your line across it.
    Sim.laneControl(race, me, ball.p, dt);
  }
  // Draw the ball in the bowl (your lean) and a tick for where you're pushing.
  const onCurve = (x) => {
    const t = (x + 100) / 200;
    return -30 + 120 * t * (1 - t); // the bowl's quadratic curve
  };
  function updateSteerUi() {
    if (!me) return;
    const bx = Sim.clamp(-ball.p * 95, -95, 95);
    const dot = $("tiltDot");
    const cx = bx.toFixed(1), cy = (onCurve(bx) - 10).toFixed(1);
    if (dot.getAttribute("cx") !== cx) dot.setAttribute("cx", cx);
    if (dot.getAttribute("cy") !== cy) dot.setAttribute("cy", cy);
    const tx = Sim.clamp(-(input.raw || 0) * 95, -95, 95).toFixed(1);
    const tick = $("pushTick");
    if (tick.dataset.x !== tx) {
      tick.dataset.x = tx;
      tick.setAttribute("transform", `translate(${tx},0)`);
    }
  }

  // ---------- Race flow ----------
  function startRace() {
    const players = COLORS.map((c, i) => ({ name: c.name, color: c.color, ai: i === 0 ? (DEMO ? "hard" : null) : settings.ai }));
    race = Sim.createRace({ laps: settings.laps, players });
    // Put the player on a random start lane.
    const lane = Math.floor(Math.random() * 4);
    const pos = race.skaters.map((s) => ({ x: s.x, y: s.y }));
    [pos[0], pos[lane]] = [pos[lane], pos[0]];
    race.skaters.forEach((s, i) => Object.assign(s, pos[i]));
    race.skaters.forEach((s, i) => (s.helmet = COLORS[i].helmet));
    me = race.skaters[0];
    mode = "solo";
    beginRace();
  }

  // Common race setup (solo or online), once `race` and `me` are set.
  function beginRace() {
    cam = { x: me.x, y: me.y, zoom: 12 };
    ball.p = ball.v = 0;
    particles = [];
    state = "countdown";
    countdown = 3.6;
    $("menu").hidden = true;
    $("results").hidden = true;
    $("online").hidden = true;
    $("pause").hidden = true;
    paused = false;
    $("restartBtn").hidden = mode === "online";
    $("hud").hidden = false;
    mini.hidden = false;
    $("controls").hidden = false;
    $("countdown").hidden = false;
    showSteering();
    if (tilt.ok) recenter(); // however you're holding the phone now = straight
    setTimeout(checkOrientation, 0);
    say("", "#fff", 0);
  }

  function finishRace() {
    state = "done";
    const order = Sim.standings(race);
    const list = $("resList");
    list.innerHTML = "";
    const leader = order[0].finishTime;
    order.forEach((s, i) => {
      const li = document.createElement("li");
      if (s === me) li.className = "me";
      li.innerHTML = `<span class="pos"></span><span class="sw"></span><span class="nm"></span><span class="tm"></span>`;
      li.children[0].textContent = ordinal(i + 1);
      li.children[1].style.background = s.color;
      li.children[2].textContent = s.name;
      li.children[3].textContent = s.finished
        ? i === 0 ? fmt(s.finishTime) : `+${(s.finishTime - leader).toFixed(2)}`
        : s.fallen > 0 || s.dist < (race.laps - 1) * L ? "DNF" : "—";
      list.appendChild(li);
    });
    const place = order.indexOf(me) + 1;
    $("resTitle").textContent = place === 1 ? "🥇 Gold!" : place === 2 ? "🥈 Silver" : place === 3 ? "🥉 Bronze" : `${ordinal(place)} place`;
    $("resSub").textContent = `${settings.laps * 108 > 1000 ? "1500" : settings.laps * 108 > 500 ? "1000" : "500"} m · ${fmt(me.finishTime)}`;
    // Online: only the host can start the next race; everyone can go back to the lobby.
    const again = $("againBtn");
    if (mode === "online") {
      again.disabled = !Online.isHost();
      again.textContent = Online.isHost() ? "Race again" : "Waiting for the host…";
      $("menuBtn").textContent = "Lobby";
    } else {
      again.disabled = false;
      again.textContent = "Race again";
      $("menuBtn").textContent = "Menu";
    }
    setTimeout(() => {
      if (state !== "done") return; // quit or restarted meanwhile
      $("results").hidden = false;
      $("controls").hidden = true;
    }, 400);
  }

  // Ask for motion access from the tap itself (required on iPhone), then race.
  $("raceBtn").onclick = () => {
    enableTilt();
    goPortrait();
    requireSetup(startRace);
  };
  $("againBtn").onclick = () => {
    if (mode === "online") Online.send({ t: "start" });
    else startRace();
  };
  function toMenu() {
    if (mode === "online") {
      mode = "solo";
      Online.leave(true);
    }
    $("online").hidden = true;
    state = "menu";
    paused = false;
    $("pause").hidden = true;
    $("rotate").hidden = true;
    $("results").hidden = true;
    $("countdown").hidden = true;
    $("hud").hidden = true;
    mini.hidden = true;
    $("controls").hidden = true;
    $("menu").hidden = false;
    syncSegs();
  }
  $("menuBtn").onclick = () => {
    if (mode === "online") {
      if (Online.isHost()) Online.send({ t: "lobby" });
      showOnline("lobby");
    } else toMenu();
  };

  // ---------- Before you race ----------
  // Everyone steering by tilt gets two checks before their first race each visit:
  // rotation lock on (or tilting flips the screen), and motion access allowed.
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(navigator.userAgent);
  const setup = { lockOk: false, next: null };
  const setupDone = () => {
    try {
      return sessionStorage.getItem("st-setup") === "1";
    } catch {
      return false;
    }
  };
  function requireSetup(next) {
    // Done this visit: go straight in (tilt readings start as soon as this tap
    // turns the sensor on; if they never come, touch steering takes over).
    if (settings.steer === "touch" || setupDone()) return next();
    setup.next = next;
    $("lockHow").innerHTML = isIOS
      ? "<b>iPhone:</b> swipe down from the top-right corner to open Control Center, then tap the 🔒 lock with the circular arrow (Portrait Orientation Lock)."
      : isAndroid
        ? "<b>Android:</b> swipe down from the top of the screen and turn off <b>Auto-rotate</b> (on some phones it's called Portrait or Rotation lock)."
        : "<b>iPhone:</b> Control Center → 🔒 Portrait Orientation Lock. <b>Android:</b> quick settings → turn off Auto-rotate.";
    $("tiltHow").textContent = "";
    $("tiltHow").classList.remove("warn");
    $("setup").hidden = false;
    updateSetup();
  }
  function updateSetup() {
    if ($("setup").hidden) return;
    $("stepLock").classList.toggle("done", setup.lockOk);
    $("stepLock").querySelector(".step-ok").hidden = !setup.lockOk;
    $("lockDone").hidden = setup.lockOk;
    $("stepTilt").classList.toggle("done", tilt.ok);
    $("stepTilt").querySelector(".step-ok").hidden = !tilt.ok;
    $("tiltAllow").hidden = tilt.ok;
    if (tilt.ok) {
      $("tiltHow").textContent = "Tilt steering is working.";
      $("tiltHow").classList.remove("warn");
    }
    $("setupGo").disabled = !(setup.lockOk && tilt.ok);
  }
  function finishSetup() {
    $("setup").hidden = true;
    const next = setup.next;
    setup.next = null;
    if (next) next();
  }
  $("lockDone").onclick = () => {
    setup.lockOk = true;
    updateSetup();
  };
  $("tiltAllow").onclick = async () => {
    const result = await enableTilt(); // the browser's permission prompt, from this tap
    $("tiltHow").classList.remove("warn");
    $("tiltHow").textContent = "Checking…";
    // Wait a moment for the first readings to arrive.
    for (let i = 0; i < 20 && !tilt.ok; i++) await new Promise((r) => setTimeout(r, 100));
    if (tilt.ok) return updateSetup();
    $("tiltHow").classList.add("warn");
    $("tiltHow").innerHTML =
      result === "denied" && isIOS
        ? "Motion access was turned down. To allow it: open <b>Settings → Apps → Safari → Motion &amp; Orientation Access</b>, turn it on, then come back and reload this page."
        : result === "denied"
          ? "Motion access was turned down. Allow motion sensors for this site in your browser's site settings, then reload this page."
          : "No tilt readings from this browser or device. Try your phone's main browser (Safari or Chrome), or steer by touch instead.";
  };
  $("setupGo").onclick = () => {
    try {
      sessionStorage.setItem("st-setup", "1");
    } catch {}
    finishSetup();
  };
  $("setupTouch").onclick = () => {
    settings.steer = "touch";
    saveSettings();
    syncSegs();
    showSteering();
    finishSetup();
  };

  // ---------- Online ----------
  let mode = "solo"; // "solo" | "online"
  let onlineStartAt = 0;
  let onlineAi = "medium";
  const savedName = () => load("st-name") || "";
  function load(k) {
    try {
      return JSON.parse(localStorage.getItem(k));
    } catch {
      return null;
    }
  }
  function store(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  }
  $("onName").value = savedName();
  $("onCode").addEventListener("input", (e) => (e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, "")));
  const onMsg = (t) => ($("onMsg").textContent = t || "");

  function showOnline(view) {
    state = "menu";
    $("menu").hidden = true;
    $("results").hidden = true;
    $("hud").hidden = true;
    mini.hidden = true;
    $("controls").hidden = true;
    $("countdown").hidden = true;
    $("pause").hidden = true;
    $("online").hidden = false;
    $("onJoin").hidden = view !== "join";
    $("onLobby").hidden = view !== "lobby";
    if (view === "lobby" && Online.lobby) renderLobby(Online.lobby);
  }
  $("onlineBtn").hidden = !Online.available; // shown once the race server is set up (config.js)
  $("onlineBtn").onclick = () => {
    if (!Online.available) {
      alert("Online racing isn't switched on yet: the race server needs to be set up first.");
      return;
    }
    enableTilt(); // ask for motion access now, from a tap
    requireSetup(() => {
      onMsg("");
      showOnline("join");
    });
  };
  $("onBack").onclick = () => toMenu();

  async function joinRace(code) {
    const name = $("onName").value.trim();
    store("st-name", name);
    onMsg("Connecting…");
    try {
      await Online.connect(code, name);
      mode = "online";
      onMsg("");
      showOnline("lobby");
    } catch (e) {
      onMsg(e.message || "Couldn't join that race.");
    }
  }
  $("onCreate").onclick = () => requireSetup(createRace);
  async function createRace() {
    onMsg("Creating a race…");
    try {
      await joinRace(await Online.newCode());
    } catch {
      onMsg("Couldn't reach the race server.");
    }
  }
  $("onJoinBtn").onclick = () => {
    const code = $("onCode").value.trim();
    if (code.length !== 4) return onMsg("Enter the 4-letter race code.");
    enableTilt();
    requireSetup(() => joinRace(code));
  };
  $("onLeave").onclick = () => toMenu();
  $("onStart").onclick = () => Online.send({ t: "start" });
  $("onShare").onclick = async () => {
    const params = new URLSearchParams({ room: Online.code });
    const srv = new URLSearchParams(location.search).get("server");
    if (srv) params.set("server", srv);
    const url = `${location.origin}${location.pathname}?${params}`;
    try {
      if (navigator.share) return await navigator.share({ title: "Short Track", text: `Race me! Code ${Online.code}`, url });
      await navigator.clipboard.writeText(url);
      $("onWait").textContent = "Invite link copied!";
    } catch {}
  };
  // Host settings
  for (const [segId, key] of [["onDistSeg", "onlaps"], ["onFillSeg", "onfill"], ["onAiSeg", "onai"]]) {
    $(segId).addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || !Online.isHost()) return;
      const v = b.dataset[key];
      if (key === "onlaps") Online.send({ t: "settings", laps: +v });
      if (key === "onfill") Online.send({ t: "settings", fill: v === "1" });
      if (key === "onai") Online.send({ t: "settings", ai: v });
    });
  }

  function renderLobby(m) {
    $("onCodeShow").textContent = Online.code || "";
    const list = $("onPlayers");
    list.innerHTML = "";
    for (let slot = 0; slot < 4; slot++) {
      const p = m.players.find((x) => x.slot === slot);
      const li = document.createElement("li");
      li.innerHTML = `<span class="sw"></span><span class="nm"></span>`;
      li.children[0].style.background = COLORS[slot].color;
      if (p) {
        li.children[1].textContent = p.name + (p.id === Online.myId ? " (you)" : p.away ? " (away)" : "");
        if (p.id === Online.myId) li.className = "me";
        if (p.id === m.hostId) li.insertAdjacentHTML("beforeend", `<span class="tag">host</span>`);
      } else {
        li.className = "empty";
        li.children[1].textContent = m.settings.fill ? "AI skater" : "Empty";
      }
      list.appendChild(li);
    }
    const host = m.hostId === Online.myId;
    const s = m.settings;
    for (const b of $("onDistSeg").children) b.classList.toggle("on", +b.dataset.onlaps === s.laps);
    for (const b of $("onFillSeg").children) b.classList.toggle("on", (b.dataset.onfill === "1") === s.fill);
    for (const b of $("onAiSeg").children) b.classList.toggle("on", b.dataset.onai === s.ai);
    for (const b of $("onHostOpts").querySelectorAll("button")) b.disabled = !host;
    $("onAiOpt").hidden = !s.fill;
    $("onStart").hidden = !host;
    $("onWait").textContent = host
      ? m.players.length < 2 ? "Share the code so friends can join, or start now." : `${m.players.length} skaters ready.`
      : "Waiting for the host to start…";
  }

  Online.on("lobby", (m) => {
    if (!$("online").hidden) renderLobby(m);
    takeOverAI();
  });
  Online.on("start", (m) => startOnlineRace(m));
  Online.on("error", (msg) => onMsg(msg));
  Online.on("left", (m) => {
    if (!race || mode !== "online") return;
    const gone = race.skaters.find((s) => s.netKey === m.id);
    if (gone && !gone.gone) {
      gone.gone = true;
      gone.name += " (left)";
      if (!gone.finished) say(`${gone.name.replace(" (left)", "")} left the race`, "#ffc53d", 1.5);
    }
    takeOverAI();
  });
  // Only the host's phone runs the AI skaters; everyone else just shows them.
  // Called whenever the host might have changed.
  function takeOverAI() {
    if (!race || mode !== "online") return;
    const host = Online.isHost();
    for (const s of race.skaters) {
      if (!s.netKey || !s.netKey.startsWith("ai")) continue;
      if (host && s.remote) {
        s.remote = false;
        s.ai = s.ai || Sim.makeAI(onlineAi, s.slot);
        s.s = Sim.trackS(s.x, s.y);
      } else if (!host && !s.remote) {
        s.remote = true; // the new host's phone sends them now
      }
    }
  }
  const tag = (s, suffix) => (s.name = (s.baseName || (s.baseName = s.name)) + suffix);
  Online.on("away", (m) => {
    const s = race && mode === "online" && race.skaters.find((x) => x.netKey === m.id);
    if (s && !s.gone) tag(s, " (away)");
    takeOverAI();
  });
  Online.on("back", (m) => {
    const s = race && mode === "online" && race.skaters.find((x) => x.netKey === m.id);
    if (s && !s.gone) tag(s, "");
  });
  Online.on("reconnecting", () => {
    if (mode !== "online") return;
    say("Reconnecting…", "#ffc53d", 60);
    if (!$("online").hidden) $("onWait").textContent = "Reconnecting…";
  });
  Online.on("rejoined", () => {
    if (mode !== "online") return;
    takeOverAI();
    say("Back in the race!", "#3ddc84", 1.5);
    if (!$("online").hidden && Online.lobby) renderLobby(Online.lobby);
  });
  Online.on("closed", () => {
    if (mode !== "online") return;
    toMenu();
    alert("Lost the connection to the race and couldn't get back in.");
  });

  function startOnlineRace(m) {
    // Reconnected mid-race: carry on with the race we already have.
    if (m.resume && race && mode === "online" && race.raceId === m.raceId && state !== "menu") {
      if (race.started) race.t = (Online.now() - m.startAt) / 1000; // catch up with the race clock
      takeOverAI();
      return;
    }
    mode = "online";
    onlineStartAt = m.startAt;
    onlineAi = m.ai;
    const host = Online.isHost();
    const players = m.roster.map((r) => ({
      name: r.id === Online.myId ? "You" : r.name,
      color: COLORS[r.slot].color,
      ai: r.kind === "ai" && host ? m.ai : null,
    }));
    race = Sim.createRace({ laps: m.laps, players });
    race.skaters.forEach((s, i) => {
      const r = m.roster[i];
      s.slot = r.slot;
      s.helmet = COLORS[r.slot].helmet;
      s.netKey = r.kind === "human" ? r.id : "ai" + r.slot;
      if (r.id !== Online.myId && !(r.kind === "ai" && host)) s.remote = true;
    });
    me = race.skaters.find((s) => s.netKey === Online.myId);
    race.raceId = m.raceId;
    settings.laps = m.laps;
    beginRace();
    // Rejoining a race already under way (e.g. the page was reloaded): pick up
    // where everyone was last seen, on the race's clock.
    if (m.resume && Online.now() > m.startAt) {
      race.started = true;
      state = "race";
      countdown = -1;
      $("countdown").hidden = true;
      race.t = (Online.now() - m.startAt) / 1000;
      for (const s of race.skaters) {
        const last = m.last && m.last[s.netKey];
        if (!last) continue;
        Online.applyState(s, last.k);
        s.s = Sim.trackS(s.x, s.y);
      }
      say("Back in the race!", "#3ddc84", 1.5);
    }
  }

  // The page was reloaded mid-race (iOS does this after a long app switch): rejoin.
  const savedRace = Online.available && Online.saved();
  if (savedRace && savedRace.code) {
    setTimeout(async () => {
      showOnline("join");
      $("onName").value = savedRace.name || savedName();
      $("onCode").value = savedRace.code;
      onMsg("Reconnecting to your race…");
      await joinRace(savedRace.code);
    }, 0);
  }

  // Opened from an invite link (?room=CODE): go straight to joining.
  const inviteCode = new URLSearchParams(location.search).get("room");
  if (inviteCode && Online.available && !savedRace) {
    setTimeout(() => {
      showOnline("join");
      $("onCode").value = inviteCode.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
      onMsg(savedName() ? "Tap Join to race." : "Enter your name, then tap Join.");
    }, 0);
  }

  // ---------- Portrait ----------
  // Phones race upright. Sideways mid-race, the game pauses and asks you to turn back.
  const isPhone = matchMedia("(pointer: coarse)").matches;
  const needsRotate = () => isPhone && window.innerWidth > window.innerHeight;
  function checkOrientation() {
    const racing = race && (state === "race" || state === "countdown");
    const show = racing && needsRotate();
    if (show && !paused) pause();
    $("rotate").hidden = !show;
  }
  window.addEventListener("resize", () => {
    checkOrientation();
    // Flipped the phone round (or rotated it)? Re-zero the steering so it doesn't jump.
    if (tilt.ok && Math.abs(wrapDeg(tilt.roll - tilt.zero)) > 60) recenter();
  });
  function goPortrait() {
    // Android: fullscreen + lock to portrait. (iPhone can't; it just shows the turn prompt.)
    try {
      const el = document.documentElement;
      if (isPhone && el.requestFullscreen && !document.fullscreenElement) {
        el.requestFullscreen({ navigationUI: "hide" })
          .then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock("portrait"))
          .catch(() => {});
      }
    } catch {}
  }

  // ---------- Pause ----------
  function pause() {
    if (!race || paused || (state !== "race" && state !== "countdown")) return;
    paused = true;
    input.keyIn = input.keyOut = false;
    $("pauseRecenterBtn").hidden = !useTilt();
    syncSegs();
    $("pause").hidden = false;
  }
  function resume() {
    if (!paused) return;
    if (needsRotate()) return checkOrientation();
    paused = false;
    acc = 0;
    $("pause").hidden = true;
    if (useTilt()) recenter(); // however you're holding the phone now = straight
  }
  $("pauseBtn").addEventListener("click", pause);
  $("resumeBtn").addEventListener("click", resume);
  $("pauseRecenterBtn").addEventListener("click", () => {
    recenter();
    say("Tilt recentered", "#2ec4ff", 0.8);
    resume();
  });
  $("restartBtn").addEventListener("click", () => {
    paused = false;
    $("pause").hidden = true;
    startRace();
  });
  $("quitBtn").addEventListener("click", toMenu);
  // Pause automatically if you switch apps or lock the phone mid-race.
  document.addEventListener("visibilitychange", () => document.hidden && mode !== "online" && pause());
  window.addEventListener("keydown", (e) => {
    if (typing(e) || (e.code !== "Escape" && e.code !== "KeyP")) return;
    paused ? resume() : pause();
  });

  // Highlight the saved choice in every option group (menu and pause screen).
  function syncSegs() {
    for (const seg of document.querySelectorAll(".seg")) {
      for (const x of seg.children) {
        const on =
          (x.dataset.laps && +x.dataset.laps === settings.laps) ||
          (x.dataset.ai && x.dataset.ai === settings.ai) ||
          (x.dataset.sens && x.dataset.sens === settings.sens) ||
          (x.dataset.steer && x.dataset.steer === settings.steer) ||
          (x.dataset.view && x.dataset.view === settings.view);
        x.classList.toggle("on", Boolean(on));
      }
    }
  }
  for (const segId of ["distSeg", "aiSeg", "sensSeg", "pauseSensSeg", "steerSeg", "pauseSteerSeg", "viewSeg", "pauseViewSeg"]) {
    const seg = $(segId);
    seg.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      for (const x of seg.children) x.classList.toggle("on", x === b);
      if (b.dataset.laps) settings.laps = +b.dataset.laps;
      if (b.dataset.ai) settings.ai = b.dataset.ai;
      if (b.dataset.sens) settings.sens = b.dataset.sens;
      if (b.dataset.steer) settings.steer = b.dataset.steer;
      if (b.dataset.view) settings.view = b.dataset.view;
      saveSettings();
      syncSegs();
      showSteering();
    });
  }
  syncSegs(); // show saved choices

  const ordinal = (n) => n + (["th", "st", "nd", "rd"][n] || "th");
  const fmt = (t) => {
    const m = Math.floor(t / 60);
    const s = (t % 60).toFixed(2).padStart(5, "0");
    return m ? `${m}:${s}` : `${(t % 60).toFixed(2)}`;
  };
  function say(text, color, secs) {
    callout = { text, color, t: secs };
  }

  // ---------- Loop ----------
  const STEP = 1 / 120;
  let acc = 0, last = performance.now();
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (race && state !== "menu" && (!paused || mode === "online")) {
      // Online: the countdown runs on the server's clock so everyone starts together.
      if (mode === "online" && state === "countdown") countdown = (onlineStartAt - Online.now()) / 1000 + 0.6;
      if (state === "countdown") {
        countdown -= dt;
        const n = Math.ceil(countdown - 0.6);
        $("countdown").textContent = n > 0 ? n : "GO!";
        if (countdown <= 0.6 && !race.started) {
          race.started = true;
          state = "race";
        }
      }
      if (state === "race" && countdown > -1) {
        countdown -= dt;
        if (countdown <= 0) $("countdown").hidden = true;
      }
      if (mode === "online") Online.applyRemote(race);
      acc += dt;
      while (acc >= STEP) {
        if (!me.ai) updatePlayerInput(STEP);
        Sim.step(race, STEP);
        acc -= STEP;
      }
      if (mode === "online" && race.started) Online.maybeSend(race, me);
      handleEvents();
      // After you cross the line, let the others finish (up to 8 s) before the results.
      if (state === "race" && me.finished && (race.skaters.every((s) => s.finished) || race.t - me.finishTime > 8)) finishRace();
      updateParticles(dt);
      updateHud(dt);
    }
    draw(dt);
    requestAnimationFrame(frame);
  }

  function handleEvents() {
    for (const e of race.events) {
      if (e.type === "fall" && e.id === me.id) say(e.why === "slid out" ? "WIPEOUT! Too much lean for that speed" : "DOWN!", "#ff4d4f", 1.6);
      if (e.type === "fall" && e.id !== me.id) say(`${race.skaters[e.id].name} is down!`, "#ffc53d", 1.1);
      if (e.type === "block" && e.id === me.id) say("Clipped a block!", "#ffc53d", 0.8);
      if (e.type === "finish" && e.id === me.id) {
        // Place from the standings (online, other phones' finishers count too).
        const place = Sim.standings(race).indexOf(me) + 1;
        say(place === 1 ? "WINNER!" : `${ordinal(place)}!`, "#fff", 2);
      }
      if (e.type === "fall") burst(race.skaters[e.id], 26);
    }
    race.events.length = 0;
  }

  // ---------- HUD ----------
  let hudAcc = 0;
  function updateHud(dt) {
    hudAcc += dt;
    const sp = Math.hypot(me.vx, me.vy);
    // Grip bar: 1.0 load = the limit line (2/3 of the bar).
    const load = me.fallen > 0 ? 0 : Math.max(me.load, me.slip > 0.2 ? 1 + me.slip / P.FALL_SLIP / 2 : 0);
    const fill = $("gripFill");
    fill.style.width = `${Math.min(1, load / 1.5) * 100}%`;
    fill.style.background = load < 0.8 ? "var(--ok)" : load < 1 ? "var(--warn)" : "var(--bad)";
    if (hudAcc > 0.1) {
      hudAcc = 0;
      const lap = Math.min(race.laps, Math.floor(Math.max(0, me.dist) / L) + 1);
      setText($("lap"), `${lap}/${race.laps}`);
      setText($("place"), ordinal(Sim.standings(race).indexOf(me) + 1));
      setText($("speed"), Math.round(sp * 3.6));
      setText($("time"), (me.finished ? me.finishTime : race.t).toFixed(1));
    }
    // Callouts
    let text = callout.text, color = callout.color;
    callout.t -= dt;
    if (callout.t <= 0) {
      text = "";
      if (state === "race" && me.fallen <= 0) {
        if (me.slip > 1.2) (text = "SLIDING — ease the lean!"), (color = "#ff4d4f");
        else if (me.slip > 0.5) (text = "Sliding"), (color = "#ffc53d");
        else if (me.offLine) (text = "Off the track line!"), (color = "#ffc53d");
        else if (useTilt() && tilt.flat) (text = "Hold your phone up to steer"), (color = "#2ec4ff");
        else if (me.hand) (text = "Hand down"), (color = "#2ec4ff");
        else if (me.draft) (text = "Drafting"), (color = "#3ddc84");
        const lapsLeft = race.laps - Math.floor(me.dist / L);
        if (!text && lapsLeft === 1 && race.laps > 1) (text = "BELL LAP"), (color = "#ffffff");
      }
    }
    const el = $("callout");
    setText(el, text);
    if (el.style.color !== color) el.style.color = color;
    // Leg buttons: the next leg glows.
    const next = me.legsUsed ? -me.strokeLeg : 0;
    for (const [leg, btn] of Object.entries(legBtns)) btn.classList.toggle("next", next === 0 || +leg === next);
    updateSteerUi();
  }
  function setText(el, t) {
    t = String(t);
    if (el.textContent !== t) el.textContent = t;
  }

  // ---------- Particles (ice spray) ----------
  function burst(sk, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 1 + Math.random() * 4;
      particles.push({ x: sk.x, y: sk.y, vx: Math.cos(a) * v + sk.vx * 0.3, vy: Math.sin(a) * v + sk.vy * 0.3, life: 0.6 + Math.random() * 0.4 });
    }
  }
  function updateParticles(dt) {
    for (const sk of race.skaters) {
      if (sk.fallen > 0) continue;
      const n = sk.slip > 0.4 ? 3 : sk.strokeAnim > 0.9 ? 1 : 0;
      for (let i = 0; i < n; i++) {
        const side = sk.slip > 0.4 ? -1 : sk.strokeLeg;
        const nx = -Math.sin(sk.h), ny = Math.cos(sk.h);
        particles.push({
          x: sk.x - Math.cos(sk.h) * 0.3 + nx * 0.25 * side, y: sk.y - Math.sin(sk.h) * 0.3 + ny * 0.25 * side,
          vx: sk.vx * 0.4 - nx * (1 + Math.random() * 2) * side, vy: sk.vy * 0.4 - ny * (1 + Math.random() * 2) * side,
          life: 0.35 + Math.random() * 0.3,
        });
      }
    }
    for (const p of particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - 3 * dt;
      p.vy *= 1 - 3 * dt;
      p.life -= dt;
    }
    particles = particles.filter((p) => p.life > 0);
    if (particles.length > 400) particles.splice(0, particles.length - 400);
  }

  // ---------- Drawing ----------
  function draw(dt) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    canvas3d.style.visibility = use3d() ? "visible" : "hidden";
    if (use3d()) return draw3d(dt);
    ctx.fillStyle = "#0b1730";
    ctx.fillRect(0, 0, W, H);

    // Camera: the rink never rotates while you skate (only your phone turns); it
    // follows you, looking ahead in the direction you're skating. On a tall
    // (portrait) screen the rink is drawn upright so the straights run up/down.
    let focus = me || { x: 0, y: -R - 1, vx: 0, vy: 0 };
    if (state === "menu" || !race) {
      const t = performance.now() / 1000;
      const p = Sim.pointAt(t * 6, 1.5);
      focus = { x: p.x, y: p.y, vx: Math.cos(p.h) * 6, vy: Math.sin(p.h) * 6 };
    }
    const k = Math.min(1, dt * 4);
    const ahead = H > W ? 0.3 : 0.45;
    cam.x += (focus.x + focus.vx * ahead - cam.x) * k;
    cam.y += (focus.y + focus.vy * ahead - cam.y) * k;

    // Zoom out a little with speed: ~12 m across the short side of the screen at rest, ~15 m flat out.
    const spd = me ? Math.hypot(me.vx, me.vy) : 8;
    cam.zoom = (cam.zoom || 12) + ((12 + spd * 0.2) - (cam.zoom || 12)) * Math.min(1, dt * 2);
    const scale = Math.min(W, H) / cam.zoom;
    ctx.save();
    // Portrait: aim at the open ice between the top bar and the controls, so you
    // (a little behind the camera's look-ahead point) sit just above the controls.
    ctx.translate(W / 2, H > W ? H * 0.36 : H * 0.45);
    if (H > W) ctx.rotate(-Math.PI / 2); // portrait: rink upright
    ctx.scale(scale, -scale);
    ctx.translate(-cam.x, -cam.y);

    // rink
    ctx.save();
    ctx.scale(1, -1);
    ctx.drawImage(rinkImg, -RINK.hx, -RINK.hy, RINK.hx * 2, RINK.hy * 2);
    ctx.restore();

    if (race) {
      // speed streaks on the ice around the player
      if (me && me.fallen <= 0 && state === "race") {
        const sp = Math.hypot(me.vx, me.vy);
        if (sp > 9) {
          ctx.strokeStyle = `rgba(120, 160, 200, ${Math.min(0.35, (sp - 9) * 0.07)})`;
          ctx.lineWidth = 0.03;
          const t = performance.now() / 1000;
          for (let i = 0; i < 14; i++) {
            const a = i * 2.39996 + 0.3, r = 2.5 + ((i * 1.7 + t * sp * 0.25) % 6);
            const sx = me.x + Math.cos(a) * r, sy = me.y + Math.sin(a) * r;
            const ux = me.vx / sp, uy = me.vy / sp;
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(sx - ux * sp * 0.12, sy - uy * sp * 0.12);
            ctx.stroke();
          }
        }
      }
      // blocks
      for (const b of race.blocks) {
        ctx.fillStyle = b.hit > 0 ? "#ff8a3d" : "#1d1f26";
        ctx.beginPath();
        ctx.arc(b.x + b.hit * 0.15, b.y - b.hit * 0.1, 0.17 + b.hit * 0.05, 0, Math.PI * 2);
        ctx.fill();
      }
      // particles
      ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
      for (const p of particles) {
        ctx.globalAlpha = Math.min(1, p.life * 2);
        ctx.fillRect(p.x - 0.04, p.y - 0.04, 0.08, 0.08);
      }
      ctx.globalAlpha = 1;
      // skaters (player last, on top)
      const order = [...race.skaters].sort((a, b) => (a === me) - (b === me));
      for (const sk of order) drawSkater(sk);
      // name tags in screen space
      const m = ctx.getTransform();
      ctx.restore();
      ctx.font = "700 12px system-ui, sans-serif";
      ctx.textAlign = "center";
      for (const sk of race.skaters) {
        if (sk === me) continue;
        const p = m.transformPoint(new DOMPoint(sk.x, sk.y));
        const x = p.x / DPR, y = p.y / DPR - 26;
        ctx.fillStyle = "rgba(8, 16, 34, 0.7)";
        const w = ctx.measureText(sk.name).width + 12;
        ctx.fillRect(x - w / 2, y - 11, w, 16);
        ctx.fillStyle = sk.color;
        ctx.fillText(sk.name, x, y + 1);
      }
    } else {
      ctx.restore();
    }
    drawMinimap();
  }

  // 3D: three.js draws the world; this canvas only adds name tags on top.
  function draw3d(dt) {
    view3d.render({ race, me, menu: state === "menu" || !race, dt, portrait: H > W });
    ctx.clearRect(0, 0, W, H);
    if (race && state !== "menu") {
      ctx.font = "700 12px system-ui, sans-serif";
      ctx.textAlign = "center";
      for (const sk of race.skaters) {
        if (sk === me) continue;
        const p = view3d.project(sk.x, sk.y, 1.55, W, H);
        if (!p || p.y < 0 || p.y > H) continue;
        const w = ctx.measureText(sk.name).width + 12;
        ctx.fillStyle = "rgba(8, 16, 34, 0.7)";
        ctx.fillRect(p.x - w / 2, p.y - 11, w, 16);
        ctx.fillStyle = sk.color;
        ctx.fillText(sk.name, p.x, p.y + 1);
      }
    }
    drawMinimap();
  }

  function drawSkater(sk) {
    const sp = Math.hypot(sk.vx, sk.vy);
    ctx.save();
    ctx.translate(sk.x, sk.y);
    ctx.rotate(sk.h);
    if (sk.fallen > 0) {
      // sprawled on the ice
      ctx.fillStyle = "rgba(0, 0, 0, 0.18)";
      ctx.beginPath();
      ctx.ellipse(0, 0, 0.75, 0.38, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = sk.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, 0.6, 0.26, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = sk.helmet;
      ctx.beginPath();
      ctx.arc(0.62, 0, 0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    const lean = Sim.clamp(sk.load, 0, 1.3) * 0.22; // body shifts toward the inside of the turn
    // shadow
    ctx.fillStyle = "rgba(10, 30, 60, 0.18)";
    ctx.beginPath();
    ctx.ellipse(-0.05, -lean * 0.6, 0.5, 0.34, 0, 0, Math.PI * 2);
    ctx.fill();
    // legs + blades: the pushing leg extends back and out
    const phase = sk.strokeAnim;
    for (const side of [1, -1]) {
      const pushing = side === sk.strokeLeg;
      const ext = pushing ? 0.25 + phase * 0.45 : 0.25;
      const out = pushing ? 0.16 + phase * 0.32 : 0.12;
      const fx = -ext, fy = side * out - lean * 0.3;
      ctx.strokeStyle = shade(sk.color, -0.35);
      ctx.lineWidth = 0.11;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-0.05, side * 0.08);
      ctx.lineTo(fx, fy);
      ctx.stroke();
      ctx.strokeStyle = "#9aa7b8";
      ctx.lineWidth = 0.035;
      ctx.beginPath();
      ctx.moveTo(fx + 0.2, fy);
      ctx.lineTo(fx - 0.22, fy);
      ctx.stroke();
    }
    // hand on the ice (inside of the turn = skater's left)
    if (sk.hand) {
      ctx.strokeStyle = sk.color;
      ctx.lineWidth = 0.08;
      ctx.beginPath();
      ctx.moveTo(0.05, 0.12 + lean);
      ctx.lineTo(0.1, 0.62 + lean);
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(0.1, 0.64 + lean, 0.07, 0, Math.PI * 2);
      ctx.fill();
    } else if (sp > 6 && Math.abs(sk.steer) < 0.35) {
      // arm tucked behind the back on the straights
      ctx.strokeStyle = shade(sk.color, -0.2);
      ctx.lineWidth = 0.08;
      ctx.beginPath();
      ctx.moveTo(0.02, -0.18 + lean);
      ctx.lineTo(-0.28, -0.05 + lean);
      ctx.stroke();
    }
    // body (crouched, from above) and helmet
    ctx.fillStyle = sk.color;
    ctx.beginPath();
    ctx.ellipse(0, lean, 0.32, 0.23, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
    ctx.lineWidth = 0.04;
    ctx.beginPath();
    ctx.moveTo(-0.25, lean);
    ctx.lineTo(0.22, lean);
    ctx.stroke();
    ctx.fillStyle = sk.helmet;
    ctx.beginPath();
    ctx.arc(0.24, lean, 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(160, 220, 255, 0.85)"; // visor
    ctx.beginPath();
    ctx.ellipse(0.33, lean, 0.04, 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
    if (sk === me) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
      ctx.lineWidth = 0.05;
      ctx.beginPath();
      ctx.arc(0, 0, 0.62, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const f = (c) => Math.round(Sim.clamp(c + c * amt, 0, 255));
    return `rgb(${f(n >> 16)}, ${f((n >> 8) & 255)}, ${f(n & 255)})`;
  }

  function drawMinimap() {
    // Same orientation as the main view: upright in portrait.
    const upright = H > W;
    const [cw, ch, css] = upright ? [90, 160, ["68px", "120px"]] : [160, 90, ["120px", "68px"]];
    if (mini.width !== cw || mini.height !== ch) {
      mini.width = cw;
      mini.height = ch;
      mini.style.width = css[0];
      mini.style.height = css[1];
    }
    const w = mini.width, h = mini.height;
    mctx.clearRect(0, 0, w, h);
    if (!race || state === "menu") return;
    const s = Math.min(w, h) / (RINK.hy * 2 + 2);
    mctx.save();
    mctx.translate(w / 2, h / 2);
    if (upright) mctx.rotate(-Math.PI / 2);
    mctx.scale(s, -s);
    mctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
    mctx.lineWidth = 0.9;
    mctx.beginPath();
    mctx.arc(Lh, 0, R + 1.5, -Math.PI / 2, Math.PI / 2);
    mctx.arc(-Lh, 0, R + 1.5, Math.PI / 2, (3 * Math.PI) / 2);
    mctx.closePath();
    mctx.stroke();
    for (const sk of race.skaters) {
      mctx.fillStyle = sk.color;
      mctx.beginPath();
      mctx.arc(sk.x, sk.y, sk === me ? 2.2 : 1.6, 0, Math.PI * 2);
      mctx.fill();
    }
    mctx.restore();
  }

  // ?debug: expose the race for automated tests.
  if (new URLSearchParams(location.search).has("debug")) window.__st = { get race() { return race; }, get me() { return me; }, tilt };

  requestAnimationFrame(frame);
})();
