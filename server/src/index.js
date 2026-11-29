// Short Track race server (Cloudflare Worker + Durable Objects).
//
// Each race code (e.g. "KXQT") is one Room. Phones connect with a WebSocket to
// /room/CODE. The room runs the lobby (names, host, settings), starts races on a
// shared clock, and relays each skater's position to the other phones. Every phone
// simulates its own skater (so controls feel instant); the host's phone also runs
// the AI skaters that fill empty spots.
//
// Phones drop their connection when you switch apps, so a player who disconnects
// keeps their spot for GRACE_MS: they're shown as "away", and reconnecting with the
// same player id puts them straight back into the lobby or the race.
import { DurableObject } from "cloudflare:workers";

const MAX_HUMANS = 4;
const SLOTS = 4;
const GRACE_MS = 60_000;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...CORS } });
const makeCode = () => Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join("");
const cleanId = (s) => String(s || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 36);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (url.pathname === "/") return json({ ok: true, service: "short-track", time: Date.now() });

    // A fresh, unused race code.
    if (url.pathname === "/new") {
      for (let i = 0; i < 10; i++) {
        const code = makeCode();
        const info = await env.ROOMS.getByName(code).info();
        if (info.players === 0) return json({ code });
      }
      return json({ error: "Couldn't make a race code, try again." }, 503);
    }

    const m = url.pathname.match(/^\/room\/([A-Za-z]{4})$/);
    if (m) {
      if (request.headers.get("Upgrade") !== "websocket") return json({ error: "Expected a WebSocket" }, 426);
      return env.ROOMS.getByName(m[1].toUpperCase()).fetch(request);
    }
    return json({ error: "Not found" }, 404);
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // players: pid -> { pid, name, slot, connected, awaySince }
    this.meta = { phase: "lobby", hostId: null, settings: { laps: 4, ai: "medium", fill: true }, raceId: 0, roster: [], startAt: 0, players: {} };
    this.last = {}; // latest state message per player (in memory), to restore a reloaded phone
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get("meta");
      if (saved) this.meta = { ...this.meta, ...saved, players: saved.players || {} };
    });
  }

  info() {
    return { players: this.players().length, phase: this.meta.phase };
  }

  players() {
    return Object.values(this.meta.players).sort((a, b) => a.slot - b.slot);
  }
  connected() {
    return this.players().filter((p) => p.connected);
  }
  sockets() {
    return this.ctx.getWebSockets().filter((ws) => (ws.deserializeAttachment() || {}).pid);
  }

  async save() {
    await this.ctx.storage.put("meta", this.meta);
  }

  async fetch(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ pid: null });
    return new Response(null, { status: 101, webSocket: client });
  }

  send(ws, msg) {
    try {
      ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
    } catch {}
  }
  broadcast(msg, except) {
    const data = JSON.stringify(msg);
    for (const ws of this.sockets()) if (ws !== except) this.send(ws, data);
  }

  lobbyMsg() {
    return {
      t: "lobby",
      phase: this.meta.phase,
      hostId: this.meta.hostId,
      settings: this.meta.settings,
      players: this.players().map((p) => ({ id: p.pid, name: p.name, slot: p.slot, away: !p.connected })),
    };
  }
  startMsg() {
    const m = this.meta;
    return { t: "start", raceId: m.raceId, startAt: m.startAt, laps: m.settings.laps, ai: m.settings.ai, hostId: m.hostId, roster: m.roster };
  }

  // Make sure the host is someone who's connected (if anyone is).
  fixHost() {
    const host = this.meta.players[this.meta.hostId];
    if (host && host.connected) return false;
    const next = this.connected()[0] || this.players()[0];
    const changed = (next ? next.pid : null) !== this.meta.hostId;
    this.meta.hostId = next ? next.pid : null;
    return changed;
  }

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const att = ws.deserializeAttachment() || {};
    const me = att.pid ? this.meta.players[att.pid] : null;

    switch (msg.t) {
      case "ping":
        return this.send(ws, { t: "pong", c: msg.c, s: Date.now() });

      case "hello": {
        if (att.pid) return;
        const pid = cleanId(msg.pid) || crypto.randomUUID();
        const known = this.meta.players[pid];
        if (known) {
          // Coming back after switching apps (or a reload): same spot, same race.
          for (const other of this.sockets()) if ((other.deserializeAttachment() || {}).pid === pid) other.close(4002, "replaced");
          known.connected = true;
          known.awaySince = 0;
          if (msg.name) known.name = String(msg.name).trim().slice(0, 14) || known.name;
        } else {
          const all = this.players();
          if (all.length >= MAX_HUMANS) {
            this.send(ws, { t: "error", msg: "That race is full." });
            return ws.close(4000, "full");
          }
          if (this.meta.phase !== "lobby" && all.length > 0) {
            this.send(ws, { t: "error", msg: "That race has already started. Try again when it's over." });
            return ws.close(4001, "started");
          }
          if (all.length === 0) this.meta = { ...this.meta, phase: "lobby", hostId: null };
          const used = new Set(all.map((p) => p.slot));
          let slot = 0;
          while (used.has(slot)) slot++;
          this.meta.players[pid] = {
            pid, slot, connected: true, awaySince: 0,
            name: String(msg.name || "").trim().slice(0, 14) || `Skater ${slot + 1}`,
          };
        }
        ws.serializeAttachment({ pid });
        if (!this.meta.hostId) this.meta.hostId = pid;
        await this.save();
        this.send(ws, { t: "welcome", id: pid, s: Date.now(), rejoin: Boolean(known) });
        // Back mid-race: resend the race, plus where everyone (including you) was last seen.
        if (known && this.meta.phase === "racing") this.send(ws, { ...this.startMsg(), resume: true, last: this.last });
        if (known) this.broadcast({ t: "back", id: pid }, ws);
        return this.broadcast(this.lobbyMsg());
      }

      case "settings": {
        if (!me || me.pid !== this.meta.hostId || this.meta.phase !== "lobby") return;
        const s = this.meta.settings;
        if ([4, 9, 14].includes(msg.laps)) s.laps = msg.laps;
        if (["easy", "medium", "hard"].includes(msg.ai)) s.ai = msg.ai;
        if (typeof msg.fill === "boolean") s.fill = msg.fill;
        await this.save();
        return this.broadcast(this.lobbyMsg());
      }

      case "start": {
        if (!me || me.pid !== this.meta.hostId) return; // the host can also restart ("race again")
        const roster = [];
        for (let slot = 0; slot < SLOTS; slot++) {
          const h = this.players().find((p) => p.slot === slot);
          if (h) roster.push({ slot, kind: "human", id: h.pid, name: h.name });
          else if (this.meta.settings.fill) roster.push({ slot, kind: "ai", id: `ai${slot}`, name: ["Ava", "Kim", "Liu", "Max"][slot] });
        }
        this.meta.phase = "racing";
        this.meta.raceId++;
        this.meta.roster = roster;
        this.meta.startAt = Date.now() + 4500; // everyone's countdown ends together
        this.last = {};
        await this.save();
        return this.broadcast(this.startMsg());
      }

      // A skater's position (from its own phone), or the AI skaters (from the host).
      case "s":
      case "ai":
        if (!me || this.meta.phase !== "racing") return;
        msg.id = me.pid;
        if (msg.r === this.meta.raceId) {
          if (msg.t === "s") this.last[me.pid] = { ts: msg.ts, k: msg.k };
          else for (const row of msg.k) this.last["ai" + row[0]] = { ts: msg.ts, k: row.slice(1) };
        }
        return this.broadcast(msg, ws);

      case "lobby": {
        // Host takes everyone back to the lobby after a race.
        if (!me || me.pid !== this.meta.hostId) return;
        this.meta.phase = "lobby";
        await this.save();
        return this.broadcast(this.lobbyMsg());
      }

      case "leave": {
        // Leaving on purpose: give up the spot now.
        if (!me) return;
        ws.serializeAttachment({ pid: null });
        await this.remove(me.pid);
        return ws.close(1000, "left");
      }
    }
  }

  async webSocketClose(ws, code) {
    // Finish the close handshake so the phone sees the socket close promptly.
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, "bye");
    } catch {}
    await this.away(ws);
  }
  async webSocketError(ws) {
    await this.away(ws);
  }

  // Connection dropped (switched apps, lost signal...): keep the spot for a while.
  async away(ws) {
    const att = ws.deserializeAttachment() || {};
    const p = att.pid && this.meta.players[att.pid];
    if (!p) return;
    // A newer connection for the same player may already have replaced this one.
    if (this.sockets().some((other) => other !== ws && (other.deserializeAttachment() || {}).pid === p.pid)) return;
    p.connected = false;
    p.awaySince = Date.now();
    const hostChanged = this.fixHost();
    await this.save();
    await this.ctx.storage.setAlarm(Date.now() + GRACE_MS + 1000);
    this.broadcast({ t: "away", id: p.pid, hostId: this.meta.hostId, hostChanged });
    this.broadcast(this.lobbyMsg());
  }

  // Drop players who've been away too long.
  async alarm() {
    const now = Date.now();
    const stale = this.players().filter((p) => !p.connected && now - p.awaySince >= GRACE_MS);
    for (const p of stale) await this.remove(p.pid);
    const waiting = this.players().filter((p) => !p.connected);
    if (waiting.length) await this.ctx.storage.setAlarm(Math.min(...waiting.map((p) => p.awaySince)) + GRACE_MS + 1000);
  }

  async remove(pid) {
    if (!this.meta.players[pid]) return;
    delete this.meta.players[pid];
    delete this.last[pid];
    if (this.players().length === 0) {
      this.meta.phase = "lobby";
      this.meta.hostId = null;
      await this.save();
      return;
    }
    this.fixHost();
    await this.save();
    this.broadcast({ t: "left", id: pid, hostId: this.meta.hostId });
    this.broadcast(this.lobbyMsg());
  }
}
