// Online racing: talks to the race server (server/ in this repo, on Cloudflare).
//
// Every phone simulates its own skater and sends its state ~15 times a second.
// Other skaters are drawn slightly in the past (~110 ms) and smoothly
// interpolated between the updates we've received, which hides network jitter.
// All phones share a clock with the server, so the race starts at the same moment.
(() => {
  // Server address: ?server=https://... overrides config.js (window.ST_SERVER).
  const param = new URLSearchParams(location.search).get("server");
  const SERVER = (param || window.ST_SERVER || "").replace(/\/+$/, "");
  const wsUrl = (code) => SERVER.replace(/^http/, "ws") + "/room/" + code;

  const SEND_HZ = 15;
  const GIVE_UP_MS = 60000; // the server keeps your spot this long after a dropped connection

  // A stable player id for this phone, so the server recognises you when you reconnect.
  const PID = (() => {
    try {
      let id = localStorage.getItem("st-pid");
      if (!id) localStorage.setItem("st-pid", (id = crypto.randomUUID()));
      return id;
    } catch {
      return crypto.randomUUID();
    }
  })();
  const remember = (v) => {
    try {
      if (v) sessionStorage.setItem("st-online", JSON.stringify(v));
      else sessionStorage.removeItem("st-online");
    } catch {}
  };
  const DELAY_MS = 110; // how far in the past remote skaters are drawn
  // Skater fields sent over the network, in this order.
  const FIELDS = ["x", "y", "vx", "vy", "h", "steer", "load", "hand", "slip", "fallen", "strokeLeg", "strokeAnim", "dist", "finishTime", "lane"];
  const ANGLE = new Set(["h"]);
  const STEP = new Set(["hand", "fallen", "strokeLeg", "finishTime"]); // not interpolated

  const pack = (sk) =>
    FIELDS.map((f) => {
      let v = sk[f];
      if (f === "hand") v = v ? 1 : 0;
      if (f === "finishTime") v = sk.finished ? sk.finishTime : -1;
      if (f === "lane") v = sk.lane == null ? -9 : sk.lane;
      return typeof v === "number" ? Math.round(v * 1000) / 1000 : 0;
    });
  const wrap = (a) => {
    a = (a + Math.PI) % (Math.PI * 2);
    return a < 0 ? a + Math.PI : a - Math.PI;
  };

  const api = (window.Online = {
    available: Boolean(SERVER),
    server: SERVER,
    ws: null,
    myId: null,
    pid: PID,
    hostId: null,
    lobby: null,
    raceId: 0,
    offset: 0, // serverTime - localTime
    samples: [],
    buffers: new Map(), // net key -> [{ts, k}]
    handlers: {},
    lastSend: 0,
    pingTimer: null,

    on(name, fn) {
      this.handlers[name] = fn;
    },
    emit(name, data) {
      if (this.handlers[name]) this.handlers[name](data);
    },
    now() {
      return Date.now() + this.offset;
    },
    isHost() {
      return this.myId && this.myId === this.hostId;
    },

    async newCode() {
      const r = await fetch(SERVER + "/new");
      const j = await r.json();
      if (!j.code) throw new Error(j.error || "No code");
      return j.code;
    },

    // The race we were in, if this page was reloaded mid-race (e.g. by iOS).
    saved() {
      try {
        return JSON.parse(sessionStorage.getItem("st-online"));
      } catch {
        return null;
      }
    },

    // Join a race. Resolves once the server welcomes us; afterwards a dropped
    // connection is retried automatically (see reconnect).
    connect(code, name) {
      this.leave(true);
      this.want = { code, name };
      this.code = code;
      remember(this.want);
      return this.open();
    },

    open() {
      return new Promise((resolve, reject) => {
        let settled = false;
        const ws = new WebSocket(wsUrl(this.want.code));
        this.ws = ws;
        this.samples = [];
        ws.onopen = () => {
          this.heard = Date.now();
          ws.send(JSON.stringify({ t: "hello", name: this.want.name, pid: PID }));
          this.ping();
          clearInterval(this.pingTimer);
          // Heartbeat: if the server's gone quiet, the connection is dead (phones can
          // keep a "zombie" socket after you switch apps), so drop it and reconnect.
          this.pingTimer = setInterval(() => {
            if (Date.now() - this.heard > 6000) return this.drop();
            this.ping();
          }, 2000);
        };
        ws.onmessage = (e) => {
          this.heard = Date.now();
          let m;
          try {
            m = JSON.parse(e.data);
          } catch {
            return;
          }
          if (m.t === "welcome") {
            this.myId = m.id;
            this.lostAt = 0;
            clearTimeout(this.retryTimer);
            if (!settled) (settled = true), resolve(this.want.code);
            if (m.rejoin) this.emit("rejoined");
          }
          if (m.t === "error") {
            // Refused (full / already started): don't keep retrying.
            this.want = null;
            remember(null);
            if (!settled) (settled = true), reject(new Error(m.msg));
            else this.emit("error", m.msg);
          }
          this.handle(m);
        };
        ws.onclose = () => {
          clearInterval(this.pingTimer);
          if (this.ws !== ws) return; // replaced or left on purpose
          this.ws = null;
          if (!settled) {
            settled = true;
            // First connection failed outright.
            if (!this.lostAt) return reject(new Error("Couldn't connect to the race server."));
          }
          if (this.want) this.reconnect();
        };
      });
    },

    // Connection dropped (switched apps, lost signal): keep trying for a while.
    reconnect() {
      if (!this.want || this.ws) return;
      if (!this.lostAt) {
        this.lostAt = Date.now();
        this.tries = 0;
        this.emit("reconnecting");
      }
      if (Date.now() - this.lostAt > GIVE_UP_MS) {
        this.want = null;
        remember(null);
        this.lostAt = 0;
        return this.emit("closed");
      }
      clearTimeout(this.retryTimer);
      const delay = Math.min(4000, 300 * 2 ** this.tries++);
      this.retryTimer = setTimeout(() => {
        if (this.ws || !this.want) return;
        this.open().catch(() => {});
      }, document.hidden ? Math.max(delay, 2000) : delay);
    },

    // Leave on purpose (gives up your spot straight away).
    leave(quiet) {
      clearInterval(this.pingTimer);
      clearTimeout(this.retryTimer);
      const ws = this.ws;
      this.ws = null;
      this.want = null;
      this.lostAt = 0;
      remember(null);
      if (ws) {
        try {
          if (ws.readyState === 1) ws.send(JSON.stringify({ t: "leave" }));
          ws.close();
        } catch {}
      }
      this.myId = this.hostId = this.lobby = null;
      this.buffers.clear();
      if (!quiet) this.emit("closed");
    },

    send(msg) {
      if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg));
    },

    ping() {
      this.send({ t: "ping", c: Date.now() });
    },

    // Back in the app: reconnect straight away instead of waiting for the next retry,
    // and check an open-looking connection is really alive.
    wake() {
      if (!this.want) return;
      if (!this.ws) {
        clearTimeout(this.retryTimer);
        this.open().catch(() => {});
        return;
      }
      const sent = Date.now();
      this.ping();
      setTimeout(() => {
        if (this.ws && this.heard < sent) this.drop();
      }, 2500);
    },

    // Abandon the current socket (dead or stuck) and reconnect.
    drop() {
      const ws = this.ws;
      if (!ws) return;
      this.ws = null;
      clearInterval(this.pingTimer);
      ws.onclose = ws.onmessage = null;
      try {
        ws.close();
      } catch {}
      if (this.want) this.reconnect();
    },

    handle(m) {
      switch (m.t) {
        case "pong": {
          // Clock sync: server time is roughly its stamp plus half the round trip.
          const now = Date.now();
          const rtt = now - m.c;
          this.samples.push({ rtt, off: m.s + rtt / 2 - now });
          if (this.samples.length > 10) this.samples.shift();
          const best = [...this.samples].sort((a, b) => a.rtt - b.rtt).slice(0, 3);
          this.offset = best.reduce((a, b) => a + b.off, 0) / best.length;
          this.rtt = best[0].rtt;
          if (this.samples.length < 5) setTimeout(() => this.ping(), 150); // quick first sync
          break;
        }
        case "lobby":
          this.lobby = m;
          this.hostId = m.hostId;
          this.emit("lobby", m);
          break;
        case "start":
          this.raceId = m.raceId;
          this.hostId = m.hostId;
          this.buffers.clear();
          this.emit("start", m);
          break;
        case "s":
          if (m.r === this.raceId) this.push(m.id, m.ts, m.k);
          break;
        case "ai":
          if (m.r === this.raceId) for (const row of m.k) this.push("ai" + row[0], m.ts, row.slice(1));
          break;
        case "left":
          this.hostId = m.hostId;
          this.emit("left", m);
          break;
        case "away":
          this.hostId = m.hostId;
          this.emit("away", m);
          break;
        case "back":
          this.emit("back", m);
          break;
      }
    },

    push(key, ts, k) {
      let buf = this.buffers.get(key);
      if (!buf) this.buffers.set(key, (buf = []));
      buf.push({ ts, k });
      if (buf.length > 40) buf.shift();
    },

    // Send our skater (and, for the host, the AI skaters) ~15 times a second.
    maybeSend(race, me) {
      const now = this.now();
      if (now - this.lastSend < 1000 / SEND_HZ) return;
      this.lastSend = now;
      this.send({ t: "s", r: this.raceId, ts: now, k: pack(me) });
      if (this.isHost()) {
        const ai = race.skaters.filter((s) => s.ai && !s.remote).map((s) => [s.slot, ...pack(s)]);
        if (ai.length) this.send({ t: "ai", r: this.raceId, ts: now, k: ai });
      }
    },

    // Place each remote skater where it was DELAY_MS ago (interpolated).
    applyRemote(race) {
      const t = this.now() - DELAY_MS;
      for (const sk of race.skaters) {
        if (!sk.remote || !sk.netKey) continue;
        const buf = this.buffers.get(sk.netKey);
        if (!buf || !buf.length) continue;
        while (buf.length > 2 && buf[1].ts <= t) buf.shift();
        let a = buf[0], b = buf[1];
        let k;
        if (!b || t <= a.ts) {
          // Nothing newer yet: carry on along the last known velocity (briefly).
          const last = buf[buf.length - 1];
          const ahead = Math.min(0.25, Math.max(0, (t - last.ts) / 1000));
          k = [...last.k];
          k[0] += k[2] * ahead;
          k[1] += k[3] * ahead;
        } else {
          const f = Math.min(1, (t - a.ts) / Math.max(1, b.ts - a.ts));
          k = a.k.map((av, i) => {
            const name = FIELDS[i];
            const bv = b.k[i];
            if (STEP.has(name)) return f < 0.5 ? av : bv;
            if (ANGLE.has(name)) return av + wrap(bv - av) * f;
            return av + (bv - av) * f;
          });
        }
        this.applyState(sk, k);
      }
    },

    // Copy a packed state onto a skater.
    applyState(sk, k) {
      FIELDS.forEach((name, i) => {
        const v = k[i];
        if (name === "hand") sk.hand = v > 0.5;
        else if (name === "finishTime") {
          if (v >= 0 && !sk.finished) {
            sk.finished = true;
            sk.finishTime = v;
          }
        } else if (name === "lane") sk.lane = v === -9 ? null : v;
        else sk[name] = v;
      });
    },
  });
  document.addEventListener("visibilitychange", () => !document.hidden && api.wake());
  window.addEventListener("online", () => api.wake());
})();
