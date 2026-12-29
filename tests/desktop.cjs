'use strict';
// Exercise the actual packaged app with a disposable profile. Only --live contacts Cloudflare.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const cache = path.join(root, '.cache');
const live = process.argv.includes('--live');
const executablePath = process.env.RELAY_EXE || path.join(root, 'dist', 'Relay', 'Relay.exe');
const profile = fs.mkdtempSync(path.join(cache,'qa-'));
const errorLog=[];
const env = {...process.env};
delete env.ELECTRON_RUN_AS_NODE;
let app;
async function launch(){
  app = await _electron.launch({ executablePath,
    args: ['--user-data-dir='+profile,'--disable-gpu','--headless'],env,
    timeout:30000
  });
  const page = await app.firstWindow({timeout:15000});
  if(!live)await app.evaluate(({ipcMain})=>{
    ipcMain.removeHandler('relay-probe');
    ipcMain.handle('relay-probe',()=>({sent:10,received:9}));
  });
  page.on('pageerror',e=>errorLog.push(e.message));
  page.on('console',msg=>{ if(msg.type()==='error') console.log('Console:', msg.text().slice(0,180)); });
  await page.waitForSelector('#metrics button',{timeout:7000});
  await page.evaluate(()=>document.fonts.ready);
  return page;
}
async function main(){
  const p=await launch();
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1100,822));
  await p.waitForTimeout(350);
  const click=sel=>p.locator(sel).click({timeout:6000});
  const shot=async name=>{ await p.waitForTimeout(350); await p.screenshot({path:path.join(cache,name+'.png')}); };
  const text=sel=>p.locator(sel).innerText();
  console.log('Packaged UI ready', await p.evaluate(()=>[innerWidth,innerHeight,window.desktop?.platform]));
  assert.equal(await text('#reading'),'0.00');
  await shot('ready');
  await click('#mode');
  await shot('modes');
  await click('[data-mode="quick"]');
  assert.equal(await text('#cap'),'Up to 20 MB');
  await click('#settings');
  await click('#reduce');
  await shot('settings');
  await click('#close');
  if(!live){
    // Model the v1.0.1 localStorage layout before the first native history write.
    await p.evaluate(()=>{
      const legacy={mode:'quick',date:new Date().toISOString(),server:'ORD',duration:3,bytes:100000,
        download:12,upload:4,latency:10,jitter:2,samples:{download:[12],upload:[4],latency:[9,11]}};
      localStorage.setItem('relay.1.history',JSON.stringify([legacy]));
    });
    await p.reload();
    await click('#history-tab');
    assert.equal(await p.locator('#rows button').count(),1);
    assert.equal(await p.evaluate(()=>window.desktop.readHistory()[0].download),12);
    assert.equal(await p.evaluate(()=>localStorage.getItem('relay.1.history')),null);
    await click('#clear');
    await click('#confirm');
    await click('#back');
    let failure=false;
    await p.route('https://speed.cloudflare.com/**',async route=>{
      const url=new URL(route.request().url());
      if(url.pathname==='/cdn-cgi/trace'){
        await route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},body:'ip=203.0.113.10\nloc=US\ncolo=ORD\n'}).catch(()=>{});
        return;
      }
      const bytes=Number(url.searchParams.get('bytes'));
      await new Promise(resolve=>setTimeout(resolve,bytes?85:12));
      const headers={'Access-Control-Allow-Origin':'*','Content-Type':'application/octet-stream',
        'cf-meta-colo':'ORD','Access-Control-Expose-Headers':'cf-meta-colo','Timing-Allow-Origin':'*'};
      await route.fulfill({status:failure?503:200,headers,body:Buffer.alloc(bytes)}).catch(()=>{});
    });
    await click('#action');
    await p.locator('#action').filter({hasText:'Stop test'}).waitFor({timeout:2000});
    await click('#history-tab');
    assert.ok(await p.isVisible('#empty'));
    await click('#test-tab');
    await click('#action');
    await p.locator('#action').filter({hasText:'Start test'}).waitFor({timeout:2000});
    await click('#history-tab');
    assert.ok(await p.isVisible('#empty'));
    await click('#back');
    failure=true;
    await click('#action');
    await p.waitForSelector('#failure',{timeout:4000});
    assert.match(await text('#failure'),/503/);
    failure=false;
    await click('#action');
    await p.keyboard.press('Escape');
    await p.waitForFunction(()=>document.getElementById('phase').textContent==='Ready',undefined,{timeout:2500});
    assert.equal(await text('#reading'),'0.00');
  }
  await click('#action');
  await p.waitForFunction(()=>!document.querySelector('#details').hidden || !document.querySelector('#failure').hidden,undefined,{timeout:90000});
  if(await p.isVisible('#failure')) throw new Error(await text('#failure'));
  const info=await p.evaluate(()=>window.desktop.readHistory()[0]);
  assert.ok(!('ip' in info));
  console.log('Connection details',{hasIP:await p.isEnabled('#address'),hasLocation:!!info.country,probes:info.probes});
  if(!live){
    assert.equal(await text('#loss-value'),'10%');
    assert.match(await text('#location'),/United States/);
    assert.doesNotMatch(await text('#ip'),/203/);
    await click('#address');
    assert.equal(await text('#ip'),'203.0.113.10');
    await click('#address');
  }
  assert.ok(info.download>0 && info.upload>0 && info.latency>0 && info.jitter>=0 && info.bytes<=20000000);
  console.log(live?'Live':'Fixture', {download:info.download,upload:info.upload,latency:info.latency,jitter:info.jitter,
    loaded:[info.downLatency,info.upLatency],bytes:info.bytes,seconds:info.duration,hasServer:!!info.server});
  await shot('complete');
  await click('#details');
  await shot('result');
  const exportPath=path.join(profile,'results.csv');
  await app.evaluate(({dialog},filePath)=>{
    dialog.showSaveDialog=async()=>({filePath,canceled:false});
  },exportPath);
  await click('#save-one');
  await p.locator('#modal').waitFor({state:'hidden',timeout:5000});
  assert.match(fs.readFileSync(exportPath,'utf8'),/quick,/);
  assert.doesNotMatch(fs.readFileSync(exportPath,'utf8'),/203\.0\.113\.10/);
  await click('#history-tab');
  assert.equal(await p.locator('#rows button').count(),1);
  await p.evaluate(()=>localStorage.removeItem('relay.1.history'));
  await app.close();
  const fresh = await launch();
  assert.equal(await fresh.locator('#cap').innerText(),'Up to 20 MB');
  if(!live){
    await fresh.route('https://speed.cloudflare.com/**',route=>route.abort());
    await fresh.click('#mode');
    await fresh.click('[data-mode="standard"]');
  }
  await fresh.click('#history-tab');
  await fresh.locator('#rows button').waitFor({timeout:5000});
  await fresh.screenshot({path:path.join(cache,'history.png')});
  await fresh.click('#rows button');
  if(!live){
    await fresh.click('#retest');
    await fresh.waitForSelector('#failure',{timeout:5000});
    assert.equal(await fresh.locator('#cap').innerText(),'Up to 20 MB');
    await fresh.click('#history-tab');
  }else await fresh.click('#close');
  await fresh.click('#clear');
  await fresh.click('#confirm');
  assert.deepEqual(await fresh.evaluate(()=>window.desktop.readHistory()),[]);
  assert.ok(await fresh.isVisible('#empty'));
  await fresh.click('#back');
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(792,635));
  await fresh.waitForTimeout(500);
  await fresh.screenshot({path:path.join(cache,'compact.png')});
  assert.ok(await fresh.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1));
  assert.deepEqual(errorLog,[]);
  console.log('Windows app smoke test passed');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{if(app) await app.close().catch(()=>{});});
