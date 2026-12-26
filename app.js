import { version } from './package.json';
import { CARD_TYPES, FIXED_COUNTS, FLEX_CARD_COUNT, rulesFor, cardDescription, cardLabel, openingActive, canPoise } from './src/core/game.js';
import { CARD_ORDER, KEYS, deckStrip, renderIntel, showForecast, startingOdds, reserveHint } from './src/ui/briefing.js';
import { AI_STYLES } from './src/ai/policy.js';
import { LocalSession } from './src/session/local.js';
import { RemoteSession } from './src/session/remote.js';
import { composeView, matchingSlot } from './src/session/draft.js';
import { encodeSave, decodeSave, inspectSaves, AUTO_SAVE_KEY, SAVE_KEY, SETTINGS_KEY, PREVIOUS_SAVE_KEY, PREVIOUS_AUTO_KEY } from './src/storage/save.js';
import { setupPractice } from './src/ui/practice.js';
import { setupReview } from './src/ui/review.js';
import { createReplayLibrary } from './src/storage/replays.js';
import { playSound } from './src/ui/sound.js';
import { icon, CARD_KEYWORDS, openingKeyword, exchangeText } from './src/ui/presentation.js';
import { createBattleEffects } from './src/ui/effects.js';

const $ = id => document.getElementById(id);
const PHASES = {
  layout: { title: '布置阶段', hint: '选 2 张手牌。点击已布置的牌可收回。', action: '确认布置' },
  reveal: { title: '翻开一张', hint: '选 1 张牌公开。另一张仍可打出。', action: '确认翻牌' },
  choose: { title: '选择出牌', hint: '从布置牌中打出 1 张。两张都会消耗。', action: '同时打出' },
  discard: { title: '回合间弃牌', hint: '已补入 10 张牌。选 2 张弃掉，余下 10 张带入下一回合。', action: '确认弃牌' },
  gameover: { title: '游戏结束', hint: '本局已结束，可以查看复盘。', action: '再来一局' }
};
const HUMAN = 0;
const AI = 1;
const { attack: ORDINARY_ATTACK_COUNT, absoluteAttack: ABSOLUTE_ATTACK_COUNT,
  absolute: ABSOLUTE_DEFENSE_COUNT, reflect: REFLECT_COUNT } = FIXED_COUNTS;
let state = { players: [] };
let sortedHand = false, parked = null, practicePage = 'drill';

const defaultConfigs = [
  { defense: 10 },
  { defense: 9 }
];

const deckBuilders = document.querySelector("#deckBuilders");
const startGameButton = document.querySelector("#startGame");
const mainMenu = document.querySelector("#mainMenu");
const setupPanel = document.querySelector("#setupPanel");
const gameTable = document.querySelector("#gameTable");
const roundStatus = document.querySelector("#roundStatus");
const openMainMenu = document.querySelector("#openMainMenu");
const backToMenu = document.querySelector("#backToMenu");
const detailKicker = document.querySelector("#detailKicker");
const detailTitle = document.querySelector("#detailTitle");
const detailIntro = document.querySelector("#detailIntro");
const detailPanels = document.querySelectorAll("[data-detail-panel]");
const menuButtons = document.querySelectorAll("[data-menu-target]");
const saveGameButton = document.querySelector("#saveGame");
const loadGameButton = document.querySelector("#loadGame");
const saveStatus = document.querySelector("#saveStatus");
const loadStatus = document.querySelector("#loadStatus");
const lanServerUrl = document.querySelector("#lanServerUrl");
const lanRoomId = document.querySelector("#lanRoomId");
const createLanRoom = document.querySelector("#createLanRoom");
const joinLanRoom = document.querySelector("#joinLanRoom");
const lanStatus = document.querySelector("#lanStatus");
const phaseTitle = document.querySelector("#phaseTitle");
const phaseHint = document.querySelector("#phaseHint");
const mainAction = document.querySelector("#mainAction");
const restart = document.querySelector("#restart");
const battleLog = document.querySelector("#battleLog");
const playerTemplate = document.querySelector("#playerTemplate");
const resultModal = document.querySelector("#resultModal");
const resultTitle = document.querySelector("#resultTitle");
const resultMessage = document.querySelector("#resultMessage");
const resultRestart = document.querySelector("#resultRestart");
const resultBattleLog = document.querySelector("#resultBattleLog");
const duelResult = document.querySelector("#duelResult");
const duelResultTitle = document.querySelector("#duelResultTitle");
const duelResultBody = document.querySelector("#duelResultBody");
const cardPreview = document.querySelector("#cardPreview");

const online = {
  active: false,
  roomId: "", status: "",
  playerIndex: HUMAN
};
let localSession = null;
let remoteSession = null;
let authoritativeView = null;
let draft = null;
let lastModalGame = '';
let tutorialMode = false;
let review = null;
const replayLibrary = createReplayLibrary({ getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) });
let pendingEffect = null;
let inspectMode = false;
const settings = { preview: true, logs: true, highlight: true, motion: true, fast: false, forecast: true, sound: false, difficulty: 'normal', aiStyle: 'balanced' };
try {
  const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY));
  for (const key of ['preview', 'logs', 'highlight', 'motion', 'fast', 'forecast', 'sound']) if (typeof stored?.[key] === 'boolean') settings[key] = stored[key];
  if (['easy','normal','hard'].includes(stored?.difficulty)) settings.difficulty = stored.difficulty;
  if (typeof stored?.aiStyle === 'string' && Object.hasOwn(AI_STYLES, stored.aiStyle)) settings.aiStyle = stored.aiStyle;
} catch { /* Defaults work without browser storage. */ }
const effectOptions = {
  face: card => ({ className: CARD_TYPES[card.type].className, markup: cardFaceMarkup(card) }),
  motion: () => settings.motion, speed: () => settings.fast ? 2 : 1, sound: () => settings.sound
};
const battleEffects = createBattleEffects({
  ...effectOptions, root: $('combatFx'), summary: $('combatSummary'),
  boardFor: index => $(index === localPlayerIndex() ? 'player-1' : 'player-2'),
  onChange: () => render()
});
function showNotice(text) { document.querySelector('#notice').textContent = text; }
function persistSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...settings, configs: [getConfig(HUMAN), getConfig(AI)] })); } catch { showNotice('设置已生效，但本机存储不可用。'); } }
function replayOptions() { return { mode: online.active ? 'lan' : 'local', difficulty: online.active ? null : localSession?.difficulty || settings.difficulty, aiStyle: online.active ? null : localSession?.style || settings.aiStyle }; }
function renderReview() { review?.render(); }
function resetBoard() {
  battleEffects.clear(false);
  pendingEffect = null;
  $('combatSummary').textContent = '';
  authoritativeView = null;
  state = { players: [] };
  draft = null;
  lastModalGame = '';
  hideCardPreview();
  tutorialMode = false;
  setInspect(false);
  sortedHand = false;
  $('playerHand').replaceChildren();
  $('continueGame').hidden = true;
  $('tutorialHelp').open = false;
  document.querySelector('.log-panel').open = false;
  document.querySelectorAll('.deck-info').forEach(el => el.open = false);
  showNotice('');
}
function disposeSession() {
  localSession?.dispose(); remoteSession?.dispose();
  localSession = null; remoteSession = null;
  online.active = false; online.roomId = ''; online.playerIndex = HUMAN;
  resetBoard();
  resetLobby();
}
function parkLocal() {
  if (localSession && !tutorialMode && state.phase !== 'gameover') {
    parked = { session: localSession, draft, sortedHand };
    localSession = null;
  }
}
function restoreParked() {
  if (!parked) return;
  ({ session: localSession, draft, sortedHand } = parked);
  parked = null;
  updateView(localSession.view);
}
function updateView(nextView) {
  if (authoritativeView?.gameId === nextView.gameId && nextView.history.length > authoritativeView.history.length) pendingEffect = nextView.lastDuelResult;
  authoritativeView = nextView;
  if (!tutorialMode && (nextView.lastDuelResult || nextView.outcome) &&
    (nextView.gameId !== state.gameId || nextView.history.length !== state.history.length || !state.outcome && nextView.outcome)) {
    replayLibrary.capture(nextView, replayOptions());
  }
  composeDraft();
}
function composeDraft() {
  const composed = composeView(authoritativeView, draft, localPlayerIndex());
  draft = composed.draft;
  state = composed.display;
  const player = state.players[localPlayerIndex()];
  if (sortedHand) player.hand = [...player.hand].sort((a,b) => CARD_ORDER.indexOf(a.type) - CARD_ORDER.indexOf(b.type));
  state.discardSelection = new Set(draft.discardIds);
}
function autoSave() {
  if (!localSession || tutorialMode) return true;
  try { localStorage.setItem(AUTO_SAVE_KEY, encodeSave(localSession)); return true; }
  catch { showNotice('自动存档不可用，请保持当前页面打开。'); return false; }
}

