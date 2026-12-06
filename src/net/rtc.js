// Room codes over the internet: WebRTC between players, introduced by our own matchmaker (the
// dedicated server run with --matchmaker; family-dungeon-godot src/net/matchmaker.gd has the
// protocol). The matchmaker only passes the few messages two computers swap to find each other;
// the game itself flows directly between them, or through the TURN relay it names when routers
// won't allow that. The Godot game speaks exactly the same (src/net/rtc.gd), so codes work across
// both.
//
// Two data channels, agreed on both ends ahead of time (negotiated), so no extra handshake:
//   "game" id 0: reliable and in order. Each message is "." + JSON, or, if it's big, several
//                "+" + piece then "." + the last piece (data channels cap message size).
//   "fast" id 42: unordered, never re-sent: positions (sendFast; see transports.js).

import { makeConnection } from './transports.js';
import { MATCHMAKER_URL } from '../shared/config.js';

const GAME_LANE = { negotiated: true, id: 0, ordered: true };
const FAST_LANE = { negotiated: true, id: 42, ordered: false, maxRetransmits: 0 };
const PIECE = 16000;
const DEFAULT_ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const JOIN_TIMEOUT = 20000;

/** Where the matchmaker is: ?mm=…, else the game's built-in one, else the server this page came from. */
export function matchmakerUrl() {
  const fromPage = new URLSearchParams(globalThis.location?.search ?? '').get('mm');
  if (fromPage) return fromPage;
  if (MATCHMAKER_URL) return MATCHMAKER_URL;
  const loc = globalThis.location;
  return `${loc?.protocol === 'https:' ? 'wss' : 'ws'}://${loc?.host}/signal`;
}

/** Talk to the matchmaker. Resolves once connected; `on(msg)` gets everything it says. */
function signaling(on) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(matchmakerUrl());
    const fail = () => reject(new Error('Couldn’t reach the matchmaker for room codes. Check the internet connection?'));
    const timer = setTimeout(() => { ws.close(); fail(); }, 10000);
    let ping;
    ws.onopen = () => {
      clearTimeout(timer);
      ping = setInterval(() => send({ t: 'ping' }), 20000);
      resolve({ send, close: () => { clearInterval(ping); ws.close(); }, ws });
    };
    ws.onerror = () => { clearTimeout(timer); fail(); };
    ws.onmessage = (e) => { try { on(JSON.parse(e.data)); } catch {} };
    ws.onclose = () => { clearInterval(ping); on({ t: 'closed' }); };
    function send(m) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); }
  });
}

/** One peer connection and its two lanes, wrapped as a game Connection once "game" is open. */
function peer(ice, sendSignal, onOpen, onFail) {
  const pc = new RTCPeerConnection({ iceServers: ice?.length ? ice : DEFAULT_ICE });
  const game = pc.createDataChannel('game', GAME_LANE);
  const fast = pc.createDataChannel('fast', FAST_LANE);
  const conn = makeConnection(
    (m) => {
      if (game.readyState !== 'open') return;
      const s = JSON.stringify(m);
      for (let i = 0; i < s.length - PIECE; i += PIECE) game.send('+' + s.slice(i, i + PIECE));
      game.send('.' + s.slice(Math.floor(Math.max(0, s.length - 1) / PIECE) * PIECE));
    },
    () => pc.close(),
  );
  conn.sendFast = (m) => {
    if (fast.readyState === 'open') { if (fast.bufferedAmount < 64 * 1024) fast.send(JSON.stringify(m)); } // (a full buffer: drop a position)
    else conn.send(m);
  };
  conn.stats = () => pc.getStats();
  let pieces = '';
  game.onmessage = (e) => {
    const s = String(e.data);
    if (s[0] === '+') { pieces += s.slice(1); return; }
    const whole = pieces + s.slice(1);
    pieces = '';
    try { conn._deliver(JSON.parse(whole)); } catch {}
  };
  fast.onmessage = (e) => { try { conn._deliver(JSON.parse(e.data)); } catch {} };
  let opened = false;
  game.onopen = () => { opened = true; onOpen(conn); };
  game.onclose = () => conn._closed();
  pc.onicecandidate = (e) => { if (e.candidate) sendSignal({ candidate: e.candidate.candidate, sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex }); };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') { if (!opened) onFail?.(); conn._closed(); }
    if (pc.connectionState === 'closed' || pc.connectionState === 'disconnected') setTimeout(() => { if (pc.connectionState !== 'connected') conn._closed(); }, 5000);
  };
  return {
    pc, conn,
    /** A message from the other end, via the matchmaker: offer, answer or candidate. */
    async signal(data) {
      if (data.sdp) {
        await pc.setRemoteDescription({ type: data.type, sdp: data.sdp });
        if (data.type === 'offer') {
          await pc.setLocalDescription(await pc.createAnswer());
          sendSignal({ type: 'answer', sdp: pc.localDescription.sdp });
        }
      } else if (data.candidate) {
        await pc.addIceCandidate({ candidate: data.candidate, sdpMid: data.sdpMid ?? '0', sdpMLineIndex: data.sdpMLineIndex ?? 0 }).catch(() => {});
      }
    },
    async offer() {
      await pc.setLocalDescription(await pc.createOffer());
      sendSignal({ type: 'offer', sdp: pc.localDescription.sdp });
    },
  };
}

