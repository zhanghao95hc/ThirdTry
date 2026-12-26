import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalSession } from '../src/session/local.js';
import { createReplayLibrary, replayFromView, encodeReplay, decodeReplay, REPLAY_KEY, REPLAY_LIMIT } from '../src/storage/replays.js';

function memoryStorage() {
  const data = new Map();
  return { data, writes: 0, getItem(key) { return data.get(key) ?? null; }, setItem(key, value) { this.writes++; data.set(key, value); } };
}
function advance(session) {
  const view = session.view, player = view.players[0];
  return session.dispatch(['layout', 'discard'].includes(view.phase)
    ? { type: view.phase, cardIds: player.hand.slice(0, 2).map(c => c.id) }
    : { type: view.phase === 'choose' ? 'play' : 'reveal', slot: 0 });
}
function fixture() {
  const session = new LocalSession([{ defense: 10 }, { defense: 9 }], { seed: 42 });
  while (!session.view.history.length) advance(session);
  return session;
}
test('archive starts after combat, survives reload and deduplicates same-phase updates', () => {
  const storage = memoryStorage(), library = createReplayLibrary(storage);
  const session = new LocalSession([{ defense: 10 }, { defense: 9 }], { seed: 42 });
  assert.equal(library.capture(session.view), null);
  assert.equal(storage.writes, 0);
  while (!session.view.history.length) advance(session);
  library.capture(session.view, { difficulty: 'hard' }); library.capture(session.view);
  assert.equal(storage.writes, 1);
  const loaded = createReplayLibrary(storage);
  assert.equal(loaded.entries.length, 1);
  assert.equal(loaded.entries[0].difficulty, 'hard');
  assert.deepEqual(loaded.entries[0].history, session.view.history);
});
test('full-game archive advances through all phases, records outcome and resists older saves', () => {
  const storage = memoryStorage(), library = createReplayLibrary(storage), session = fixture();
  const old = session.view;
  library.capture(old);
  while (session.view.phase !== 'gameover') library.capture(advance(session));
  const final = library.entries[0];
  assert.deepEqual(final.outcome, session.view.outcome);
  assert.equal(final.history.length, session.view.history.length);
  library.capture(old);
  assert.deepEqual(library.entries[0], final);
  const mutable = library.entries; mutable[0].history.length = 0;
  assert.ok(library.entries[0].history.length > 0);
});
test('public export whitelists fields even when handed private terminal player data', () => {
  const session = fixture(), view = session.view;
  view.token = 'secret-room-token'; view.commands = session.commands;
  view.history[0].cards[0].id = 'secret-card-id'; view.history[0].deck = ['secret-deck'];
  const replay = replayFromView(view, { mode: 'lan' }), raw = encodeReplay(replay);
  for (const secret of ['secret-', '"hand"', '"deck"', '"commands"', '"token"', '"config"', '"aiSeed"']) assert.ok(!raw.includes(secret), secret);
  assert.deepEqual(decodeReplay(raw), replay);
  assert.equal(replay.mode, 'lan');
});
test('only the latest twenty distinct games remain, updated games move to front', () => {
  const storage = memoryStorage(), library = createReplayLibrary(storage), view = fixture().view;
  for (let i = 0; i <= REPLAY_LIMIT; i++) library.capture({ ...view, gameId: `game-${i}` });
  assert.equal(library.entries.length, REPLAY_LIMIT);
  assert.equal(library.entries[0].id, `game-${REPLAY_LIMIT}`);
  assert.ok(!library.entries.some(e => e.id === 'game-0'));
  library.capture({ ...view, gameId: 'game-1', outcome: { winnerIndex: 1, reason: 'forfeit', finalHp: view.history.at(-1).hp } });
  assert.equal(library.entries[0].id, 'game-1');
  assert.equal(createReplayLibrary(storage).entries.length, REPLAY_LIMIT);
});
test('separate tabs preserve completed and unrelated records and reject a damaged external write', () => {
  const storage = memoryStorage(), a = createReplayLibrary(storage), b = createReplayLibrary(storage);
  const view = fixture().view;
  a.capture(view);
  b.capture({ ...view, gameId: 'second' });
  assert.deepEqual(a.entries.map(r => r.id), ['second', view.gameId]);
  b.capture({ ...view, outcome: { reason: 'forfeit', winnerIndex: 1, finalHp: view.history[0].hp } });
  assert.equal(a.capture(view).outcome.reason, 'forfeit');
  storage.data.set(REPLAY_KEY, '{invalid');
  a.capture({ ...view, gameId: 'third' });
  assert.ok(a.warning);
  assert.equal(storage.getItem(REPLAY_KEY), '{invalid');
  assert.equal(a.entries.length, 3);
});
test('import has a separate identity and cannot overwrite a live archive', () => {
  const library = createReplayLibrary(memoryStorage()), view = fixture().view;
  library.capture(view); const local = library.entries[0];
  const imported = library.import(encodeReplay(local));
  assert.equal(imported.mode, 'imported'); assert.equal(imported.id, `import:${local.id}`);
  assert.deepEqual(library.entries.find(e => e.id === local.id), local);
  library.import(encodeReplay(imported)); assert.equal(library.entries.length, 2);
});
test('malformed and oversized imports fail atomically without changing the archive', () => {
  const library = createReplayLibrary(memoryStorage()); library.capture(fixture().view);
  const before = library.entries, data = JSON.parse(encodeReplay(before[0]));
  const invalid = ['{broken', '{}', '你'.repeat(40_000)];
  for (const edit of [d => d.version = 2, d => d.replay.history[0].cards[0].type = 'back',
    d => d.replay.names[0] = 'x'.repeat(61), d => d.replay.history[0].hp = [11, 10],
    d => d.replay.history[0].events = [{ type: 'damage', actor: 0, target: 0, amount: 1 }],
    d => d.replay.updatedAt = 'never', d => d.replay.history.push(d.replay.history[0]),
    d => d.replay.outcome = { reason: 'unknown', winnerIndex: 0, finalHp: [1, 0] }]) {
    const clone = structuredClone(data); edit(clone); invalid.push(JSON.stringify(clone));
  }
  for (const raw of invalid) { assert.throws(() => library.import(raw)); assert.deepEqual(library.entries, before); }
});
test('corrupt archive is preserved and storage failures degrade to exportable memory', () => {
  const storage = memoryStorage(); storage.data.set(REPLAY_KEY, '{broken');
  const library = createReplayLibrary(storage); library.capture(fixture().view);
  assert.equal(storage.getItem(REPLAY_KEY), '{broken'); assert.ok(library.warning);
  assert.equal(decodeReplay(encodeReplay(library.entries[0])).history.length, 1);
  const blocked = createReplayLibrary({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } });
  blocked.capture(fixture().view); assert.equal(blocked.entries.length, 1); assert.ok(blocked.warning);
  const quota = createReplayLibrary({ getItem() { return null; }, setItem() { throw new Error('quota'); } });
  quota.capture(fixture().view); assert.equal(quota.entries.length, 1); assert.match(quota.warning, /导出备份/);
});