function confirmAction(title, message, action, accept) {
  const dialog = $('confirmDialog');
  if (dialog.open) return;
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = message;
  $('confirmOk').textContent = action;
  dialog.returnValue = 'cancel';
  dialog.addEventListener('close', () => { if (dialog.returnValue === 'ok') accept(); }, { once: true });
  dialog.showModal();
}

const detailCopy = {
  storage: { kicker: '进度', title: '存档管理', intro: '继续本机对局，或单独保存当前进度。局域网进度由房间服务保管。' },
  rules: {
    kicker: "规则说明",
    title: "游戏说明",
    intro: "完整查看一局游戏的流程、每张牌的功能，以及蓄力、击穿、绝对防御和反弹的特殊结算。"
  },
  deck: {
    kicker: "构筑",
    title: "牌组配置",
    intro: "调整双方普通防御和蓄力的比例。固定牌不会改变：普通进攻 9、绝对进攻 1、绝对防御 1、反弹 2。"
  },
  settings: {
    kicker: "偏好",
    title: "游戏设置",
    intro: "界面偏好立即生效。关闭动画后，交锋将直接显示结算。"
  },
  pvp: {
    kicker: "模式",
    title: "双人对战",
    intro: "创建或加入局域网房间，双方各自准备后开始对战。"
  },
  ai: {
    kicker: "模式",
    title: "对战 AI",
    intro: "双方暗置两张，翻开一张，再各自决定打出哪张。两张布置牌都会消耗。"
  },
  practice: { kicker: '练习', title: '练习与复盘', intro: '用固定局面练习拆招，或回看本机保存的公开交锋。' }
};

function getConfig(index) {
  const builder = deckBuilders.querySelector(`[data-builder="${index}"]`);
  return {
    defense: Number(builder.querySelector('[data-field="defense"]').value)
  };
}

function renderDeckBuilders() {
  deckBuilders.innerHTML = "";
  const labels = ["我的牌组", "AI 牌组"];
  defaultConfigs.forEach((config, index) => {
    const builder = document.createElement("article");
    builder.className = "deck-builder";
    builder.dataset.builder = index;
    builder.innerHTML = `
      <h3>${labels[index]}</h3>
      <label class="preset-row">构筑预设 <select data-preset><option value="">自定义</option><option value="10">均衡：普防 10 / 蓄力 7</option><option value="5">蓄力：普防 5 / 蓄力 12</option><option value="14">稳守：普防 14 / 蓄力 3</option></select></label>
      <label class="builder-row">
        <span>普通防御</span>
        <input data-field="defense" type="range" min="0" max="${FLEX_CARD_COUNT}" value="${config.defense}" />
        <strong data-value="defense">${config.defense}</strong>
      </label>
      <div class="builder-balance"><i></i></div>
      <div class="builder-total"><span data-total></span><span data-charge></span></div>
      <div class="deck-strip"></div>
      <div class="builder-odds"><span>起手至少 2 张的概率</span>
        <span>防御或反弹 <b data-guard-odds></b></span><span>蓄力 <b data-charge-odds></b></span></div>
    `;
    deckBuilders.appendChild(builder);
  });

  updateBuilders();
}

function handleBuilderInput(event) {
  if (!event.target.matches("input")) return;
  updateBuilders();
  persistSettings();
}

function updateBuilders() {
  deckBuilders.querySelectorAll(".deck-builder").forEach((builder) => {
    const defense = Number(builder.querySelector('[data-field="defense"]').value);
    const charge = FLEX_CARD_COUNT - defense;
    const total = ORDINARY_ATTACK_COUNT + ABSOLUTE_ATTACK_COUNT + defense + charge + ABSOLUTE_DEFENSE_COUNT + REFLECT_COUNT;

    builder.querySelector('[data-value="defense"]').textContent = defense;
    builder.querySelector('[data-preset]').value = [5,10,14].includes(defense) ? String(defense) : '';
    builder.querySelector("[data-charge]").textContent = `蓄力 ${charge}`;
    builder.querySelector("[data-total]").textContent = `总数 ${total}/30`;
    builder.querySelector(".builder-balance i").style.width = `${100 * defense / FLEX_CARD_COUNT}%`;
    builder.querySelector(".deck-strip").innerHTML = deckStrip({defense});
    const odds = startingOdds({ defense });
    builder.querySelector('[data-guard-odds]').textContent = odds.guard;
    builder.querySelector('[data-charge-odds]').textContent = odds.charge;
  });
  $('matchDecks').innerHTML = [HUMAN, AI].map(i =>
    `<h3>${i === HUMAN ? '我的牌组' : 'AI 牌组'}</h3><div class="deck-strip">${deckStrip(getConfig(i))}</div>`).join('');
  $('lanDeck').textContent = `我的牌组 · 普防 ${getConfig(HUMAN).defense} / 蓄力 ${FLEX_CARD_COUNT - getConfig(HUMAN).defense}`;
}

function showMainMenu() {
  $('forecastDialog').close();
  review?.stop();
  battleEffects.clear(false);
  window.scrollTo(0, 0);
  mainMenu.hidden = false;
  setupPanel.hidden = gameTable.hidden = resultModal.hidden = true;
  document.body.dataset.phase = 'menu';
  hideCardPreview();
  const { resume, slots } = updateStorageStatus();
  const live = authoritativeView;
  $('menuContinue').hidden = !live && !resume && !online.active;
  $('menuContinue').firstChild.textContent = live?.phase === 'gameover' ? '查看结算 ' :
    online.active && !live ? '返回房间 ' : '继续游戏 ';
  const source = live || resume;
  const fallback = slots[0].status === 'invalid';
  const slotNames = { [AUTO_SAVE_KEY]: '自动存档', [SAVE_KEY]: '手动存档',
    [PREVIOUS_AUTO_KEY]: '旧版自动存档', [PREVIOUS_SAVE_KEY]: '旧版手动存档' };
  $('resumeSummary').textContent = online.active ? online.status :
    source ? `${tutorialMode ? '引导局' : live ? '当前对局' : slotNames[resume.key]} · 第 ${source.round} 回合 · 第 ${source.duel} 次交锋 · ${PHASES[source.phase].title}` :
      fallback ? '自动存档不可用，请查看存档管理。' : '';
  $('resumeSummary').hidden = !$('resumeSummary').textContent;
}

