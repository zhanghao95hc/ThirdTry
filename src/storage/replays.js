import { CARD_TYPES, RULESETS, evaluateCombat, rulesFor } from '../core/game.js';
import { AI_STYLES } from '../ai/policy.js';

export const PREVIOUS_REPLAY_KEY = 'duel-card-battle-replays';
export const REPLAY_KEY = PREVIOUS_REPLAY_KEY + '-1.9';
export const REPLAY_LIMIT = 20;
export const REPLAY_MAX_BYTES = 100_000;
const fail = () => { throw new Error('复盘文件内容不可用。'); };
const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const validType = card => card && typeof card.type === 'string' && Object.hasOwn(CARD_TYPES, card.type);
function text(value, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) fail();
  return value;
}
function pair(value, min, max) {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(n => integer(n, min, max))) fail();
  return [...value];
}
function normalizeHistory(history, rulesVersion) {
  if (!Array.isArray(history) || !history.length || history.length > 12) fail();
  let previous = -1;
  return history.map((item, index) => {
    if (!item || !integer(item.round, 1, 3) || !integer(item.duel, 1, 4)) fail();
    const position = (item.round - 1) * 4 + item.duel;
    if (previous !== -1 && position !== previous + 1) fail();
    previous = position;
    if (!Array.isArray(item.cards) || item.cards.length !== 2 || !item.cards.every(validType)) fail();
    if (!Array.isArray(item.events) || item.events.length > 4) fail();
    const events = item.events.map(event => {
      if (!event || !['damage', 'reflect', 'block', 'charge', 'chargeFailed'].includes(event.type) ||
        ![0, 1].includes(event.actor) || !integer(event.amount, 0, 13)) fail();
      const result = { type: event.type, actor: event.actor, amount: event.amount };
      if (event.chip !== undefined) {
        if (event.chip !== true || event.type !== 'damage' || event.amount !== 1) fail();
        result.chip = true;
      }
      if (['damage', 'reflect', 'block'].includes(event.type)) {
        if (event.target !== 1 - event.actor) fail();
        result.target = event.target;
      }
      if (event.opening !== undefined) {
        if (!rulesFor(rulesVersion).opening || event.opening !== true) fail();
        result.opening = true;
      }
      if (event.poise !== undefined) {
        if (!rulesFor(rulesVersion).poise || event.poise !== true) fail();
        result.poise = true;
      }
      return result;
    });
    // A complete 1.8+ record contains all public inputs. Recompute from the
    // previous result so a missing tag or a bogus HP/charge delta cannot
    // silently change the next opening or the replay statistics.
    const hp = pair(item.hp, -100, 10), charge = pair(item.charge, 0, 12);
    if (rulesFor(rulesVersion).opening) {
      if (position !== index + 1) fail();
      const prior = history[index - 1];
      const before = [0, 1].map(i => ({ hp: prior?.hp[i] ?? 10, charge: prior?.charge[i] ?? 0 }));
      const expected = evaluateCombat(before, item.cards, rulesVersion, prior);
      if (expected.players.some((p, i) => p.hp !== hp[i] || p.charge !== charge[i]) ||
          expected.events.length !== events.length || expected.events.some((e, i) =>
            ['type', 'actor', 'target', 'amount', 'opening', 'chip', 'poise'].some(key => e[key] !== events[i][key]))) fail();
    }
    // Explicit public-field projection: never serialize hands, decks, IDs or commands.
    let revealedCards;
    if (item.revealedCards !== undefined) {
      if (!Array.isArray(item.revealedCards) || item.revealedCards.length !== 2 || !item.revealedCards.every(validType)) fail();
      revealedCards = item.revealedCards.map(c => ({ type: c.type }));
    }
    return { round: item.round, duel: item.duel, title: text(item.title, 100), body: text(item.body, 1500),
      cards: item.cards.map(c => ({ type: c.type })), events,
      hp, charge, ...(revealedCards ? { revealedCards } : {}) };
  });
}
export function normalizeReplay(input) {
  if (!input || !['local', 'lan', 'imported'].includes(input.mode) ||
    !['easy', 'normal', 'hard', null].includes(input.difficulty)) fail();
  if (!Array.isArray(input.names) || input.names.length !== 2 || typeof input.updatedAt !== 'string' || !Number.isFinite(Date.parse(input.updatedAt))) fail();
  const rulesVersion = input.rulesVersion ?? null, aiStyle = input.aiStyle ?? null;
  if (rulesVersion !== null && (typeof rulesVersion !== 'string' || !Object.hasOwn(RULESETS, rulesVersion))) fail();
  if (aiStyle !== null && (typeof aiStyle !== 'string' || !Object.hasOwn(AI_STYLES, aiStyle))) fail();
  let configs = null;
  if (input.configs != null) {
    if (!Array.isArray(input.configs) || input.configs.length !== 2 || input.configs.some(c => !c || !integer(c.defense, 0, 17))) fail();
    configs = input.configs.map(c => ({ defense: c.defense }));
  }
  let outcome = null;
  if (input.outcome !== null) {
    const o = input.outcome;
    if (!o || ![null, 0, 1].includes(o.winnerIndex) || !['ko', 'doubleKo', 'rounds', 'forfeit'].includes(o.reason)) fail();
    if (o.reason === 'forfeit' && o.winnerIndex === null) fail();
    outcome = { winnerIndex: o.winnerIndex, reason: o.reason, finalHp: pair(o.finalHp, -100, 10) };
  }
  return { id: text(input.id, 100), mode: input.mode, difficulty: input.difficulty, rulesVersion, aiStyle, configs,
    names: input.names.map(n => text(n, 60)), updatedAt: new Date(input.updatedAt).toISOString(),
    outcome, history: normalizeHistory(input.history, rulesVersion) };
}
export function replayFromView(view, { mode = 'local', difficulty = null, aiStyle = null } = {}) {
  return normalizeReplay({ id: view.gameId, mode, difficulty, names: view.players.map(p => p.name),
    rulesVersion: view.rulesVersion ?? null, aiStyle, configs: view.players.map(p => p.config),
    updatedAt: new Date().toISOString(), outcome: view.outcome, history: view.history });
}
export function encodeReplay(replay) {
  return JSON.stringify({ kind: 'duel-card-battle-public-replay', version: 1, replay: normalizeReplay(replay) }, null, 2);
}
export function decodeReplay(raw) {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > REPLAY_MAX_BYTES) throw new Error('请选择不超过 100 KB 的复盘 JSON 文件。');
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error('复盘 JSON 格式损坏。'); }
  if (data?.kind !== 'duel-card-battle-public-replay' || data.version !== 1) throw new Error('不支持此复盘格式；游戏存档不能作为复盘导入。');
  return normalizeReplay(data.replay);
}
function readArchive(raw) {
  if (raw == null) return [];
  if (raw.length > 2_000_000) fail();
  const data = JSON.parse(raw);
  if (data?.version !== 1 || !Array.isArray(data.entries) || data.entries.length > REPLAY_LIMIT) fail();
  const next = data.entries.map(normalizeReplay);
  if (new Set(next.map(e => e.id)).size !== next.length) fail();
  return next;
}

