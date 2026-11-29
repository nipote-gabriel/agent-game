// Short Track race server (Cloudflare Worker + Durable Objects).
//
// Each race code (e.g. "KXQT") is one Room. Phones connect with a WebSocket to
// /room/CODE. The room runs the lobby (names, host, settings), starts races on a
// shared clock, and relays each skater's position to the other phones. Every phone
// simulates its own skater (so controls feel instant); the host's phone also runs
// the AI skaters that fill empty spots.
import { DurableObject } from "cloudflare:workers";

const MAX_HUMANS = 4;
const SLOTS = 4;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...CORS } });
const makeCode = () => Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join("");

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
    // Room state survives the object sleeping between messages.
    this.meta = { phase: "lobby", hostId: null, settings: { laps: 4, ai: "medium", fill: true }, raceId: 0, roster: [], startAt: 0 };
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get("meta");
      if (saved) this.meta = saved;
    });
  }

  info() {
    return { players: this.humans().length, phase: this.meta.phase };
  }

  // Connected players (from the sockets themselves, so this survives sleeping).
  humans() {
    return this.ctx
      .getWebSockets()
      .map((ws) => ({ ws, p: ws.deserializeAttachment() }))
      .filter((x) => x.p && x.p.slot >= 0);
  }

  async save() {
    await this.ctx.storage.put("meta", this.meta);
  }

  async fetch(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id: crypto.randomUUID().slice(0, 8), name: "", slot: -1 });
    return new Response(null, { status: 101, webSocket: client });
  }

  send(ws, msg) {
    try {
      ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
    } catch {}
  }
  broadcast(msg, except) {
    const data = JSON.stringify(msg);
    for (const { ws } of this.humans()) if (ws !== except) this.send(ws, data);
  }

  lobbyMsg() {
    return {
      t: "lobby",
      phase: this.meta.phase,
      hostId: this.meta.hostId,
      settings: this.meta.settings,
      players: this.humans().map(({ p }) => ({ id: p.id, name: p.name, slot: p.slot })).sort((a, b) => a.slot - b.slot),
    };
  }

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const me = ws.deserializeAttachment();

    switch (msg.t) {
      case "ping":
        return this.send(ws, { t: "pong", c: msg.c, s: Date.now() });

      case "hello": {
        const humans = this.humans();
        if (me.slot >= 0) return;
        if (humans.length >= MAX_HUMANS) {
          this.send(ws, { t: "error", msg: "That race is full." });
          return ws.close(4000, "full");
        }
        if (this.meta.phase !== "lobby" && humans.length > 0) {
          this.send(ws, { t: "error", msg: "That race has already started. Try again when it's over." });
          return ws.close(4001, "started");
        }
        if (humans.length === 0) this.meta = { ...this.meta, phase: "lobby", hostId: null };
        const used = new Set(humans.map((h) => h.p.slot));
        let slot = 0;
        while (used.has(slot)) slot++;
        me.slot = slot;
        me.name = String(msg.name || "").trim().slice(0, 14) || `Skater ${slot + 1}`;
        ws.serializeAttachment(me);
        if (!this.meta.hostId) this.meta.hostId = me.id;
        await this.save();
        this.send(ws, { t: "welcome", id: me.id, s: Date.now() });
        return this.broadcast(this.lobbyMsg());
      }

      case "settings": {
        if (me.id !== this.meta.hostId || this.meta.phase !== "lobby") return;
        const s = this.meta.settings;
        if ([4, 9, 14].includes(msg.laps)) s.laps = msg.laps;
        if (["easy", "medium", "hard"].includes(msg.ai)) s.ai = msg.ai;
        if (typeof msg.fill === "boolean") s.fill = msg.fill;
        await this.save();
        return this.broadcast(this.lobbyMsg());
      }

      case "start": {
        if (me.id !== this.meta.hostId) return; // the host can also restart ("race again")
        const humans = this.humans().map(({ p }) => p);
        const roster = [];
        for (let slot = 0; slot < SLOTS; slot++) {
          const h = humans.find((p) => p.slot === slot);
          if (h) roster.push({ slot, kind: "human", id: h.id, name: h.name });
          else if (this.meta.settings.fill) roster.push({ slot, kind: "ai", id: `ai${slot}`, name: ["Ava", "Kim", "Liu", "Max"][slot] });
        }
        this.meta.phase = "racing";
        this.meta.raceId++;
        this.meta.roster = roster;
        this.meta.startAt = Date.now() + 4500; // everyone's countdown ends together
        await this.save();
        return this.broadcast({
          t: "start",
          raceId: this.meta.raceId,
          startAt: this.meta.startAt,
          laps: this.meta.settings.laps,
          ai: this.meta.settings.ai,
          hostId: this.meta.hostId,
          roster,
        });
      }

      // A skater's position (from its own phone), or the AI skaters (from the host).
      case "s":
      case "ai":
        if (this.meta.phase !== "racing") return;
        msg.id = me.id;
        return this.broadcast(msg, ws);

      case "lobby": {
        // Host takes everyone back to the lobby after a race.
        if (me.id !== this.meta.hostId) return;
        this.meta.phase = "lobby";
        await this.save();
        return this.broadcast(this.lobbyMsg());
      }
    }
  }

  async webSocketClose(ws) {
    await this.leave(ws);
  }
  async webSocketError(ws) {
    await this.leave(ws);
  }

  async leave(ws) {
    const me = ws.deserializeAttachment();
    if (!me || me.slot < 0) return;
    me.slot = -1;
    ws.serializeAttachment(me);
    const rest = this.humans();
    if (rest.length === 0) {
      this.meta.phase = "lobby";
      this.meta.hostId = null;
      await this.save();
      return;
    }
    if (this.meta.hostId === me.id) this.meta.hostId = rest.sort((a, b) => a.p.slot - b.p.slot)[0].p.id;
    await this.save();
    this.broadcast({ t: "left", id: me.id, hostId: this.meta.hostId });
    this.broadcast(this.lobbyMsg());
  }
}