function showPractice(page) {
  review?.stop();
  practicePage = page;
  document.querySelectorAll('[data-practice]').forEach(button => {
    const active = button.dataset.practice === page;
    button.setAttribute('aria-pressed', String(active));
    $(button.getAttribute('aria-controls')).hidden = !active;
  });
  if (page === 'review') renderReview();
}
function showDetail(target) {
  battleEffects.clear(false);
  hideCardPreview();
  window.scrollTo(0, 0);
  const copy = detailCopy[target];
  mainMenu.hidden = gameTable.hidden = resultModal.hidden = true;
  setupPanel.hidden = false;
  document.body.dataset.phase = 'detail';
  setupPanel.dataset.page = target;
  detailKicker.textContent = copy.kicker;
  detailTitle.textContent = copy.title;
  detailIntro.textContent = copy.intro;
  detailPanels.forEach(panel => { panel.hidden = panel.dataset.detailPanel !== target; });
  roundStatus.textContent = copy.title;
  $('continueGame').hidden = !authoritativeView;
  setupPanel.scrollTop = 0;
  if (target === 'storage') updateStorageStatus();
  if (target === 'practice') showPractice(practicePage);
  if (target === 'pvp') { refreshLobby(); warmCards(); }
  backToMenu.focus({ preventScroll: true });
}

function describeSlot(slot) {
  if (slot.status === 'empty') return '暂无进度';
  if (slot.status === 'invalid') return '无法读取 · ' + slot.error;
  const time = Number.isFinite(Date.parse(slot.savedAt)) ? new Date(slot.savedAt).toLocaleString('zh-CN') : '旧版存档';
  const difficulty = { easy: '简单', normal: '普通', hard: '困难' }[slot.difficulty];
  return `${time}\n第 ${slot.round} 回合 · 第 ${slot.duel} 次交锋 · ${PHASES[slot.phase].title}\n${difficulty} · 我方生命 ${slot.hp[0]} / 对手 ${slot.hp[1]}\n${rulesFor(slot.rulesVersion).label}`;
}
function updateStorageStatus() {
  const info = inspectSaves(safeRead);
  const [automatic, manual] = info.slots;
  $('autoStatus').textContent = describeSlot(automatic);
  loadStatus.textContent = describeSlot(manual);
  saveGameButton.disabled = !localSession || tutorialMode || state.phase === 'gameover';
  saveStatus.textContent = online.active ? '联机进度由房间保管。离开房间后可以读取单机进度。' :
    tutorialMode ? '引导对局不会写入正式存档。' : saveGameButton.disabled ? '单机对战开始后可以另存一份进度。' :
      `保存至手动存档 · 第 ${state.round} 回合 / 第 ${state.duel} 次交锋，保留至上一次确认。`;
  const canLoad = slot => !online.active && ['active','finished'].includes(slot.status);
  loadGameButton.disabled = !canLoad(manual);
  $('loadAuto').disabled = !canLoad(automatic);
  const [oldAuto, oldManual] = info.previous;
  $('previousSaves').hidden = info.previous.every(s => s.status === 'empty');
  $('previousAutoStatus').textContent = describeSlot(oldAuto);
  $('previousManualStatus').textContent = describeSlot(oldManual);
  $('loadPreviousAuto').disabled = !canLoad(oldAuto);
  $('loadPreviousManual').disabled = !canLoad(oldManual);
  return info;
}
function safeRead(key) { try { return localStorage.getItem(key); } catch { return null; } }

function localPlayerIndex() {
  return online.active ? online.playerIndex : HUMAN;
}

function setLanStatus(message) {
  online.status = message;
  lanStatus.textContent = message;
  $('battleStatus').textContent = message;
  if (online.active && !mainMenu.hidden) $('resumeSummary').textContent = message;
}
function refreshLobby() {
  const inRoom = online.active;
  const seat = remoteSession?.room?.seats?.[online.playerIndex];
  const busy = !!remoteSession?.connecting;
  createLanRoom.disabled = joinLanRoom.disabled = inRoom || busy;
  lanServerUrl.disabled = lanRoomId.disabled = $('desktopHost').disabled = inRoom || busy;
  $('resumeLan').disabled = busy || !!remoteSession?.attached;
  $('readyLan').disabled = !remoteSession?.attached || !seat || seat.ready || !!remoteSession.view;
  $('leaveLan').disabled = !inRoom;
}
function resetLobby() {
  $('roomInfo').textContent = '创建或加入后显示双方牌组。';
  setLanStatus('尚未连接局域网服务器。');
  refreshLobby();
}
function handleRoom(message) {
  if (!online.active) {
    parkLocal();
    localSession?.dispose(); localSession = null;
    resetBoard();
  }
  online.active = true;
  online.roomId = message.roomId;
  online.playerIndex = message.playerIndex;
  lanRoomId.value = message.roomId;
  const label = message.playerIndex === 0 ? '玩家一' : '玩家二';
  const status = { waiting: '等待玩家加入。', lobby: '双方确认牌组并准备后开始。', playing: '对局进行中。', paused: '对手断线，最多等待 60 秒。', finished: '本局结束。' }[message.status];
  setLanStatus(`${message.roomId} · ${label} · ${status}`);
  $('roomInfo').textContent = message.seats.map((seat, i) => seat ? `玩家${i + 1} · 普防 ${seat.config.defense} / 蓄力 ${17 - seat.config.defense} · ${seat.connected ? seat.ready ? '已准备' : '未准备' : '断线'}` : `玩家${i + 1} · 空席位`).join('\n');
  if (message.seats.every(Boolean)) {
    $('roomInfo').textContent += message.rulesVersion === 'poise' ? '\n已启用起势和破阵'
      : message.rulesVersion === 'opening' ? '\n兼容 1.8 · 已启用破阵，本局无起势' : '\n兼容旧版 · 本局不启用破阵和起势';
  }
  refreshLobby();
  resultRestart.disabled = message.seats.some(seat => !seat?.connected) || message.seats[message.playerIndex].rematch;
  resultRestart.textContent = message.seats[message.playerIndex].rematch ? '等待对手同意重赛' : '邀请重赛';
  if (!mainMenu.hidden) showMainMenu();
}
function applyOnlineState(nextState) {
  const freshGame = authoritativeView?.gameId !== nextState.gameId;
  if (freshGame) resetBoard();
  if (authoritativeView?.phase !== nextState.phase) setInspect(false);
  updateView(nextState);
  if (freshGame) enterBattle();
  else if (!gameTable.hidden) render();
  else if (!mainMenu.hidden) showMainMenu();
}
function connectionFor(url) {
  if (remoteSession?.url === new URL(url).href) return remoteSession;
  if (online.active) throw new Error('请先退出当前房间。');
  const connection = new RemoteSession(url, {
    onStatus: text => { if (remoteSession === connection) setLanStatus(text); },
    onRoom: room => { if (remoteSession === connection) handleRoom(room); },
    onView: view => { if (remoteSession === connection) applyOnlineState(view); },
    onConnection: () => {
      if (remoteSession !== connection) return;
      refreshLobby();
      if (online.active && !gameTable.hidden) render();
    },
    onError: text => {
      if (remoteSession !== connection) return;
      if (online.active && !connection.room) {
        disposeSession(); restoreParked(); showDetail('pvp');
      }
      setLanStatus(text);
    }
  });
  remoteSession?.dispose();
  remoteSession = connection;
  return connection;
}
async function enterRoom(mode) {
  const roomId = lanRoomId.value.trim().toUpperCase();
  if (mode === 'join' && !roomId) { setLanStatus('请输入房间号。'); return; }
  let connection;
  try {
    connection = connectionFor(lanServerUrl.value.trim());
    const request = mode === 'resume' ? connection.resumeSaved() :
      mode === 'join' ? connection.join(roomId, getConfig(HUMAN)) : connection.create(getConfig(HUMAN));
    refreshLobby();
    const ok = await request;
    if (mode === 'resume' && !ok) throw new Error('此标签页在该地址没有可恢复的房间。');
  } catch (error) {
    if (!connection || remoteSession === connection) setLanStatus(error instanceof TypeError ? '请输入完整的 ws:// 或 wss:// 地址。' : error.message);
  } finally { refreshLobby(); }
}
function enterBattle() {
  review?.stop();
  warmCards();
  setInspect(false);
  mainMenu.hidden = setupPanel.hidden = resultModal.hidden = true;
  gameTable.hidden = false;
  if (settings.motion && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    // Decode once on battle entry, not while the player is browsing menus.
    combatArt ||= new Image();
    if (!combatArt.src) combatArt.src = new URL('./assets/ui/combat-materials-v1.webp', import.meta.url).href;
  }
  render();
  window.scrollTo(0, 0);
}
let combatArt, cardArt;
function warmCards() {
  if (cardArt) return;
  cardArt = new Image();
  cardArt.src = new URL('./assets/cards/card-art-sheet-v2.webp', import.meta.url).href;
  cardArt.decode().catch(() => { cardArt = null; });
}

