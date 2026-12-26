import { DEFAULT_RULESET, phaseKey, newId } from '../core/game.js';
const TOKEN_KEY = 'duel-card-battle-room';
// 1.8 hosts recognize only the literal "opening" and otherwise fall back to
// 1.7. Advertise the newer capability separately so those hosts keep 1.8.
const protocol = { rulesVersion: 'opening', latestRulesVersion: DEFAULT_RULESET };

export class RemoteSession {
  constructor(url, callbacks = {}) {
    const parsed = new URL(url);
    if (!['ws:', 'wss:'].includes(parsed.protocol)) throw new Error('服务器地址需要以 ws:// 或 wss:// 开头。');
    this.url = parsed.href; this.callbacks = callbacks; this.view = null; this.room = null;
    this.socket = null; this.disposed = false; this.pending = null; this.reconnectTimer = null; this.ackTimer = null;
    this.retries = 0; this.disconnectedAt = 0; this.resuming = false;
    this.attached = false;
  }
  get connected() { return this.socket?.readyState === WebSocket.OPEN; }
  get playable() {
    return this.connected && this.attached && !this.resuming && !this.pending &&
      this.room?.status === 'playing' && this.view?.roomStatus === 'playing' &&
      this.view.roomId === this.room.roomId && !this.view.players[this.view.playerIndex].submitted;
  }
  status(text) { this.callbacks.onStatus?.(text); }
  connect() {
    if (this.disposed) return Promise.reject(new Error('房间已经退出。'));
    if (this.connected) return Promise.resolve();
    if (this.connecting) return this.connecting;
    this.status('正在连接服务器…');
    this.connecting = new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url); this.socket = socket;
      this.attached = false;
      const timer = setTimeout(() => { reject(new Error('连接超时，请检查地址。')); socket.close(); }, 6000);
      socket.addEventListener('open', () => {
        clearTimeout(timer);
        if (this.disposed || socket !== this.socket) { socket.close(); reject(new Error('连接已取消。')); return; }
        this.status('已连接服务器。'); resolve();
      });
      socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('连接失败，请确认服务器已启动。')); });
      socket.addEventListener('message', event => {
        if (this.disposed || socket !== this.socket) return;
        try { this.receive(JSON.parse(event.data)); } catch { this.callbacks.onError?.('服务器消息不可用，请重新连接。'); }
      });
      socket.addEventListener('close', () => {
        clearTimeout(timer); reject(new Error('连接已断开。'));
        if (this.disposed || socket !== this.socket) return;
        this.attached = false;
        this.callbacks.onConnection?.(false);
        this.status(this.room ? '连接中断，正在尝试重连…' : '服务器已断开，请检查地址后重试。'); this.scheduleReconnect();
      });
    }).finally(() => { this.connecting = null; });
    return this.connecting;
  }
  send(message) {
    if (!this.connected || this.disposed) throw new Error('服务器未连接。');
    this.socket.send(JSON.stringify(message));
  }
  async create(config) { await this.connect(); this.send({ type: 'createRoom', ...protocol, config }); }
  async join(roomId, config) { await this.connect(); this.send({ type: 'joinRoom', ...protocol, roomId, config }); }
  async resumeSaved() {
    if (this.room && this.connected && this.attached) {
      this.status('当前席位已经连接。'); return true;
    }
    clearTimeout(this.reconnectTimer); this.reconnectTimer = null;
    let stored = this.room; try { stored ||= JSON.parse(sessionStorage.getItem(TOKEN_KEY)); } catch { /* Try the in-memory seat. */ }
    if (!stored || stored.url !== this.url || !stored.roomId || !stored.token) return false;
    this.room = stored; await this.connect(); this.resuming = true;
    this.send({ type: 'resume', ...protocol, roomId: stored.roomId, token: stored.token }); return true;
  }
  ready(config) { this.send({ type: 'ready', config }); }
  rematch() { this.send({ type: 'rematch' }); }
  dispatch(action) {
    if (!this.playable) throw new Error('请等待连接恢复或对手确认。');
    this.pending = { type: 'action', actionId: newId(), phaseKey: phaseKey(this.view), action };
    this.send(this.pending); this.armAck(); this.callbacks.onConnection?.(true);
  }
  armAck() {
    clearTimeout(this.ackTimer);
    this.ackTimer = setTimeout(() => {
      if (!this.pending || this.disposed) return;
      if (this.connected && this.attached && !this.resuming && this.room?.status === 'playing') {
        this.send(this.pending); this.status('正在等待服务器确认…');
      }
      this.armAck();
    }, 5000);
  }
  receive(message) {
    if (message.type === 'room') {
      this.attached = true; this.retries = 0;
      if (['waiting', 'lobby'].includes(message.status)) this.resuming = false;
      this.room = { ...message, url: this.url }; this.disconnectedAt = 0;
      try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ roomId: message.roomId, token: message.token, url: this.url })); } catch { /* In-memory reconnect still works. */ }
      this.callbacks.onRoom?.(message); return;
    }
    if (message.type === 'state') {
      const next = message.state;
      if (this.view?.gameId === next.gameId && next.revision < this.view.revision) return;
      if (this.pending && ((message.ack?.actor === next.playerIndex && message.ack?.actionId === this.pending.actionId) ||
        phaseKey(next) !== this.pending.phaseKey || next.players[next.playerIndex].submitted)) {
        this.pending = null; clearTimeout(this.ackTimer);
      }
      const retry = this.resuming || this.view?.roomStatus === 'paused';
      this.resuming = false;
      this.view = next; this.callbacks.onView?.(next);
      if (retry && this.pending && this.connected && next.roomStatus === 'playing') this.send(this.pending);
      return;
    }
    if (message.type === 'error' || message.type === 'expired') {
      // A refresh can reconnect before the previous connection has closed.
      if (this.resuming && message.code === 'seatOnline') {
        this.status('原连接尚未关闭，正在重试…'); this.scheduleReconnect(); return;
      }
      this.pending = null; clearTimeout(this.ackTimer);
      if (this.resuming || message.type === 'expired') {
        this.forgetSeat(); this.resuming = false; this.room = null;
        this.attached = false;
        if (this.view) this.view = { ...this.view, roomStatus: 'expired' };
      }
      this.callbacks.onError?.(message.message); this.callbacks.onConnection?.(this.connected);
    }
  }
  scheduleReconnect() {
    if (!this.room || this.disposed || this.reconnectTimer) return;
    this.disconnectedAt ||= Date.now();
    if (Date.now() - this.disconnectedAt > 60_000) { this.status('重连超时，请退出房间后重新开始。'); return; }
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      try { await this.resumeSaved(); }
      catch { this.scheduleReconnect(); }
    }, Math.min(5000, 1000 * 2 ** this.retries++));
  }
  forgetSeat() {
    try {
      const stored = JSON.parse(sessionStorage.getItem(TOKEN_KEY));
      if (stored?.url === this.url && stored.token === this.room?.token) sessionStorage.removeItem(TOKEN_KEY);
    } catch { /* optional persistence */ }
  }
  dispose() {
    clearTimeout(this.reconnectTimer); clearTimeout(this.ackTimer);
    if (this.connected && this.attached) this.send({ type: 'leave' });
    this.disposed = true;
    this.socket?.close(); this.pending = null;
    this.forgetSeat();
  }
}
