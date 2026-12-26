const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { app, BrowserWindow } = require('electron');
// BrowserWindow partitions isolate saves, but Chromium's disk cache is shared
// by default. Never open another Electron app's profile in a test process.
const profile = fs.mkdtempSync(path.join(app.getPath('temp'), 'duel-card-smoke-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
const root = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..');
const {startLocalServer,closeLocalServer} = require(path.join(root,'electron/host.cjs'));
const errors = [];
function verifyPackagedFiles() {
  if (!process.argv[2]) return;
  const source = path.resolve(__dirname, '..');
  const manifest = require('../package.json');
  const readManifest = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  assert.equal(readManifest('package.json').version, manifest.version);
  assert.equal(readManifest('node_modules/ws/package.json').version, manifest.dependencies.ws);
  const files = ['build/icon.ico'];
  for (const dir of ['dist', 'src/core', 'electron', 'server']) {
    for (const entry of fs.readdirSync(path.join(source, dir), { recursive: true })) {
      const file = path.join(dir, entry);
      if (fs.statSync(path.join(source, file)).isFile()) files.push(file);
    }
  }
  for (const file of files) {
    const expected = fs.readFileSync(path.join(source, file));
    assert.ok(expected.equals(fs.readFileSync(path.join(root, file))), 'Packaged file mismatch: ' + file);
  }
  return { version: manifest.version, ws: manifest.dependencies.ws, files: files.length };
}
app.disableHardwareAcceleration();
let step = 'Electron initialization';
const deadline = Number(process.env.DUEL_SMOKE_TIMEOUT_MS || 30000);
assert.ok(Number.isFinite(deadline) && deadline > 0);
const elapsed = () => Math.round(process.uptime() * 1000);
const timeout = setTimeout(()=>{console.error('Desktop smoke timed out during ' + step);app.exit(1);},deadline);
app.whenReady().then(async()=> {
  step = 'window creation';
  const win = new BrowserWindow({show:false,webPreferences:{partition:'duel-test',sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(root,'electron/preload.cjs')}});
  win.webContents.on('preload-error',(_event,_path,error)=>errors.push(String(error)));
  win.webContents.on('render-process-gone',(_event,details)=>errors.push(details.reason));
  win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
  try {
    step = 'package verification';
    const packaged = verifyPackagedFiles();
    step = 'renderer load';
    const startLoad = elapsed();
    await win.loadFile(path.join(root,'dist/index.html'));
    const loadMs = elapsed() - startLoad;
    assert.equal(win.webContents.getTitle(),'双人卡牌对决');
    step = 'practice and game';
    const balanceUi=await win.webContents.executeJavaScript(`(() => {
      const styles=document.querySelector('#aiStyle');
      document.querySelector('[data-menu-target="practice"]').click();
      const scenario=document.querySelector('#tacticalScenario');
      const play = label => [...document.querySelectorAll('#tacticalChoices button')].find(b=>b.textContent===label).click();
      scenario.value='opening';scenario.dispatchEvent(new Event('change'));
      play('打出普通防御');
      const hint = document.querySelector('#tacticalFeedback').textContent;
      play('打出进攻');
      const opening = document.querySelector('#tacticalFeedback').textContent;
      document.getElementById('backToMenu').click();
      document.getElementById('tryPoise').click();
      if (scenario.value !== 'poise' || document.getElementById('drill').hidden) throw Error('Missing menu shortcut');
      play('打出蓄力');
      if (!document.querySelector('#tacticalFeedback').textContent.includes('受击起势')) throw Error('Missing poise hint');
      play('打出进攻');
      if (!document.querySelector('#tacticalFeedback').textContent.includes('挑战成功')) throw Error('Poise challenge failed');
      const next = document.getElementById('tacticalNext');
      if (next.hidden) throw Error('Next challenge missing');
      next.click();
      if (scenario.value !== 'interrupt') throw Error('Unexpected challenge order');
      play('打出进攻');
      next.click();
      if (scenario.value !== 'reflect') throw Error('No reflection challenge');
      play('打出蓄力');
      next.click();
      play('打出蓄力'); play('打出进攻'); play('打出反弹');
      if (document.getElementById('tacticalFinish').hidden) throw Error('Drill completion missing');
      document.querySelector('[data-practice="review"]').click();
      const sample=document.getElementById('replaySource');
      const jump=document.getElementById('lessonJump');
      if (sample.value !== 'lesson:guard' || sample.querySelectorAll('optgroup option').length !== 3) throw Error('Missing examples');
      for (const option of sample.querySelectorAll('optgroup option')) {
        sample.value=option.value; sample.dispatchEvent(new Event('change'));
        const from=Number(document.getElementById('replayTimeline').value);
        jump.click();
        if (Number(document.getElementById('replayTimeline').value) !== from+1) throw Error('Missing lesson result');
        jump.click();
        if (Number(document.getElementById('replayTimeline').value) !== from) throw Error('Missing lesson setup');
      }
      if (localStorage.getItem('duel-card-battle-replays-1.9')) throw Error('Demo wrote into archive');
      return {hint,opening,version:document.getElementById('menuVersion').textContent,styles:styles.options.length,
        scenarios:scenario.options.length,feedback:document.querySelector('#tacticalFeedback').textContent};
    })()`);
    assert.match(balanceUi.hint,/下一次可破阵/);assert.match(balanceUi.opening,/挑战成功/);
    assert.equal(balanceUi.version,require('../package.json').version);
    assert.equal(balanceUi.styles,4);assert.equal(balanceUi.scenarios,5);assert.match(balanceUi.feedback,/挑战成功/);
    // The ephemeral session keeps test saves out of the player's profile.
    const battle=await win.webContents.executeJavaScript(`(() => {
      const $ = id => document.getElementById(id);
      const menu = key => document.querySelector('#mainMenu [data-menu-target="'+key+'"]').click();
      $('backToMenu').click(); menu('settings');
      document.querySelector('[data-setting=motion]').click();
      $('backToMenu').click(); menu('ai'); $('startGame').click();
      const clickHand = index => $('playerHand').children[index].click();
      clickHand(0); $('undoDraft').click();
      if ($('playerHand').children.length !== 10) throw Error('Undo failed');
      let actions = 0, comparisons = 0;
      while (document.body.dataset.phase !== 'gameover' && actions++ < 38) {
        const phase = document.body.dataset.phase;
        if (phase === 'layout') { clickHand(0); clickHand(0); }
        else if (phase === 'discard') { clickHand(0); clickHand(1); }
        else {
          if (phase === 'choose') {
            const distinct = new Set([...$('player-1').querySelectorAll('.slot .card-title')].map(n=>n.textContent)).size;
            if (!distinct || document.querySelectorAll('.forecast-row').length!==distinct) throw Error('Wrong number of forecast rows');
            document.querySelector('.forecast-open').click();
            const dialog=$('forecastDialog');
            if (!dialog.open || dialog.querySelectorAll('[data-against]').length!==6) throw Error('Missing forecast');
            dialog.querySelector('[data-against]:enabled').click();
            if (dialog.querySelectorAll('article').length!==distinct) throw Error('Forecast options diverged');
            dialog.close();
            comparisons++;
          }
          $('player-1').querySelector('.slot').click();
        }
        if ($('mainAction').disabled) throw Error('No valid action in '+phase);
        $('mainAction').click();
      }
      const game=JSON.parse(localStorage.getItem('duel-card-battle-autosave-1.9')).game;
      const modal = !$('resultModal').hidden && $('resultMessage').textContent===game.winnerMessage &&
        $('resultBattleLog').children.length===game.log.length &&
        $('resultTitle').textContent===({0:'你获胜',1:'AI 获胜',null:'平局'})[game.outcome.winnerIndex] &&
        $('resultStats').textContent.includes('我方生命 '+game.players[0].hp+' / 对手 '+game.players[1].hp);
      $('resultReview').click();
      const replay = !$('review').hidden && $('replayList').children.length===game.history.length;
      $('backToMenu').click(); menu('ai'); $('startGame').click();
      const byType = new Map();
      for (const card of [...$('playerHand').children]) {
        const type = card.querySelector('.card-title').textContent;
        if (byType.has(type)) { byType.get(type).click(); card.click(); break; }
        byType.set(type,card);
      }
      if ($('quickPlay').hidden) throw Error('Missing quick play for matching cards');
      $('quickPlay').click();
      const saved=JSON.parse(localStorage.getItem('duel-card-battle-autosave-1.9'));
      const quick = saved.commands.length===6 && saved.game.history.length===1 &&
        saved.game.rulesVersion==='poise' && $('openingNotice').hidden===
          saved.game.lastDuelResult.events.some(e=>e.type==='damage'||e.type==='reflect');
      return {actions, duels:game.history.length, comparisons, modal, replay, quick};
    })()`);
    assert.ok(battle.duels>0 && battle.duels<=12 && battle.modal && battle.replay);
    assert.equal(battle.comparisons, battle.duels);
    assert.ok(battle.quick);
    step = 'LAN service';
    const first=await startLocalServer(),second=await startLocalServer();
    assert.equal(first.url,second.url);
    const response=await fetch(first.url.replace('ws:','http:'));
    assert.equal(response.status,200);assert.match(await response.text(),/Content-Security-Policy/);
    assert.deepEqual(errors,[]);
    await closeLocalServer();
    console.log(JSON.stringify({electron:process.versions.electron,renderer:'loaded',loadMs,elapsedMs:elapsed(),balanceUi,battle,preloadErrors:errors,hosting:'HTTP 200, singleton, closed',packaged,root}));
    clearTimeout(timeout);win.destroy();app.exit(0);
  } catch(error) {console.error(error);await closeLocalServer().catch(()=>{});clearTimeout(timeout);win.destroy();app.exit(1);}
});