function requestStart(tutorial = false) {
  if (online.active) {
    showDetail('pvp');
    setLanStatus('切换到单机前，请先退出当前房间。对战中退出将判负。');
    return;
  }
  const auto = !tutorial && inspectSaves(safeRead).slots[0];
  if (!tutorial && (parked || (localSession && !tutorialMode && state.phase !== 'gameover') || ['active', 'invalid'].includes(auto.status))) {
    confirmAction('开始新对局？', '将替换当前单机进度和自动存档。手动存档会保留。', '开始新对局', () => startGame());
  } else startGame(tutorial);
}
function startGame(tutorial = false) {
  if (tutorial) parkLocal();
  else { parked?.session.dispose(); parked = null; }
  disposeSession();
  tutorialMode = tutorial;
  $('tutorialHelp').open = tutorial;
  localSession = new LocalSession(tutorialMode ? [{defense:10},{defense:9}] : [getConfig(HUMAN), getConfig(AI)], { difficulty: tutorialMode ? 'easy' : settings.difficulty, style: tutorialMode ? 'balanced' : settings.aiStyle, ...(tutorialMode ? {seed:12345} : {}) });
  if (tutorialMode) {
    ['attack','defense','charge','reflect'].forEach((type, index) => {
      const p = localSession.game.players[HUMAN], handIndex = p.hand.findIndex((c,i)=>i>=index&&c.type===type);
      if (handIndex >= 0) [p.hand[index],p.hand[handIndex]]=[p.hand[handIndex],p.hand[index]];
      else { const deckIndex=p.deck.findIndex(c=>c.type===type); if(deckIndex>=0)[p.hand[index],p.deck[deckIndex]]=[p.deck[deckIndex],p.hand[index]]; }
    });
    localSession.initialGame = structuredClone(localSession.game);
  }
  updateView(localSession.view);
  enterBattle();
  autoSave();
}

function exitSession(toLobby = false) {
  function leave() {
    if (!autoSave() && state.phase !== 'gameover') { showMainMenu(); return; }
    disposeSession();
    restoreParked();
    if (toLobby) { showDetail('pvp'); setLanStatus('已退出房间。'); }
    else showMainMenu();
  }
  if (online.active && authoritativeView && state.phase !== 'gameover') {
    confirmAction('退出房间并认输？', '本局会立即结束，对手获胜。返回主菜单可以保留席位。', '退出并认输', leave);
  } else leave();
}
function saveGame() {
  if (!localSession || tutorialMode || state.phase === 'gameover') return;
  function write() {
    try { localStorage.setItem(SAVE_KEY, encodeSave(localSession)); }
    catch { saveStatus.textContent = '保存失败，本机存储不可用。'; return; }
    updateStorageStatus();
    saveStatus.textContent = '已保存至手动存档，进度保留至上一次确认。';
  }
  if (safeRead(SAVE_KEY)) confirmAction('覆盖手动存档？', '之前的手动存档会被替换。', '覆盖保存', write);
  else write();
}
function loadGame(key) {
  if (online.active) return;
  try {
    const snapshot = decodeSave(safeRead(key));
    const restored = new LocalSession(null, { saved: snapshot });
    const view = restored.view;
    disposeSession();
    parked?.session.dispose(); parked = null;
    localSession = restored;
    updateView(view);
    enterBattle();
  } catch (error) {
    updateStorageStatus();
    showNotice(`读取失败，原对局已保留。${error.message}`);
  }
}

function resumeGame() {
  if (authoritativeView) { lastModalGame = ''; enterBattle(); }
  else if (online.active) showDetail('pvp');
  else {
    const { resume } = inspectSaves(safeRead);
    if (resume) loadGame(resume.key);
    else showDetail('storage');
  }
}

function cardBackLogo() {
  return '<span class="back-label">背面朝上</span>';
}

function cardFaceMarkup(card) {
  const type = CARD_TYPES[card.type];
  return `
    <span class="card-corner">${icon(card.type)}</span>
    <span class="card-title">${type.name}</span>
    <span class="card-keyword">${CARD_KEYWORDS[card.type]}</span>
  `;
}

function setInspect(value) {
  inspectMode = value;
  $('inspectHand').setAttribute('aria-pressed', String(value));
  $('inspectHand').textContent = value ? '返回选牌' : '查看详情';
  hideCardPreview();
}
function canSelect() {
  return !battleEffects.playing && state.phase !== 'gameover' &&
    !state.players[localPlayerIndex()]?.submitted && (!online.active || remoteSession?.playable);
}
function handleCardClick(playerIndex, cardIndex) {
  if (playerIndex !== localPlayerIndex() || battleEffects.playing) return;
  const card = state.players[playerIndex].hand[cardIndex];
  if (!card) return;
  if (inspectMode) { showCardPreview(card, { currentTarget: $('playerHand').children[cardIndex] }); return; }
  if (!canSelect()) return;
  if (state.phase === 'layout') {
    const emptySlot = draft.stagedIds.indexOf(null);
    if (emptySlot === -1) return;
    draft.stagedIds[emptySlot] = card.id;
  } else if (state.phase === 'discard') {
    if (draft.discardIds.includes(card.id)) draft.discardIds = draft.discardIds.filter(id => id !== card.id);
    else if (draft.discardIds.length < 2) draft.discardIds.push(card.id);
    else return;
  } else return;
  hideCardPreview();
  playSound('select', settings.sound);
  render();
}
function handleSlotClick(playerIndex, slotIndex) {
  if (playerIndex !== localPlayerIndex() || battleEffects.playing) return;
  const card = state.players[playerIndex].staged[slotIndex];
  if (!card) return;
  if (inspectMode) return;
  if (!canSelect()) return;
  if (state.phase === 'layout') draft.stagedIds[slotIndex] = null;
  if (state.phase === 'reveal') draft.revealChoice = slotIndex;
  if (state.phase === 'choose') draft.playChoice = slotIndex;
  playSound('select', settings.sound);
  hideCardPreview();
  render();
}
function undoChoice() {
  if (inspectMode || !canSelect()) return;
  if (state.phase === 'layout') {
    const i = draft.stagedIds.findLastIndex(Boolean);
    if (i >= 0) draft.stagedIds[i] = null;
  }
  if (state.phase === 'discard') draft.discardIds.pop();
  if (state.phase === 'reveal') draft.revealChoice = null;
  if (state.phase === 'choose') draft.playChoice = null;
  hideCardPreview();
  render();
}

