// 搞笑运动会 · 房间中继服务器
// 托管原型静态文件 + WebSocket 房间（建房 / 凭码加入 / 重连 / 消息转发）。
// 服务器不包含任何游戏规则：游戏逻辑与决策排序都在房主的浏览器里完成。
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const GRACE_MS = Number(process.env.ROOM_GRACE_MS) || 5 * 60 * 1000;
const PUBLIC_URL = String(process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const MAX_MEMBERS = 6;
const ROOT = __dirname;
const ASSET_ROOT = path.join(ROOT, 'assets');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const GZIP_EXT = new Set(['.html', '.js', '.css', '.json', '.svg']);
const gzCache = new Map(); // filePath -> { mtimeMs, buf }

function serveFile(req, res, filePath, cacheControl) {
  fs.stat(filePath, (serr, st) => {
    if (serr || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cacheControl,
    };
    const wantsGzip = GZIP_EXT.has(ext) && st.size > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    if (wantsGzip) {
      headers.Vary = 'Accept-Encoding';
      let ent = gzCache.get(filePath);
      if (!ent || ent.mtimeMs !== st.mtimeMs) {
        ent = null;
        try { ent = { mtimeMs: st.mtimeMs, buf: zlib.gzipSync(fs.readFileSync(filePath), { level: 6 }) }; gzCache.set(filePath, ent); }
        catch { ent = null; }
      }
      if (ent) {
        headers['Content-Encoding'] = 'gzip';
        headers['Content-Length'] = ent.buf.length;
        res.writeHead(200, headers);
        if (req.method === 'HEAD') { res.end(); return; }
        res.end(ent.buf);
        return;
      }
    }
    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(filePath).on('error', () => res.end()).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { res.writeHead(400); res.end('bad request'); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
  if (pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }
  if (pathname === '/netinfo') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ publicUrl: PUBLIC_URL }));
    return;
  }
  if (pathname === '/' || pathname === '/index.html') return serveFile(req, res, path.join(ROOT, 'index.html'), 'no-store');
  if (pathname === '/config.js') return serveFile(req, res, path.join(ROOT, 'config.js'), 'no-store');
  if (pathname.startsWith('/assets/')) {
    const filePath = path.resolve(ASSET_ROOT, pathname.slice('/assets/'.length));
    if (!filePath.startsWith(ASSET_ROOT + path.sep)) { res.writeHead(403); res.end(); return; }
    return serveFile(req, res, filePath, 'public, max-age=86400');
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('not found');
});

// ---- Rooms ---------------------------------------------------------------------------------
const rooms = new Map();
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function newRoomCode() {
  let code = '';
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return rooms.has(code) ? newRoomCode() : code;
}
function newToken() { return crypto.randomBytes(16).toString('hex'); }
function newMid() { return crypto.randomBytes(4).toString('hex'); }
function cleanName(v) {
  const s = Array.from(String(v == null ? '' : v).trim()).slice(0, 12).join('');
  return s || '';
}
function wsSend(ws, obj) {
  if (!ws || ws.readyState !== 1) return;
  try { ws.send(JSON.stringify(obj)); } catch { /* ignored */ }
}
function pubMembers(room) {
  return room.members.map(m => ({ seat: m.seat, mid: m.mid, name: m.name, online: !!m.online }));
}
function membersMsg(room, mem) {
  return {
    type: 'members', members: pubMembers(room), yourSeat: mem.seat,
    playing: room.playing, hostOnline: !!room.host.online,
  };
}
function notifyMembers(room) {
  for (const m of room.members) if (m.online && m.ws) wsSend(m.ws, membersMsg(room, m));
}
function broadcastGuests(room, obj) {
  for (const m of room.members) if (!m.isHost && m.online && m.ws) wsSend(m.ws, obj);
}
function bind(ws, room, mem, isHost) {
  ws.room = room; ws.member = mem; ws.roomCode = room.code; ws.seat = mem.seat; ws.isHost = !!isHost;
}
function closeRoom(room, reason) {
  if (room.graceTimer) { clearTimeout(room.graceTimer); room.graceTimer = null; }
  rooms.delete(room.code);
  broadcastGuests(room, { type: 'closed', reason });
  for (const m of room.members) {
    if (m.ws) {
      if (m.isHost) wsSend(m.ws, { type: 'closed', reason });
      m.ws.room = null; m.ws.member = null; m.ws.roomCode = null;
    }
    m.online = false;
  }
  room.members = [];
}
function detachGuest(room, mem) {
  const socket = mem.ws;
  mem.online = false; mem.ws = null;
  if (socket) { socket.room = null; socket.member = null; socket.roomCode = null; }
  if (!room.playing) {
    // 大厅里离开：移除成员并把后面的座位号收紧，保证座位与玩家下标一一对应
    room.members = room.members.filter(m => m !== mem);
    room.members.forEach((m, i) => { m.seat = i; if (m.ws) m.ws.seat = i; });
  }
  notifyMembers(room);
}
function closeHostSocket(host) {
  const old = host.ws;
  if (!old) return;
  host.ws = null;
  old.room = null; old.member = null; old.roomCode = null;
  try { old.close(); } catch { /* ignored */ }
}

