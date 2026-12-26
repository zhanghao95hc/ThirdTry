const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { app, BrowserWindow } = require('electron');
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
const timeout = setTimeout(()=>{console.error('Desktop smoke timed out.');app.exit(1);},30000);
app.whenReady().then(async()=> {
  const win = new BrowserWindow({show:false,webPreferences:{partition:'duel-test',sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(root,'electron/preload.cjs')}});
  win.webContents.on('preload-error',(_event,_path,error)=>errors.push(String(error)));
  win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
  try {
    const packaged = verifyPackagedFiles();
    await win.loadFile(path.join(root,'dist/index.html'));
    assert.equal(win.webContents.getTitle(),'双人卡牌对决');
    const balanceUi=await win.webContents.executeJavaScript(`(() => {
      const styles=document.querySelector('#aiStyle');
      document.querySelector('[data-menu-target="practice"]').click();
      const scenario=document.querySelector('#tacticalScenario');
      scenario.value='reflect';scenario.dispatchEvent(new Event('change'));
      [...document.querySelectorAll('#tacticalChoices button')].find(b=>b.textContent==='打出蓄力').click();
      return {styles:styles.options.length,scenarios:scenario.options.length,feedback:document.querySelector('#tacticalFeedback').textContent};
    })()`);
    assert.equal(balanceUi.styles,4);assert.equal(balanceUi.scenarios,3);assert.match(balanceUi.feedback,/挑战成功/);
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
          if (phase === 'choose') comparisons += document.querySelectorAll('.forecast-row').length;
          $('player-1').querySelector('.slot').click();
        }
        if ($('mainAction').disabled) throw Error('No valid action in '+phase);
        $('mainAction').click();
      }
      const game=JSON.parse(localStorage.getItem('duel-card-battle-autosave')).game;
      const modal = !$('resultModal').hidden && $('resultMessage').textContent===game.winnerMessage &&
        $('resultBattleLog').children.length===game.log.length &&
        $('resultTitle').textContent===({0:'你获胜',1:'AI 获胜',null:'平局'})[game.outcome.winnerIndex] &&
        $('resultStats').textContent.includes('我方生命 '+game.players[0].hp+' / 对手 '+game.players[1].hp);
      $('resultReview').click();
      const replay = !$('review').hidden && $('replayList').children.length===game.history.length;
      return {actions, duels:game.history.length, comparisons, modal, replay};
    })()`);
    assert.ok(battle.duels>0 && battle.duels<=12 && battle.modal && battle.replay);
    assert.equal(battle.comparisons, battle.duels*2);
    const first=await startLocalServer(),second=await startLocalServer();
    assert.equal(first.url,second.url);
    const response=await fetch(first.url.replace('ws:','http:'));
    assert.equal(response.status,200);assert.match(await response.text(),/Content-Security-Policy/);
    assert.deepEqual(errors,[]);
    await closeLocalServer();
    console.log(JSON.stringify({electron:process.versions.electron,renderer:'loaded',balanceUi,battle,preloadErrors:errors,hosting:'HTTP 200, singleton, closed',packaged,root}));
    clearTimeout(timeout);win.destroy();app.exit(0);
  } catch(error) {console.error(error);await closeLocalServer().catch(()=>{});clearTimeout(timeout);win.destroy();app.exit(1);}
});