function canQuickPlay() {
  if (online.active || tutorialMode || state.phase !== 'layout' || !canAct()) return false;
  const [first, second] = state.players[HUMAN].staged;
  return !!first && first.type === second?.type;
}

function handleMainAction(quick = false) {
  if (quick ? !canQuickPlay() : !canAct()) return;
  try {
    if (state.phase === 'gameover') { if (online.active) remoteSession.rematch(); else requestStart(tutorialMode); }
    else if (online.active) remoteSession.dispatch(selectedAction());
    else {
      updateView(quick ? localSession.quickPlay(draft.stagedIds) : localSession.dispatch(selectedAction()));
      autoSave();
    }
  } catch (error) { showNotice(error.message); }
  hideCardPreview();
  render();
}
function selectedAction() {
  if (state.phase === 'layout') return { type: 'layout', cardIds: [...draft.stagedIds] };
  if (state.phase === 'discard') return { type: 'discard', cardIds: [...draft.discardIds] };
  const slot = state.phase === 'choose' ? draft.playChoice : draft.revealChoice;
  return { type: state.phase === 'choose' ? 'play' : 'reveal', slot: slot ?? matchingSlot(state, localPlayerIndex()) };
}

function canAct() {
  if (battleEffects.playing || inspectMode) return false;
  const player = state.players[localPlayerIndex()];
  if (!player || player.submitted || (online.active && state.phase !== 'gameover' && !remoteSession?.playable)) return false;
  if (state.phase === 'gameover') return !online.active || (remoteSession?.connected && remoteSession.room?.status === 'finished' && remoteSession.room.seats.every(s => s?.connected) && !remoteSession.room.seats[localPlayerIndex()].rematch);
  if (state.phase === "layout") return player.staged.every(Boolean);
  if (state.phase === "reveal") return player.revealChoice !== null || matchingSlot(state, localPlayerIndex()) !== null;
  if (state.phase === "choose") return player.playChoice !== null || matchingSlot(state, localPlayerIndex()) !== null;
  if (state.phase === "discard") return draft.discardIds.length === 2;
  return true;
}

function bindPreview(button, card) {
  const show = event => { if (!inspectMode) queuePreview(card, event); };
  const hide = () => { if (!inspectMode) hideCardPreview(); };
  button.addEventListener('mouseenter', show);
  button.addEventListener('mousemove', event => { if (!inspectMode) moveCardPreview(event); });
  button.addEventListener('mouseleave', hide);
  button.addEventListener('focus', show);
  button.addEventListener('blur', hide);
}

function renderCard(card, selected, playerIndex) {
  const type = CARD_TYPES[card.type];
  const button = document.createElement("button");
  button.className = `card compact-card ${type.className}${selected ? " selected" : ""}`;
  button.innerHTML = cardFaceMarkup(card);
  button.dataset.cardId = card.id;
  button.setAttribute('aria-label', `${type.name}：${cardDescription(card, state.rulesVersion)}`);
  button.addEventListener("click", () => {
    const currentIndex = state.players[playerIndex].hand.findIndex(value => value.id === card.id);
    if (currentIndex >= 0) handleCardClick(playerIndex, currentIndex);
  });
  bindPreview(button, card);
  return button;
}

function displayCombatHint(element, card, owner) {
  if (!['attack', 'defense', 'charge'].includes(card.type)) return;
  const active = gameTable.classList.contains('has-opening');
  const attacker = card.type === 'attack' ? owner : 1 - owner;
  const text = card.type === 'charge' && canPoise(state.rulesVersion, state.players) ? '遇普攻也 +1'
    : active ? openingKeyword(card.type, state.players[attacker].charge) : CARD_KEYWORDS[card.type];
  const label = element.querySelector('.card-keyword');
  if (label.textContent !== text) label.textContent = text;
}

function renderSlot(slot, slotIndex, player, playerIndex) {
  const element = document.createElement("button");
  element.className = "slot empty";
  element.dataset.slot = slotIndex;

  if (!slot) {
    element.innerHTML = `<span class="empty-slot-number">0${slotIndex + 1}</span><span>等待布置</span>`;
  } else if (slot.type !== 'back' && (slot.revealed || playerIndex === localPlayerIndex())) {
    const type = CARD_TYPES[slot.type];
    element.className = `slot ${type.className}`;
    element.innerHTML = cardFaceMarkup(slot) + `<small class="visibility-label">${icon(slot.revealed ? 'eye' : 'private')}${slot.revealed ? '已公开' : '仅自己可见'}</small>`;
  } else {
    element.className = "slot back";
    element.innerHTML = cardBackLogo();
  }

  if (playerIndex === localPlayerIndex() && player.revealChoice === slotIndex && state.phase === "reveal") {
    element.classList.add("selected");
  }
  if (playerIndex === localPlayerIndex() && player.playChoice === slotIndex && state.phase === "choose") {
    element.classList.add("play-choice");
  }
  if (playerIndex === localPlayerIndex() && state.phase === "layout" && slot && !player.submitted) {
    element.classList.add("returnable");
    element.querySelector('.visibility-label').textContent = '点击收回';
  }
  if (player.submitted && playerIndex === localPlayerIndex() && slot) {
    element.classList.add('locked');
    element.insertAdjacentHTML('beforeend', `<span class="locked-label">${icon('lock')}已锁定</span>`);
  }

  if (slot && playerIndex === localPlayerIndex() && !player.submitted && ['reveal','choose'].includes(state.phase)) {
    const chosen = element.classList.contains('selected') || element.classList.contains('play-choice');
    const label = state.phase === 'reveal' ? '即将公开' : '即将打出';
    if (chosen) element.querySelector('.visibility-label').textContent = label;
    element.dataset.key = slotIndex + 1;
  }
  const mine = playerIndex === localPlayerIndex();
  const visible = slot && slot.type !== 'back' && (mine || slot.revealed);
  element.disabled = battleEffects.playing || !visible || (!inspectMode && (!mine || !canSelect()));
  if (visible) {
    displayCombatHint(element, slot, playerIndex);
    bindPreview(element, slot);
    element.addEventListener('click', event => {
      if (inspectMode) showCardPreview(slot, event);
      else if (mine) handleSlotClick(playerIndex, slotIndex);
    });
  }
  element.setAttribute('aria-pressed', String(element.classList.contains('selected') || element.classList.contains('play-choice')));
  element.setAttribute('aria-label', !slot ? `出牌区 ${slotIndex + 1}：等待布置` : slot.type === 'back' ? `对手出牌区 ${slotIndex + 1}：背面朝上` : `出牌区 ${slotIndex + 1}：${cardLabel(slot)}${slot.revealed ? '，已公开' : '，对手不可见'}`);
  return element;
}

// Keep slot identity and keyboard focus across unrelated hand and lobby updates.
const displayedSlots = new WeakMap();
function updateSlot(zone, card, slotIndex, player, actor) {
  const old = zone.children[slotIndex];
  const last = displayedSlots.get(old);
  const mode = [actor, state.phase, player.submitted, player.revealChoice, player.playChoice,
    inspectMode, canSelect(), battleEffects.playing, gameTable.classList.contains('has-opening')].join('/');
  if (last && last.card === card && last.mode === mode) return;
  const button = renderSlot(card, slotIndex, player, actor);
  displayedSlots.set(button, { card, mode });
  const focused = document.activeElement === old;
  if (old) old.replaceWith(button);
  else zone.appendChild(button);
  if (focused && !button.disabled) button.focus({ preventScroll: true });
}