/**
 * Host a game under a room code. Resolves with { code, stop() }; each player who joins is handed
 * to onConnection. If the matchmaker drops, reconnects and asks for the same code back.
 */
export async function hostRtc(onConnection, code = '') {
  const guests = new Map(); // id -> peer
  let ice = null, sig = null, stopped = false, resolveCode, rejectCode;
  const ready = new Promise((res, rej) => { resolveCode = res; rejectCode = rej; });
  const on = (msg) => {
    if (msg.t === 'hosting') { code = msg.code; ice = msg.ice; resolveCode(code); }
    else if (msg.t === 'error') rejectCode(new Error(msg.reason));
    else if (msg.t === 'guest') {
      const p = peer(ice, (data) => sig.send({ t: 'signal', to: msg.id, data }), (conn) => onConnection(conn));
      guests.set(msg.id, p);
      p.conn.onClose(() => guests.delete(msg.id));
    } else if (msg.t === 'signal') guests.get(msg.from)?.signal(msg.data);
    else if (msg.t === 'gone') { const p = guests.get(msg.id); if (p && p.pc.connectionState !== 'connected') p.conn.close(); }
    else if (msg.t === 'closed' && !stopped) setTimeout(reconnect, 3000); // (games already joined keep going)
  };
  const reconnect = async () => {
    if (stopped) return;
    try { sig = await signaling(on); sig.send({ t: 'host', code }); } catch { setTimeout(reconnect, 10000); }
  };
  sig = await signaling(on);
  sig.send({ t: 'host', code });
  await ready;
  return { code, stop: () => { stopped = true; sig?.close(); for (const p of guests.values()) p.conn.close(); } };
}

/** Join a game by its room code. Resolves with the Connection once it's open. */
export function joinRtc(code) {
  code = code.trim().toUpperCase();
  return new Promise((resolve, reject) => {
    let p = null, done = false, sig = null;
    const finish = (err, conn) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sig?.close();
      if (err) { p?.conn.close(); reject(err); } else resolve(conn);
    };
    const timer = setTimeout(() => finish(new Error('Could not reach the host. Their internet (or yours) may be blocking games: try again, or ask them to check.')), JOIN_TIMEOUT);
    signaling((msg) => {
      if (msg.t === 'error') finish(new Error(msg.reason));
      else if (msg.t === 'joined') {
        p = peer(msg.ice, (data) => sig.send({ t: 'signal', to: 'host', data }), (conn) => finish(null, conn),
          () => finish(new Error('Couldn’t connect to the host (their router or yours blocked it).')));
        p.offer();
      } else if (msg.t === 'signal') p?.signal(msg.data);
    }).then((s) => { sig = s; if (done) s.close(); else s.send({ t: 'join', code }); }, (err) => finish(err));
  });
}