export function createReplayLibrary(storage) {
  let entries = [], writable = true, warning = '', lastRaw;
  let previous = [], previousRaw, previousWarning = '';
  // Merge for display only. Even one unknown rule would block the entire
  // archive in an old client, so only the new key is ever written.
  function available() {
    const ids = new Set(entries.map(entry => entry.id));
    return [...entries, ...previous.filter(entry => !ids.has(entry.id))];
  }
  // Refresh on archive changes from another tab. Validate before replacing
  // the in-memory copy, so a damaged write cannot drop a playable history.
  function refresh() {
    if (!writable) return;
    try {
      const raw = storage.getItem(PREVIOUS_REPLAY_KEY);
      if (raw !== previousRaw) {
        previousRaw = raw;
        previous = readArchive(raw);
        previousWarning = '';
      }
    } catch {
      previousWarning = '旧版复盘库不可读取，原数据已保留。本版复盘可照常使用。';
    }
    try {
      const raw = storage.getItem(REPLAY_KEY);
      if (lastRaw !== raw) {
        entries = readArchive(raw);
        lastRaw = raw;
      }
    } catch {
      writable = false;
      warning = '本机复盘库不可读取，原数据已保留。本次新增记录仅在当前页面保留。';
    }
  }
  refresh();
  function put(replay) {
    entries = [replay, ...entries.filter(e => e.id !== replay.id)].slice(0, REPLAY_LIMIT);
    if (writable) {
      try {
        lastRaw = JSON.stringify({ version: 1, entries });
        storage.setItem(REPLAY_KEY, lastRaw);
      }
      catch { writable = false; warning = '本机复盘保存失败；本次新增记录仅在当前页面保留，请导出备份。'; }
    }
    return structuredClone(replay);
  }
  return {
    get entries() { refresh(); return structuredClone(available()); },
    get warning() { return warning || previousWarning; },
    capture(view, options) {
      if (!view?.history?.length) return null;
      refresh();
      const existing = available().find(e => e.id === view.gameId);
      // Same-phase updates and loading an older save must not roll back an archive.
      if (existing && (existing.history.length > view.history.length || existing.outcome ||
        (existing.history.length === view.history.length && !view.outcome))) return structuredClone(existing);
      return put(replayFromView(view, options));
    },
    import(raw) {
      const replay = decodeReplay(raw);
      refresh();
      // An imported file cannot replace a live local/LAN archive with the same game ID.
      replay.id = `import:${replay.id.replace(/^(import:)+/, '')}`;
      replay.mode = 'imported';
      return put(normalizeReplay(replay));
    }
  };
}
