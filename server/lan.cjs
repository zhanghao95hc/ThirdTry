const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocketServer, WebSocket } = require('ws');

async function createLanServer(options = {}) {
  const { DEFAULT_RULESET, createGame, applyAction, playerView, phaseKey, validateConfig } = await import('../src/core/game.js');
  const rooms = new Map(), clients = new Set();
  const graceMs = options.graceMs ?? 60_000, idleMs = options.idleMs ?? 600_000;
  const now = options.now || Date.now;
  const send = (socket, message) => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); };
  // 1.7 peers omit rulesVersion. Freeze the highest shared ruleset at start
  // and keep it through rematches and reconnects.
  const versions = ['persistent', 'opening', DEFAULT_RULESET];
  const capability = m => m.latestRulesVersion === DEFAULT_RULESET || m.rulesVersion === DEFAULT_RULESET
    ? 2 : m.rulesVersion === 'opening' ? 1 : 0;
  const roomRules = room => room.game?.rulesVersion ||
    versions[Math.min(...room.seats.filter(Boolean).map(s => s.capability))];
  const seatFor = client => rooms.get(client.roomId)?.seats[client.playerIndex];
  function broadcast(room, ack) {
    room.seats.forEach((seat, index) => {
      if (!seat?.client) return;
      send(seat.client.socket, { type: 'room', rulesVersion: roomRules(room), roomId: room.id, playerIndex: index, token: seat.token, status: room.status,
        seats: room.seats.map(s => s ? { connected: !!s.client, ready: s.ready, config: s.config, deadline: s.deadline, rematch: s.rematch } : null) });
      if (room.game) sendState(seat.client, room, ack);
    });
  }
  function sendState(client, room, ack) {
    send(client.socket, { type: 'state', ack, state: { ...playerView(room.game, client.playerIndex), roomId: room.id,
      playerIndex: client.playerIndex, roomStatus: room.status, connected: room.seats.map(s => !!s?.client) } });
  }
  function attach(client, room, index) {
    client.roomId = room.id; client.playerIndex = index;
    room.seats[index].client = client; room.seats[index].deadline = null;
  }
  function terminateGame(room, winnerIndex, reason) {
    if (!room.game || room.game.phase === 'gameover') return;
    room.game.phase = 'gameover'; room.game.revision++;
    room.game.outcome = { winnerIndex, reason: 'forfeit', finalHp: room.game.players.map(p => p.hp) };
    room.game.winnerMessage = `${reason}，${room.game.players[winnerIndex].name}获胜。`;
    room.game.players.forEach(p => { p.hand.push(...p.staged.filter(Boolean)); p.staged = [null, null]; p.submitted = false; p.revealChoice = null; p.playChoice = null; });
    room.game.log.unshift(room.game.winnerMessage); room.status = 'finished';
  }
  function leave(client) {
    const room = rooms.get(client.roomId); if (!room) return;
    const index = client.playerIndex;
    terminateGame(room, 1 - index, '对手退出房间'); room.seats[index] = null;
    client.roomId = null; client.playerIndex = null; room.updatedAt = now();
    if (!room.seats.some(Boolean)) rooms.delete(room.id);
    else {
      if (!room.game) { room.status = 'waiting'; room.seats[1 - index].ready = false; }
      broadcast(room);
    }
  }
  function start(room) {
    room.game = createGame(room.seats.map(s => s.config), { rulesVersion: roomRules(room), rng: () => crypto.randomInt(0x100000000) / 0x100000000 });
    room.status = 'playing'; room.updatedAt = now();
    room.seats.forEach(s => { s.rematch = false; s.actions.clear(); });
  }
  function requireRoom(client) {
    const room = rooms.get(client.roomId);
    if (!room || seatFor(client)?.client !== client) throw new Error('请先创建或加入房间。');
    return room;
  }
  function handle(client, m) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error('消息格式不可用。');
    if (m.type === 'createRoom' || m.type === 'joinRoom') {
      if (client.roomId) throw new Error('已经在房间中，请先退出。');
      const config = validateConfig(m.config || { defense: 10 });
      const seat = { capability: capability(m), token: crypto.randomBytes(24).toString('hex'), client: null, config, ready: false, rematch: false, deadline: null, actions: new Set() };
      if (m.type === 'createRoom') {
        if (rooms.size >= (options.maxRooms ?? 128)) throw new Error('房间数量已满，请稍后重试。');
        let id; do { id = `R${crypto.randomBytes(3).toString('hex').toUpperCase()}`; } while (rooms.has(id));
        const room = { id, seats: [seat, null], game: null, status: 'waiting', updatedAt: now() };
        rooms.set(id, room); attach(client, room, 0); broadcast(room);
      } else {
        const room = rooms.get(String(m.roomId || '').trim().toUpperCase());
        if (!room || room.game || room.seats.every(Boolean)) throw new Error('房间不存在、已经开始或已满。');
        const prior = roomRules(room);
        const index = room.seats[0] ? 1 : 0; room.seats[index] = seat; attach(client, room, index);
        if (roomRules(room) !== prior) room.seats[1 - index].ready = false;
        room.updatedAt = now(); room.status = 'lobby'; broadcast(room);
      }
      return;
    }
    if (m.type === 'resume') {
      if (client.roomId) throw new Error('当前连接已加入房间。');
      const room = rooms.get(m.roomId), index = room?.seats.findIndex(s => s && s.token === m.token);
      if (!room || index === undefined || index < 0) throw new Error('重连席位已过期，请重新开局。');
      const seat = room.seats[index];
      if (seat.client) { send(client.socket, { type: 'error', code: 'seatOnline', message: '此席位仍在线。' }); return; }
      if (seat.deadline && seat.deadline <= now()) throw new Error('重连席位已过期。');
      const next = capability(m);
      if (room.game && next < versions.indexOf(room.game.rulesVersion)) {
        throw new Error(room.game.rulesVersion === 'poise'
          ? '本局已启用起势，请使用 1.9.0 或更高版本重连。'
          : '本局已启用破阵，请使用 1.8.0 或更高版本重连。');
      }
      if (!room.game && seat.capability !== next) {
        seat.capability = next;
        room.seats.forEach(s => { if (s) s.ready = false; });
      }
      attach(client, room, index); room.updatedAt = now();
      room.status = room.game?.phase === 'gameover' ? 'finished' : room.game ? (room.seats.every(s => s?.client) ? 'playing' : 'paused') : room.seats.every(Boolean) ? 'lobby' : 'waiting';
      if (!room.game && room.seats.every(s => s?.client && s.ready)) start(room);
      broadcast(room); return;
    }
    const room = requireRoom(client), seat = seatFor(client); room.updatedAt = now();
    if (m.type === 'leave') { leave(client); send(client.socket, { type: 'left' }); return; }
    if (m.type === 'ready') {
      if (room.game) throw new Error('对局已经开始。');
      seat.config = validateConfig(m.config || seat.config); seat.ready = true;
      if (room.seats.every(s => s?.client && s.ready)) start(room);
      broadcast(room); return;
    }
    if (m.type === 'rematch') {
      if (room.game?.phase !== 'gameover' || !room.seats.every(s => s?.client)) throw new Error('双方在线且本局结束后才能重赛。');
      seat.rematch = true; if (room.seats.every(s => s.rematch)) start(room);
      broadcast(room); return;
    }
    if (m.type === 'action') {
      if (room.status !== 'playing' || !room.game) throw new Error('等待对手连接后继续。');
      if (typeof m.actionId !== 'string' || !m.actionId || m.actionId.length > 80) throw new Error('动作标识不可用。');
      if (seat.actions.has(m.actionId)) { sendState(client, room, { actor: client.playerIndex, actionId: m.actionId }); return; }
      if (m.phaseKey !== phaseKey(room.game)) throw new Error('阶段已经变化，请根据最新牌面重新选择。');
      room.game = applyAction(room.game, client.playerIndex, m.action); seat.actions.add(m.actionId);
      if (room.game.phase === 'gameover') room.status = 'finished';
      broadcast(room, { actor: client.playerIndex, actionId: m.actionId }); return;
    }
    throw new Error('未知操作。');
  }
  const publicRoot = path.join(__dirname, '..', 'dist');
  const server = http.createServer((req, res) => {
    let requested;
    try { requested = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400).end(); return; }
    const file = path.resolve(publicRoot, `.${requested === '/' ? '/index.html' : requested}`);
    if (!file.startsWith(publicRoot + path.sep) || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(404).end(); return; }
    fs.stat(file, (error, stat) => {
      if (error || !stat.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('请先运行 npm run build。'); return; }
      const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon' };
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Content-Length': stat.size, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
      if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    });
  });
  const wss = new WebSocketServer({ server, maxPayload: 8192, perMessageDeflate: false });
  wss.on('connection', socket => {
    if (clients.size >= (options.maxClients ?? 256)) { socket.close(1013, 'Server full'); return; }
    const client = { socket, roomId: null, playerIndex: null, rateStart: now(), rateCount: 0, alive: true }; clients.add(client);
    send(socket, { type: 'hello', message: '已连接局域网服务器。' }); socket.on('pong', () => client.alive = true);
    socket.on('message', (raw, binary) => {
      if (now() - client.rateStart > 10_000) { client.rateStart = now(); client.rateCount = 0; }
      if (++client.rateCount > 100) { socket.close(1008, 'Too many requests'); return; }
      try { if (binary) throw new Error('只接受文本消息。'); handle(client, JSON.parse(raw.toString())); }
      catch (error) { send(socket, { type: 'error', message: error.message }); }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      clients.delete(client); const room = rooms.get(client.roomId), seat = seatFor(client);
      if (!room || seat?.client !== client) return;
      seat.client = null; seat.deadline = now() + graceMs;
      if (room.game?.phase !== 'gameover') room.status = room.game ? 'paused' : 'waiting';
      broadcast(room);
    });
  });
  function sweep() {
    for (const room of rooms.values()) {
      room.seats.forEach((seat, index) => {
        if (!seat || seat.client || !seat.deadline || seat.deadline > now()) return;
        terminateGame(room, 1 - index, '对手重连超时'); room.seats[index] = null;
        if (!room.game) {
          room.status = 'waiting';
          if (room.seats[1 - index]) room.seats[1 - index].ready = false;
        }
        broadcast(room);
      });
      if (!room.seats.some(Boolean) || (now() - room.updatedAt > idleMs && (!room.game || room.game.phase === 'gameover'))) {
        room.seats.forEach(s => { if (s?.client) { send(s.client.socket, { type: 'expired', message: '房间已过期，请重新创建。' }); s.client.roomId = null; s.client.playerIndex = null; } });
        rooms.delete(room.id);
      }
    }
  }
  const housekeeping = setInterval(sweep, options.sweepMs ?? 1000); housekeeping.unref();
  const heartbeat = setInterval(() => { for (const c of clients) { if (!c.alive) c.socket.terminate(); else { c.alive = false; c.socket.ping(); } } }, 15_000); heartbeat.unref();
  async function close() {
    clearInterval(housekeeping); clearInterval(heartbeat); for (const c of clients) c.socket.terminate();
    await new Promise(resolve => wss.close(resolve)); if (server.listening) await new Promise(resolve => server.close(resolve));
  }
  return { server, rooms, sweep, close, listen: (port = 8787, host = '0.0.0.0') => new Promise((resolve, reject) => {
    server.once('error', reject); server.listen(port, host, () => { server.removeListener('error', reject); resolve(server.address()); });
  }) };
}
module.exports = { createLanServer };