function renderPlayer(player, playerIndex) {
  const boardId = playerIndex === localPlayerIndex() ? '#player-1' : '#player-2';
  const board = document.querySelector(boardId);
  if (!board.childElementCount) {
    board.appendChild(playerTemplate.content.cloneNode(true));
    board.querySelector('.player-name').innerHTML = '<span class="name-text"></span>';
    board.querySelector('.player-avatar').innerHTML = icon(playerIndex === localPlayerIndex() ? 'defense' : 'attack');
  }
  board.querySelector('.name-text').textContent = player.name;
  board.querySelector('.hp-value').textContent = `生命 ${Math.max(0, player.hp)}`;
  board.querySelector('.hp-track i').style.width = `${Math.min(100, Math.max(0, player.hp) * 10)}%`;
  board.querySelector(".player-meta").textContent = `牌组：普攻 ${ORDINARY_ATTACK_COUNT} / 绝攻 ${ABSOLUTE_ATTACK_COUNT} / 普防 ${player.config.defense} / 绝防 ${ABSOLUTE_DEFENSE_COUNT} / 反弹 ${REFLECT_COUNT} / 蓄力 ${
    FLEX_CARD_COUNT - player.config.defense
  }`;
  const deckCount = player.deckCount;
  const discardCount = player.discardCount;
  const handCount = player.handCount;
  board.querySelector(".deck-count").textContent = `牌库 ${deckCount}`;
  board.querySelector(".discard-count").textContent = `弃牌 ${discardCount}`;
  board.querySelector(".hand-count").textContent = `手牌 ${handCount}`;
  board.querySelector('.charge-count').innerHTML = `<span>蓄力 <b>${player.charge}</b></span><span class="charge-pips" aria-hidden="true">${Array.from({length:3},(_,i)=>`<i class="${i < player.charge ? 'filled' : ''}"></i>`).join('')}</span>`;
  board.querySelector('.charge-count').title = player.charge >= 3 ? '已达到击穿阈值；实际层数见数字' : '3 层蓄力达到击穿阈值';
  board.querySelector('.charge-count').title += rulesFor(state.rulesVersion).decay ? '；本局跨回合减少 1 层' : '；本局跨回合保留蓄力';

  board.classList.toggle('danger', player.hp <= 3);
  board.classList.toggle('charged', player.charge >= 3);
  const playZone = board.querySelector(".play-zone");
  player.staged.forEach((slot, i) => updateSlot(playZone, slot, i, player, playerIndex));

  if (playerIndex !== localPlayerIndex()) return;
  const hand = $('playerHand');
  $('handCount').textContent = `${handCount} 张 · 牌库 ${deckCount} · 弃牌 ${discardCount}`;
  const existing = new Map([...hand.children].map(button => [button.dataset.cardId, button]));
  const ids = new Set(player.hand.map(c => c.id));
  for (const [id, button] of existing) if (!ids.has(id)) button.remove();
  player.hand.forEach((card, i) => {
    const selected = state.phase === 'discard' && state.discardSelection.has(card.id);
    const button = existing.get(card.id) || renderCard(card, selected, playerIndex);
    displayCombatHint(button, card, playerIndex);
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
    const full = (state.phase === 'layout' && draft.stagedIds.every(Boolean)) ||
      (state.phase === 'discard' && draft.discardIds.length === 2 && !selected);
    button.disabled = battleEffects.playing || (!inspectMode && (!canSelect() || full || !['layout','discard'].includes(state.phase)));
    if (button.disabled || inspectMode) delete button.dataset.key;
    else button.dataset.key = KEYS[i];
    if (hand.children[i] !== button) hand.insertBefore(button, hand.children[i] || null);
  });
}

let renderedLog;
function renderLog() {
  if (state.log === renderedLog) return;
  renderedLog = state.log;
  battleLog.replaceChildren();
  state.log.slice(0, 18).forEach((entry) => {
    const item = document.createElement("li");
    item.textContent = entry;
    battleLog.appendChild(item);
  });
}

let previewTimer;
function queuePreview(card, event) {
  const { currentTarget, type } = event;
  // Mouse clicks also fire focus. Only keyboard focus should open immediately.
  if (type === 'focus' && !currentTarget.matches(':focus-visible')) return;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    if (currentTarget.isConnected && !currentTarget.disabled && !inspectMode &&
      currentTarget.matches(type === 'focus' ? ':focus-visible' : ':hover')) {
      showCardPreview(card, { currentTarget });
    }
  }, type === 'focus' ? 0 : 260);
}
function showCardPreview(card, event) {
  if (gameTable.hidden || !resultModal.hidden || battleEffects.playing || (!inspectMode && (!settings.preview || !matchMedia('(hover: hover)').matches))) return;
  const type = CARD_TYPES[card.type];
  cardPreview.className = `card-preview${inspectMode ? ' inspection-preview' : ''}`;
  cardPreview.innerHTML = `<div class="preview-heading"><strong>卡牌详情</strong><button class="preview-close" aria-label="关闭卡牌详情" ${inspectMode ? '' : 'hidden'}>关闭</button></div><div class="preview-art card ${type.className}">${cardFaceMarkup(card)}</div><p class="preview-description">${cardDescription(card, state.rulesVersion)}</p>`;
  const owner = event.currentTarget.closest('#player-2') ? 1 - localPlayerIndex() : localPlayerIndex();
  displayCombatHint(cardPreview, card, owner);
  cardPreview.querySelector('.preview-close').addEventListener('click', hideCardPreview);
  cardPreview.hidden = false;
  const rect = event.currentTarget.getBoundingClientRect();
  moveCardPreview({ clientX: Number.isFinite(event.clientX) ? event.clientX : rect.right, clientY: Number.isFinite(event.clientY) ? event.clientY : rect.top });
}

function moveCardPreview(event) {
  if (cardPreview.hidden) return;
  const offset = 18;
  const previewWidth = cardPreview.offsetWidth;
  const previewHeight = cardPreview.offsetHeight;
  let left = event.clientX + offset;
  let top = event.clientY + offset;
  if (left + previewWidth > window.innerWidth - 8) {
    left = event.clientX - previewWidth - offset;
  }
  if (top + previewHeight > window.innerHeight - 8) {
    top = window.innerHeight - previewHeight - 8;
  }
  cardPreview.style.left = `${Math.max(8, left)}px`;
  cardPreview.style.top = `${Math.max(8, top)}px`;
}

function hideCardPreview() {
  clearTimeout(previewTimer);
  cardPreview.hidden = true;
}

