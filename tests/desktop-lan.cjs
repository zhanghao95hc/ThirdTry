// Run with Electron. Exercise the production main process, preload IPC and
// browser client on two isolated profiles, without reading the player's data.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow } = require('electron');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const { closeLocalServer } = require(path.join(root, 'electron/host.cjs'));
const profile = fs.mkdtempSync(path.join(app.getPath('temp'), 'duel-lan-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.disableHardwareAcceleration();

const errors = [];
let step = 'main window';
const deadline = setTimeout(() => { console.error('Timeout during ' + step); app.exit(1); }, 90000);
function watch(win) {
  win.hide();
  const contents = win.webContents;
  contents.setBackgroundThrottling(false);
  contents.on('preload-error', (_event, _path, error) => errors.push(String(error)));
  contents.on('render-process-gone', (_event, event) => errors.push(event.reason));
  contents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
}
const execute = (win, code) => win.webContents.executeJavaScript(
  '(() => {const $ = id => document.getElementById(id);' + code + '})()');
async function until(win, expression) {
  const limit = Date.now() + 12000;
  do {
    if (await execute(win, 'return !!(' + expression + ')')) return;
    await delay(30);
  } while (Date.now() < limit);
  const status = await execute(win, "return [document.body.dataset.phase, $('lanStatus').textContent, $('notice').textContent]");
  throw Error('Timeout during ' + step + ' ' + JSON.stringify(status));
}
const enter = win => execute(win, `
  const menu = key => document.querySelector('#mainMenu [data-menu-target="'+key+'"]').click();
  menu('settings');
  const motion = document.querySelector('[data-setting=motion]');
  if (motion.checked) motion.click();
  $('backToMenu').click();
  menu('pvp');
  return $('menuVersion').textContent;`);

async function run() {
  app.on('browser-window-created', (_event, win) => watch(win));
  const created = once(app, 'browser-window-created');
  require(path.join(root, 'electron/main.cjs'));
  const [,host] = await created;
  await once(host.webContents, 'did-finish-load');
  const version = await enter(host);
  assert.equal(version, require('../package.json').version);
  step = 'start embedded service through IPC';
  await execute(host, "if ($('desktopHost').hidden) throw Error('Missing preload'); $('desktopHost').click()");
  await until(host, "$('lanServerUrl').value.startsWith('ws://127.0.0.1:')");
  const url = await execute(host, "return $('lanServerUrl').value");
  assert.match(url, /^ws:\/\/127\.0\.0\.1:\d+$/);
  step = 'open web client';
  const guest = new BrowserWindow({ show:false, webPreferences:{ partition:'guest', sandbox:true, contextIsolation:true, nodeIntegration:false } });
  await guest.loadURL(url.replace('ws:', 'http:'));
  assert.equal(await enter(guest), version);
  assert.equal(await execute(guest, "return $('desktopHost').hidden && !window.duelDesktop"), true);
  const both = fn => Promise.all([host,guest].map(fn));
  const stage = name => both(win => until(win, 'document.body.dataset.phase === ' + JSON.stringify(name)));
  step = 'create and join';
  await execute(host, "$('createLanRoom').click()");
  await until(host, "$('lanRoomId').value.length === 7");
  const room = await execute(host, "return $('lanRoomId').value");
  assert.match(room, /^R[A-F0-9]{6}$/);
  await execute(guest, `$('lanRoomId').value=${JSON.stringify(room)}; $('joinLanRoom').click();`);
  await both(win => until(win, "!$('readyLan').disabled && $('roomInfo').textContent.includes('起势和破阵') && !$('roomInfo').textContent.includes('空席位')"));
  await both(win => execute(win, "$('readyLan').click()"));
  await stage('layout');

  let turns = 0, discards = 0;
  const phase = win => execute(win, 'return document.body.dataset.phase');
  while (turns < 12) {
    const state = await phase(host);
    if (state === 'gameover') break;
    if (state === 'discard') {
      step = 'discard';
      await both(win => execute(win, `
        const hand = $('playerHand').children;
        hand[0].click(); hand[1].click(); $('mainAction').click();
      `));
      await stage('layout');
      discards++;
    }
    step = 'exchange ' + (turns + 1);
    await both(win => execute(win, `
      const hand = $('playerHand');
      (hand.querySelector('.type-defense') || hand.children[0]).click();
      hand.children[0].click();
      if (!$('quickPlay').hidden) throw Error('Unexpected network shortcut');
      $('mainAction').click();
    `));
    await stage('reveal');
    await both(win => execute(win, "$('player-1').querySelector('.slot').click();$('mainAction').click();"));
    await stage('choose');
    await both(win => execute(win, `
      if ($('player-2').querySelectorAll('.back').length !== 1) throw Error('Unredacted opponent');
      document.querySelector('.forecast-open').click();
      if (!$('forecastDialog').open) throw Error('Missing forecast');
      $('forecastDialog').close();
      $('player-1').querySelector('.slot').click(); $('mainAction').click();
    `));
    await both(win => until(win, "document.body.dataset.phase !== 'choose'"));
    const phases = await both(phase);
    assert.equal(phases[0], phases[1]);
    turns++;
  }
  step = 'consistent archives and rematch';
  await stage('gameover');
  const [a,b] = await both(win => execute(win, `
    const { entries } = JSON.parse(localStorage.getItem('duel-card-battle-replays-1.9'));
    return entries[0];
  `));
  assert.equal(a.mode, 'lan');
  assert.equal(a.rulesVersion, 'poise');
  assert.equal(a.id, b.id);
  assert.equal(a.history.length, turns);
  assert.deepEqual(a.history, b.history);
  assert.ok(a.outcome);
  assert.deepEqual(a.outcome, b.outcome);
  await both(win => execute(win, "$('resultRestart').click()"));
  await stage('layout');
  assert.deepEqual(await both(win => execute(win, "return $('playerHand').children.length")), [10,10]);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ version, turns, discards, reason:a.outcome.reason, matchingArchives:true, rematch:true, errors }));
}
run().then(() => 0, error => { console.error(step, error); return 1; }).then(async status => {
  try { await closeLocalServer(); }
  catch (error) { console.error(error); status = 1; }
  clearTimeout(deadline);
  app.exit(status);
});