function onMessage(ws, msg) {
  if (!msg || typeof msg !== 'object') return;
  switch (msg.type) {
    case 'create': {
      if (ws.room) return;
      const code = newRoomCode();
      const room = { code, hostToken: newToken(), host: null, members: [], playing: false, buffer: [], graceTimer: null, createdAt: Date.now() };
      const host = { seat: 0, mid: newMid(), token: room.hostToken, name: cleanName(msg.name) || '房主', online: true, ws, isHost: true };
      room.host = host; room.members = [host]; rooms.set(code, room);
      bind(ws, room, host, true);
      wsSend(ws, { type: 'created', code, token: host.token, mid: host.mid, seat: 0, members: pubMembers(room), playing: false });
      break;
    }
    case 'join': {
      if (ws.room) return;
      const code = String(msg.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) { wsSend(ws, { type: 'error', code: 'no-room', message: '房间不存在或已关闭' }); return; }
      let mem = msg.token ? room.members.find(m => !m.isHost && m.token === msg.token) : null;
      if (mem) {
        if (mem.ws && mem.ws !== ws) {
          const old = mem.ws; old.room = null; old.member = null; old.roomCode = null; try { old.close(); } catch { /* ignored */ }
        }
        mem.ws = ws; mem.online = true;
        if (msg.name) mem.name = cleanName(msg.name) || mem.name;
        bind(ws, room, mem, false);
        wsSend(ws, { type: 'joined', code, token: mem.token, mid: mem.mid, seat: mem.seat, members: pubMembers(room), hostOnline: !!room.host.online, playing: room.playing, resumed: true });
        notifyMembers(room);
        return;
      }
      if (room.playing) { wsSend(ws, { type: 'error', code: 'in-progress', message: '对局进行中，暂时无法加入' }); return; }
      if (room.members.length >= MAX_MEMBERS) { wsSend(ws, { type: 'error', code: 'room-full', message: '房间已满（最多 6 人）' }); return; }
      const seat = room.members.length;
      mem = { seat, mid: newMid(), token: newToken(), name: cleanName(msg.name) || `玩家${seat + 1}`, online: true, ws, isHost: false };
      room.members.push(mem);
      bind(ws, room, mem, false);
      wsSend(ws, { type: 'joined', code, token: mem.token, mid: mem.mid, seat, members: pubMembers(room), hostOnline: !!room.host.online, playing: false, resumed: false });
      notifyMembers(room);
      break;
    }
    case 'host-resume': {
      if (ws.room) return;
      const code = String(msg.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room || msg.token !== room.hostToken) { wsSend(ws, { type: 'error', code: 'no-room', message: '房间已关闭' }); return; }
      const host = room.host;
      closeHostSocket(host);
      host.ws = ws; host.online = true;
      if (room.graceTimer) { clearTimeout(room.graceTimer); room.graceTimer = null; }
      bind(ws, room, host, true);
      wsSend(ws, { type: 'host-resumed', code, token: host.token, mid: host.mid, seat: 0, members: pubMembers(room), playing: room.playing });
      const queued = room.buffer.splice(0, room.buffer.length);
      for (const item of queued) wsSend(ws, { type: 'data', from: item.from, payload: item.payload });
      broadcastGuests(room, { type: 'host-online' });
      notifyMembers(room);
      break;
    }
    case 'data': {
      const room = ws.room, mem = ws.member;
      if (!room || !mem || !msg.payload || typeof msg.payload !== 'object') return;
      if (mem.isHost) {
        if (msg.to != null) {
          const target = room.members.find(m => !m.isHost && m.seat === Number(msg.to));
          if (target && target.online && target.ws) wsSend(target.ws, { type: 'data', from: 0, payload: msg.payload });
        } else {
          broadcastGuests(room, { type: 'data', from: 0, payload: msg.payload });
        }
      } else if (room.host.online && room.host.ws) {
        wsSend(room.host.ws, { type: 'data', from: mem.seat, payload: msg.payload });
      } else {
        room.buffer.push({ from: mem.seat, payload: msg.payload });
        if (room.buffer.length > 200) room.buffer.shift();
      }
      break;
    }
    case 'state': {
      const room = ws.room, mem = ws.member;
      if (!room || !mem || !mem.isHost) return;
      room.playing = !!msg.playing;
      break;
    }
    case 'kick': {
      const room = ws.room, mem = ws.member;
      if (!room || !mem || !mem.isHost || room.playing) return;
      const target = room.members.find(m => !m.isHost && m.seat === Number(msg.seat));
      if (!target) return;
      const socket = target.ws;
      detachGuest(room, target);
      if (socket) {
        wsSend(socket, { type: 'error', code: 'kicked', message: '你已被移出房间' });
        try { socket.close(); } catch { /* ignored */ }
      }
      break;
    }
    case 'leave': {
      const room = ws.room, mem = ws.member;
      if (!room || !mem) return;
      if (mem.isHost) { closeRoom(room, 'host-left'); return; }
      detachGuest(room, mem);
      wsSend(ws, { type: 'left' });
      break;
    }
    case 'ping': wsSend(ws, { type: 'pong' }); break;
    default: break;
  }
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 512 * 1024 });
wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    try { onMessage(ws, msg); } catch (err) { console.error('message error', err); }
  });
  ws.on('close', () => {
    const room = ws.room, mem = ws.member;
    ws.room = null; ws.member = null; ws.roomCode = null;
    if (!room || !mem) return;
    if (mem.isHost) {
      if (room.host.ws !== ws) return;
      room.host.ws = null; room.host.online = false;
      broadcastGuests(room, { type: 'host-offline' });
      notifyMembers(room);
      room.graceTimer = setTimeout(() => closeRoom(room, 'host-timeout'), GRACE_MS);
    } else {
      if (mem.ws !== ws) return;
      detachGuest(room, mem);
    }
  });
  ws.on('error', () => { /* close handler cleans up */ });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { try { ws.terminate(); } catch { /* ignored */ } continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch { /* ignored */ }
  }
}, 25000);
heartbeat.unref?.();

server.listen(PORT, HOST, () => {
  console.log(`搞笑运动会 房间服务器已启动: http://localhost:${PORT}`);
  console.log(`房主断线保留房间 ${Math.round(GRACE_MS / 1000)} 秒；Ctrl+C 停止`);
});