function render() {
  if (authoritativeView) composeDraft();
  if (state.phase !== 'choose' || gameTable.hidden || !settings.forecast) $('forecastDialog').close();
  if (!state.players.length || gameTable.hidden) return;
  if (pendingEffect) {
    setInspect(false);
    const result = pendingEffect;
    pendingEffect = null;
    battleEffects.show(result, state.players, localPlayerIndex());
    if (battleEffects.playing) return;
  }
  const phase = PHASES[state.phase];
  document.body.dataset.phase = state.phase;
  $('continueGame').hidden = true;
  const position = battleEffects.playing ? state.history.at(-1) : state;
  roundStatus.textContent = state.phase === 'gameover' && !battleEffects.playing ? '游戏结束' :
    `${tutorialMode ? '引导 · ' : ''}回合 ${position.round}/3 · 交锋 ${position.duel}/4`;
  const localPlayer = state.players[localPlayerIndex()];
  const opening = !battleEffects.playing && state.phase !== 'gameover' && openingActive(state.rulesVersion, state.lastDuelResult);
  gameTable.classList.toggle('has-opening', opening);
  $('openingNotice').hidden = !opening;
  const openingLabel = state.phase === 'discard' ? '下轮破阵' : '破阵';
  if ($('openingLabel').textContent !== openingLabel) $('openingLabel').textContent = openingLabel;
  const quick = canQuickPlay();
  $('quickPlay').hidden = !quick;
  const shortcut = !inspectMode && !battleEffects.playing && matchingSlot(state, localPlayerIndex()) !== null;
  const total = ['layout', 'discard'].includes(state.phase) ? 2 : 1;
  const count = state.phase === 'layout' ? localPlayer.staged.filter(Boolean).length :
    state.phase === 'discard' ? draft.discardIds.length :
    Number((state.phase === 'reveal' ? localPlayer.revealChoice : localPlayer.playChoice) !== null);
  const selected = `${count}/${total}`;
  const reserve = settings.forecast && !inspectMode && !battleEffects.playing &&
    reserveHint(state, localPlayerIndex(), draft.discardIds, quick);
  phaseHint.hidden = !!reserve;
  $('reserveNotice').hidden = !reserve;
  $('reserveNotice').textContent = reserve || '';
  phaseTitle.textContent = inspectMode ? '查看详情' : phase.title;
  phaseHint.textContent = inspectMode ? '点击卡牌查看效果，返回选牌后可操作。' :
    localPlayer.submitted ? '选择已锁定，等待对手确认。' :
    quick ? '两张同类。快出将翻开并打出左牌，两张都会消耗。' :
    shortcut ? (state.phase === 'reveal' ? '两张同类。可直接翻开左牌，也可自选。' : '两张同类。打出明牌可少公开一张，仍可自选。') :
    state.phase === 'layout' && count === 2 ? '两张均已布置。确认后将进入翻牌阶段。' : phase.hint;
  $('selectionStatus').textContent = state.phase === 'gameover' || inspectMode ? '' :
    localPlayer.submitted ? '已确认' : shortcut ? '同类牌' : `已选择 ${selected}`;
  $('tutorialHelp').hidden = !tutorialMode || state.round !== 1 || state.duel > 3;
  document.querySelector('#tutorialHint').textContent = ({ layout: state.duel === 1 ? '先试试进攻和普通防御。最后出哪张，等看到对手翻牌再决定。' : '布置同类牌可以隐藏意图，布置不同牌则有更多应对方式。', reveal:'翻开只是提供线索，不代表最后一定打出它。', choose:'结合对手公开牌选择，确认后两张布置牌都会消耗。' }[state.phase] || '本次结算后，两张布置牌都会消耗。');
  mainAction.textContent = remoteSession?.pending ? '提交中…' : localPlayer?.submitted ? "等待对手" : phase.action;
  if (shortcut && !remoteSession?.pending) mainAction.textContent = state.phase === 'reveal' ? '翻开左牌' : '打出明牌';
  if (state.phase === 'gameover' && tutorialMode) mainAction.textContent = '重新引导';
  if (online.active && state.phase === 'gameover') mainAction.textContent = resultRestart.textContent;
  if (battleEffects.playing) {
    phaseTitle.textContent = '交锋结算'; phaseHint.textContent = '双方同时出牌，结算本次交锋。';
    document.querySelector('#selectionStatus').textContent = '';
    mainAction.textContent = '正在结算…';
  }
  mainAction.disabled = !canAct();
  if (inspectMode) mainAction.textContent = '查看模式';
  mainAction.hidden = battleEffects.playing;
  $('skipCombat').hidden = !battleEffects.playing;
  $('undoDraft').hidden = battleEffects.playing || state.phase === 'gameover' || inspectMode;
  $('undoDraft').disabled = !count || !canSelect();
  $('inspectHand').disabled = $('sortHand').disabled = battleEffects.playing;
  $('sortHand').setAttribute('aria-pressed', String(sortedHand));
  $('sortHand').textContent = sortedHand ? '恢复顺序' : '按牌型排列';
  restart.textContent = online.active && state.phase !== 'gameover' ? '退出并认输' :
    tutorialMode ? '结束引导' : state.phase === 'gameover' ? '结束对局' : '保存并退出';
  renderIntel($('battleIntel'), state, localPlayerIndex(), settings.forecast);
  mainAction.dataset.progress = battleEffects.playing || inspectMode || shortcut || quick || localPlayer.submitted ||
    remoteSession?.pending || state.phase === 'gameover' ? '' : selected;

  state.players.forEach(renderPlayer);
  renderLog();
  battleLog.hidden = !settings.logs;
  document.querySelector('#battleStatus').hidden = !online.active;
  const steps = ['layout','reveal','choose','result'];
  const activeStep = battleEffects.playing || ['discard','gameover'].includes(state.phase) ? 3 : steps.indexOf(state.phase);
  document.querySelector('#phaseProgress').innerHTML = steps.map((step,i) => `<li class="${i === activeStep ? 'active' : i < activeStep ? 'complete' : ''}" ${i === activeStep ? 'aria-current="step"' : ''}><span class="step-index">${i + 1}</span>${['布置','翻牌','出牌','结算'][i]}</li>`).join('');
  document.body.classList.toggle('reduce-motion', !settings.motion);
  renderDuelResult();

  document.querySelector(".phase-card").classList.toggle("game-over", state.phase === "gameover");
  renderResultModal();
}

function renderDuelResult() {
  const result = state.lastDuelResult;
  duelResult.hidden = !result;
  $('combatSummary').classList.toggle('muted-result', !settings.highlight);
  if (!result) { $('combatSummary').textContent = ''; return; }
  duelResultTitle.textContent = result.title;
  duelResultBody.textContent = result.body;
  const me = localPlayerIndex();
  const cueText = exchangeText(result, me);
  $('combatSummary').textContent = `我方${cardLabel(result.cards[me])} / 对手${cardLabel(result.cards[1-me])}　${cueText}`;
}

function renderResultModal() {
  const isGameOver = state.phase === "gameover";
  if (!isGameOver || gameTable.hidden || battleEffects.playing) { resultModal.hidden = true; return; }
  if (lastModalGame === state.gameId) return;
  hideCardPreview();
  lastModalGame = state.gameId;
  resultModal.hidden = false;
  $('resultReview').disabled = !state.history.length;
  $('resultStats').textContent = `${state.history.length} 次交锋 · 我方生命 ${state.players[localPlayerIndex()].hp} / 对手 ${state.players[1 - localPlayerIndex()].hp}`;
  document.querySelector('.result-log').hidden = !settings.logs;

  const message = state.winnerMessage || "游戏结束。";
  const winner = state.outcome.winnerIndex;
  resultTitle.textContent = winner === null ? '平局' : winner === localPlayerIndex() ? '你获胜' : online.active ? '对手获胜' : 'AI 获胜';
  if (!online.active) { resultRestart.textContent = tutorialMode ? '重新引导' : '再来一局'; resultRestart.disabled = false; }
  resultMessage.textContent = message;
  document.querySelector('#resultClose').focus();
  resultBattleLog.innerHTML = "";
  [...state.log].reverse().forEach((entry) => {
    const item = document.createElement("li");
    item.textContent = entry;
    resultBattleLog.appendChild(item);
  });
}

renderDeckBuilders();
showMainMenu();
deckBuilders.addEventListener("input", handleBuilderInput);
startGameButton.addEventListener('click', () => requestStart());
openMainMenu.addEventListener('click', showMainMenu);
backToMenu.addEventListener('click', showMainMenu);
menuButtons.forEach(button => button.addEventListener('click', () => showDetail(button.dataset.menuTarget)));
document.querySelectorAll('[data-practice]').forEach(button =>
  button.addEventListener('click', () => showPractice(button.dataset.practice)));
saveGameButton.addEventListener('click', saveGame);
loadGameButton.addEventListener('click', () => loadGame(SAVE_KEY));
$('loadAuto').addEventListener('click', () => loadGame(AUTO_SAVE_KEY));
function loadPrevious(key) {
  if (inspectSaves(safeRead).slots[0].status === 'active') {
    confirmAction('继续旧版进度？', '下次操作将替换本版自动存档。旧版存档和手动存档均会保留。', '继续旧版', () => loadGame(key));
  } else loadGame(key);
}
$('loadPreviousAuto').addEventListener('click', () => loadPrevious(PREVIOUS_AUTO_KEY));
$('loadPreviousManual').addEventListener('click', () => loadPrevious(PREVIOUS_SAVE_KEY));
createLanRoom.addEventListener('click', () => enterRoom('create'));
joinLanRoom.addEventListener('click', () => enterRoom('join'));
$('resumeLan').addEventListener('click', () => enterRoom('resume'));
$('readyLan').addEventListener('click', () => {
  try { remoteSession?.ready(getConfig(HUMAN)); } catch (error) { setLanStatus(error.message); }
});
$('leaveLan').addEventListener('click', () => exitSession(true));
mainAction.addEventListener('click', () => handleMainAction());
$('quickPlay').addEventListener('click', () => handleMainAction(true));
restart.addEventListener('click', () => exitSession());
resultRestart.addEventListener('click', () => handleMainAction());
$('continueGame').addEventListener('click', resumeGame);
$('menuContinue').addEventListener('click', resumeGame);
$('inspectHand').addEventListener('click', () => { setInspect(!inspectMode); render(); });
$('sortHand').addEventListener('click', () => { sortedHand = !sortedHand; hideCardPreview(); render(); $('playerHand').scrollLeft = 0; });
$('undoDraft').addEventListener('click', undoChoice);
$('skipCombat').addEventListener('click', () => battleEffects.clear());
$('startTutorial').addEventListener('click', () => requestStart(true));
function inspectAlternatives() {
  if (gameTable.hidden || state.phase !== 'choose' || battleEffects.playing || !settings.forecast) return;
  hideCardPreview();
  showForecast($('forecastDialog'), state, localPlayerIndex());
}
$('battleIntel').addEventListener('click', event => {
  if (event.target.closest('.forecast-open')) inspectAlternatives();
});
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey ||
    $('confirmDialog').open || $('forecastDialog').open || !resultModal.hidden || event.target.matches('input, select, textarea, [contenteditable]')) return;
  if (event.code === 'KeyF' && !event.repeat) { inspectAlternatives(); return; }
  if (event.key === 'Escape') {
    if (!cardPreview.hidden) hideCardPreview();
    else if (inspectMode && !gameTable.hidden) { setInspect(false); render(); }
    else if (battleEffects.playing) battleEffects.clear();
    else if (!setupPanel.hidden) showMainMenu();
    return;
  }
  if (gameTable.hidden || state.phase === 'gameover' || battleEffects.playing || inspectMode) return;
  const key = KEYS.indexOf(event.key);
  if (event.key === ' ' && event.target.matches('summary,button:not(.card,.slot,#mainAction)')) return;
  if (event.key !== ' ' && key < 0 && event.key !== 'Backspace') return;
  event.preventDefault();
  if (event.repeat || !canSelect()) return;
  if (key >= 0 && event.target.matches('button:not(.card,.slot,#mainAction)')) event.target.blur();
  if (event.key === 'Backspace') undoChoice();
  else if (event.key === ' ') handleMainAction(event.shiftKey);
  else if (['layout', 'discard'].includes(state.phase)) handleCardClick(localPlayerIndex(), key);
  else if (key < 2) handleSlotClick(localPlayerIndex(), key);
});
window.addEventListener('resize', hideCardPreview);
document.querySelectorAll('.menu-primary > button > span').forEach(span => { span.innerHTML = icon('chevron'); });
document.querySelectorAll('.setup-rule-card').forEach((article, i) => {
  const type = ['attack', 'absoluteAttack', 'defense', 'absolute', 'charge', 'reflect'][i];
  const face = document.createElement('span');
  face.className = 'card ' + CARD_TYPES[type].className;
  face.setAttribute('aria-hidden', 'true');
  article.prepend(face);
});
document.querySelector('#aiDifficulty').value=settings.difficulty;
document.querySelector('#aiDifficulty').addEventListener('change', event => { settings.difficulty=event.target.value;renderAiStyle();persistSettings(); });
const aiStyleSelect = document.querySelector('#aiStyle');
aiStyleSelect.value = settings.aiStyle;
function renderAiStyle() { aiStyleSelect.disabled = settings.difficulty === 'easy'; document.querySelector('#aiStyleHint').textContent = settings.difficulty === 'easy' ? '简单模式随机出牌；普通与困难模式会体现所选风格。' : AI_STYLES[settings.aiStyle].description; }
aiStyleSelect.addEventListener('change', () => { settings.aiStyle = aiStyleSelect.value; renderAiStyle(); persistSettings(); });
renderAiStyle();
document.querySelectorAll('[data-setting]').forEach(input => {
  input.checked=settings[input.dataset.setting];
  input.addEventListener('change',()=>{settings[input.dataset.setting]=input.checked;persistSettings();if(input.dataset.setting==='sound')playSound('select',settings.sound);hideCardPreview();if(!gameTable.hidden)render();});
});
deckBuilders.addEventListener('change', event => {
  if(event.target.matches('[data-preset]')&&event.target.value){event.target.closest('[data-builder]').querySelector('input').value=event.target.value;updateBuilders();persistSettings();}
});
try {
  const stored=JSON.parse(safeRead(SETTINGS_KEY));
  if(stored?.configs?.length===2&&stored.configs.every(c=>Number.isInteger(c.defense)&&c.defense>=0&&c.defense<=17)){
    stored.configs.forEach((c,i)=>deckBuilders.querySelector(`[data-builder="${i}"] input`).value=c.defense);updateBuilders();
  }
} catch { /* Ignore invalid preferences. */ }
document.querySelector('#resultMenu').addEventListener('click',showMainMenu);
document.querySelector('#resultReview').addEventListener('click',()=>{review.showCurrent();practicePage='review';showDetail('practice');});
document.querySelector('#resultClose').addEventListener('click',()=>{resultModal.hidden=true;openMainMenu.focus();});
resultModal.addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.stopPropagation();resultModal.hidden=true;openMainMenu.focus();}
  if(event.key==='Tab'){
    const buttons=[...resultModal.querySelectorAll('button:not(:disabled)')], first=buttons[0],last=buttons.at(-1);
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
  }
});
const practice = setupPractice();
$('menuVersion').textContent = version;
$('tryPoise').addEventListener('click', () => {
  practicePage = 'drill';
  showDetail('practice');
  practice.selectScenario('poise');
});
review=setupReview({getView:()=>authoritativeView,getOptions:replayOptions,library:replayLibrary,effects:effectOptions});
const desktopHost=document.querySelector('#desktopHost');desktopHost.hidden=!window.duelDesktop;
desktopHost.addEventListener('click',async()=>{try{const hosted=await window.duelDesktop.startServer();lanServerUrl.value=hosted.url;showNotice(`本机服务已启动。好友打开 ${hosted.addresses.join(' 或 ')}。`);}catch(error){showNotice(error.message);}});
if(location.protocol.startsWith('http')&&!['5173','5174'].includes(location.port))lanServerUrl.value=`${location.protocol==='https:'?'wss:':'ws:'}//${location.host}`;
