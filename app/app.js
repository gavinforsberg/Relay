(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  if (window.desktop) document.body.classList.add(desktop.platform);
  const symbols = {
    gauge:'<path d="M3.4 18a10 10 0 1 1 17.2 0H3.4Zm8.6-5 5-5"/><circle cx="12" cy="13" r="1.3"/>',
    history:'<path d="M3 11a9 9 0 1 1 2.25 7M3 5v6h6m3-4v5l3.5 2"/>',
    settings:'<path d="m10 2-.6 2.35-2.17 1.27-2.35-.68-2.02 3.5 1.75 1.72v3.68l-1.75 1.72 2.02 3.5 2.35-.68 2.17 1.27L10 22h4l.6-2.35 2.17-1.27 2.35.68 2.02-3.5-1.75-1.72v-3.68l1.75-1.72-2.02-3.5-2.35.68-2.17-1.27L14 2z"/><circle cx="12" cy="12" r="3.4"/>',
    play:'<path d="M6 4.7a1.45 1.45 0 0 1 2.2-1.24l12 7.3a1.45 1.45 0 0 1 0 2.48l-12 7.3A1.45 1.45 0 0 1 6 19.3Z" fill="currentColor" stroke="none"/>',
    stop:'<rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor"/>',
    again:'<path d="M3 10a9 9 0 1 1 1 7M3 4v6h6"/>',
    chart:'<path d="M3 3v18h18M7 15l4-5 4 3 5-7"/>',
    download:'<path d="M12 3v17m-7-7 7 7 7-7"/>',
    upload:'<path d="M12 21V4m-7 7 7-7 7 7"/>',
    latency:'<path d="M14 2 4 14h7l-1 8 10-12h-7l1-8Z"/>',
    jitter:'<path d="M2 12h4l3-9 5.2 18L18 9l1.5 3H22"/>',
    globe:'<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M3 12h18"/>',
    info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.5"/>',
    sliders:'<path d="M3 7h9m6 0h3M3 17h3m6 0h9"/><circle cx="15" cy="7" r="3"/><circle cx="9" cy="17" r="3"/>',
    chevron:'<path d="m6 9 6 6 6-6"/>',
    right:'<path d="m9 6 6 6-6 6"/>',
    check:'<path d="m4 13 5 5L20 6"/>',
    export:'<path d="M12 3v12m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/>',
    trash:'<path d="M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15M10 10v7m4-7v7"/>',
    x:'<path d="M5 5l14 14M19 5 5 19"/>'
  };
  function icon(name){
    return '<svg class="svg" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+symbols[name]+'</svg>';
  }
  document.querySelectorAll('[data-icon]').forEach(node=>node.insertAdjacentHTML('afterbegin',icon(node.dataset.icon)));
  const definitions = {
    download:['Download','Mbps','How quickly your connection receives data. Higher speeds help with large downloads and streaming.'],
    upload:['Upload','Mbps','How quickly your connection sends data. Higher speeds help with video calls and cloud backups.'],
    latency:['Latency','ms','Median time for an idle request to reach Cloudflare and start receiving a response. Lower is better.'],
    jitter:['Jitter','ms','Average change between consecutive idle latency measurements. Less variation is better for calls and games.']
  };
  const keys = Object.keys(definitions);
  const prefix = 'relay.1.';
  let timer, controller, result;
  let persistent = true;
  function notify(text){
    clearTimeout(timer);
    $('toast').textContent=text;
    $('toast').hidden=false;
    timer=setTimeout(()=>$('toast').hidden=true,3600);
  }
  function load(key,fallback) {
    try { return JSON.parse(localStorage.getItem(prefix+key)) ?? fallback; }
    catch { return fallback; }
  }
  function save(key,value) {
    try { localStorage.setItem(prefix+key,JSON.stringify(value)); }
    catch {
      persistent=false;
      notify('Storage unavailable. Changes will last until you close Relay.');
    }
  }
  const options = load('preferences',{});
  const prefs = {mode:options.mode==='quick'?'quick':'standard',history:options.history!==false,reduce:!!options.reduce};
  function valid(row){
    const safe = n=>Number.isFinite(n) && n>=0;
    return row && keys.every(k=>safe(row[k])) && safe(row.bytes) && safe(row.duration) &&
      [row.upLatency,row.downLatency].every(n=>n==null || safe(n)) &&
      Number.isFinite(new Date(row.date).valueOf()) && ['quick','standard'].includes(row.mode) &&
      (row.server===null || (typeof row.server==='string' && /^[A-Z]{3}$/.test(row.server))) &&
      ['latency','download','upload'].every(k=>Array.isArray(row.samples?.[k]) && row.samples[k].length<=64 && row.samples[k].every(safe));
  }
  const data = load('history',[]);
  let history = Array.isArray(data) ? data.filter(valid).slice(0,100) : [];
  const nameOf = mode => mode==='quick'?'Quick':'Standard';
  const speed = n => n.toFixed(n>=1000?0:n>=100?1:2);
  const ms = n => n==null?'—':String(Math.round(n*10)/10);
  const format = (n,k) => n==null?'—':definitions[k][1]==='Mbps'?speed(n):ms(n);
  const dateOf = row=>new Date(row.date).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});
  const timeOf = row=>new Date(row.date).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  const modeButtons=document.querySelectorAll('[data-mode]');
  function applyPrefs(){
    const quick=prefs.mode==='quick';
    $('cap').textContent=quick?'Up to 20 MB':'Up to 150 MB';
    $('mode-name').textContent=nameOf(prefs.mode)+' test';
    modeButtons.forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===prefs.mode));
    document.body.classList.toggle('reduced',prefs.reduce);
    RelayMeter.reduce(prefs.reduce);
  }
  function openModes(visible){
    $('modes').hidden=!visible;
    $('mode').setAttribute('aria-expanded',visible);
    if(visible) $('modes').querySelector('[aria-pressed=true]').focus();
  }
  $('mode').onclick=()=>openModes($('modes').hidden);
  modeButtons.forEach(b=>b.onclick=()=>{
    prefs.mode=b.dataset.mode;
    save('preferences',prefs);
    applyPrefs();
    openModes(false);
    $('mode').focus();
  });
  document.addEventListener('click',e=>{ if(!e.target.closest('.profile')) openModes(false); });
  document.addEventListener('keydown',e=>{
    if($('modal').open) return;
    if(e.key==='Escape'){
      if(!$('modes').hidden) { openModes(false); $('mode').focus(); }
      else if(controller) controller.abort();
    }
    if(!$('modes').hidden && ['ArrowDown','ArrowUp'].includes(e.key)){
      e.preventDefault();
      modeButtons[document.activeElement===modeButtons[0]?1:0].focus();
    }
  });
  $('modes').addEventListener('focusout',e=>{
    if(e.relatedTarget && !e.relatedTarget.closest('.profile')) openModes(false);
  });
  function online(){
    $('online').classList.toggle('offline',!navigator.onLine);
    $('online').textContent=navigator.onLine?'Online':'Offline';
  }
  addEventListener('online',online);
  addEventListener('offline',online);

  function modal(title,markup,style=''){
    const dialog=$('modal');
    $('modal-title').textContent=title;
    $('content').innerHTML=markup;
    dialog.className=style;
    dialog.showModal();
    dialog.scrollTop=0;
  }
  const close=()=>$('modal').close();
  $('close').onclick=close;
  $('modal').onclick=e=>{
    if(e.target!==$('modal')) return;
    const r=e.target.getBoundingClientRect();
    if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) close();
  };
  $('server').onclick=()=>modal('Test server & privacy',`
    <p>Relay sends test traffic to <b>speed.cloudflare.com</b>. Cloudflare routes each test automatically to a nearby data center. ${$('colo').textContent==='Automatic'?'': 'This test used the '+$('colo').textContent+' location.'}</p>
    <h3>Data use</h3>
    <p>Quick tests transfer up to 20 MB of test data. Standard tests use up to 150 MB for more samples. Protocol overhead adds a little more. You can stop a test at any time.</p>
    <h3>What leaves this device</h3>
    <p>Cloudflare receives your IP address and test requests. Uploads contain generated bytes. Relay keeps saved results on this device and never includes your IP address in history.</p>`);
  $('settings').onclick=()=>{
    modal('Settings',`
      <label class="between row"><div><b>Test mode</b><p>Maximum test data per run</p></div>
        <select id="profile" ${controller?'disabled':''}><option value="quick">Quick · 20 MB</option><option value="standard">Standard · 150 MB</option></select>
      </label>
      <label class="between row"><div><b>Save test history</b><p>Keep the last 100 results on this device. Turning this off preserves existing results.</p></div>
        <input type="checkbox" role="switch" id="keep" ${prefs.history?'checked':''}></label>
      <label class="between row"><div><b>Reduce motion</b><p>Disable moving waves and gauge transitions.</p></div>
        <input type="checkbox" role="switch" id="reduce" ${prefs.reduce?'checked':''}></label>
      <p class="version">Relay 1.0.0 · Independent speed test using Cloudflare’s network</p>`);
    $('profile').value=prefs.mode;
    $('content').onchange=()=>{
      prefs.mode=$('profile').value;
      prefs.history=$('keep').checked;
      prefs.reduce=$('reduce').checked;
      applyPrefs(); save('preferences',prefs); renderHistory();
    };
  };

  keys.forEach(k=>{
    const [name,unit,help]=definitions[k];
    const item=document.createElement('button');
    item.id=k;
    item.className='metric '+k;
    item.title=help;
    item.innerHTML=`<span class="metric-name"><span class="symbol">${icon(k)}</span>${name}</span>
      <span class="value"><span id="value-${k}" data-null>—</span><small>${unit}</small></span>`;
    item.onclick=()=>modal(name,'<p>'+help+'</p><h3>How Relay measures it</h3><p>'+
      (unit==='Mbps'?'Relay times progressively larger transfers. The final speed is the 90th percentile of completed samples, in megabits per second.':
        'Relay times small web requests before the speed test. The first request warms up the connection and is excluded from the results.')+'</p>');
    $('metrics').append(item);
  });
  function update(state={}){
    const phase=state.phase;
    const isLatency=phase==='latency';
    const isUp=phase==='upload';
    const current=isLatency?'latency':isUp?'upload':'download';
    const n=state[current]??0;
    const reading=isLatency?ms(n):speed(n);
    const labels={connecting:'Connecting',latency:'Latency',download:'Download',upload:'Upload',complete:'Download',error:'Test failed'};
    $('phase').textContent=labels[phase]||'Ready';
    $('unit').textContent=isLatency?'ms':'Mbps';
    $('reading').textContent=reading;
    $('reading').className=reading.length>=7?'tiny':reading.length>=6?'small':'';
    RelayMeter.meter(n,!!phase);
    $('colo').textContent=state.server||'Automatic';
    keys.forEach(k=>{
      $('value-'+k).textContent=format(state[k],k);
      $('value-'+k).toggleAttribute('data-null',state[k]==null);
      $(k).classList.toggle('live',phase===k || (isLatency && k==='jitter'));
    });
    const done=Math.round((state.progress||0)*100)+'%';
    $('bar').style.setProperty('--fraction',done);
    $('percent').textContent=done;
    $('details').hidden=phase!=='complete';
  }
  function busy(value){
    $('action').innerHTML=value?icon('stop')+'Stop test':result?icon('again')+'Test again':icon('play')+'Start test';
    $('progress').hidden=!value;
    $('mode').disabled=value;
    $('history-tab').disabled=value;
    $('history-tab').title=value?'Finish or stop this test to open history':'';
    document.body.classList.toggle('running',value);
    RelayMeter.run(value);
  }
  async function start(){
    if(controller){ controller.abort(); return; }
    $('failure').hidden=true;
    $('toast').hidden=true;
    controller=new AbortController();
    const mode=prefs.mode;
    const previous=result;
    result=null;
    busy(true);
    try{
      performance.clearResourceTimings();
      const snapshot=await SpeedEngine.run({mode,signal:controller.signal,onUpdate:update});
      result={...snapshot,mode,date:new Date().toISOString()};
      if(prefs.history){
        history.unshift(result);
        history=history.slice(0,100);
        save('history',history);
      }
    }catch(error){
      if(error.name==='AbortError'){
        result=previous;
        update(previous ?? {});
        notify('Test stopped');
      }else{
        update({phase:'error'});
        $('failure').textContent=error.message||'Could not finish this test. Try again.';
        $('failure').hidden=false;
      }
    }finally{
      controller=null;
      busy(false);
    }
  }
  $('action').onclick=start;

  function plot(row,k){
    const points=row.samples[k];
    const max=Math.max(...points,Number.EPSILON);
    const coords=points.map((n,i)=>[i/Math.max(1,points.length-1)*220,54-(n/max)*50]);
    const path=coords.map(([x,y],i)=>(i?'L':'M')+x+' '+y).join(' ');
    return `<div class="plot ${k}"><div class="chart-key">${icon(k)}${definitions[k][0]}</div>
      <strong>${speed(row[k])}</strong> <small>Mbps</small>
      <svg class="spark" viewBox="0 0 220 60" role="img" aria-label="${points.length} ${k} measurements in Mbps">
        <path d="M0 5H220M0 29H220M0 54H220" stroke="#263043" stroke-dasharray="3 4"/>
        <path d="${path}L220 54H0Z" fill="currentColor" opacity=".09"/>
        <path d="${path}" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/>
        ${coords.map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="3" fill="currentColor"><title>Sample ${i+1} · ${speed(points[i])} Mbps</title></circle>`).join('')}
      </svg><small>${points.length} samples · peak ${speed(max)} Mbps</small></div>`;
  }
  function ratings(r){
    const grade=(label,good,fair)=>`<div class="rating">${label}<strong class="${good?'':fair?'fair':'poor'}">${good?'Good':fair?'Fair':'Limited'}</strong></div>`;
    const delay=Math.max(r.latency,r.downLatency??0,r.upLatency??0);
    return grade('Streaming',r.download>=25,r.download>=5)+
      grade('Gaming',delay<=60 && r.jitter<=12,delay<=120 && r.jitter<=30)+
      grade('Video calls',r.upload>=5 && r.download>=5 && delay<=120 && r.jitter<=20,
        r.upload>=1.5 && r.download>=1.5 && delay<=220 && r.jitter<=40);
  }
  function showResult(row){
    const latency=(name,n)=>`<div><small>${name}</small><span>${ms(n)}${n==null?'':' ms'}</span></div>`;
    modal('Test results',`
      <p class="meta">${dateOf(row)} · ${timeOf(row)} · Cloudflare${row.server?' '+row.server:''} · ${nameOf(row.mode)} · ${(row.bytes/1e6).toFixed(1)} MB · ${row.duration.toFixed(1)} s</p>
      <div class="plots">${plot(row,'download')}${plot(row,'upload')}</div>
      <h3>Latency and jitter</h3>
      <div class="latencies">${latency('Idle',row.latency)}${latency('Downloading',row.downLatency)}${latency('Uploading',row.upLatency)}${latency('Jitter',row.jitter)}</div>
      ${row.downLatency==null || row.upLatency==null?'<p class="fine">A dash means no latency probe completed under that load.</p>':''}
      <h3>Connection quality</h3><div class="ratings">${ratings(row)}</div>
      <p class="fine">Relay estimates these ratings from speed, delay and jitter. They don’t account for packet loss or the route to a particular service.</p>
      <div class="actions"><button class="secondary" id="save-one">${icon('export')} Export CSV</button><button class="secondary" id="retest">${icon('again')} Run ${nameOf(row.mode)} · ${row.mode==='quick'?20:150} MB max</button></div>`,'results');
    $('save-one').onclick=()=>exportCSV([row]);
    $('retest').onclick=()=>{
      close();
      prefs.mode=row.mode;
      applyPrefs();
      save('preferences',prefs);
      showHistory(false);
      start();
    };
  }
  $('details').onclick=()=>showResult(result);
  function renderHistory(){
    $('history-note').textContent=!prefs.history?'Saving new results is off in Settings.':
      persistent?'Up to 100 tests saved on this device.':'Storage unavailable. New tests last until you close Relay.';
    $('empty-note').textContent=prefs.history?'Complete a speed test to see your results here.':'Enable history in Settings to save future tests.';
    $('empty').hidden=history.length>0;
    $('history-table').hidden=!history.length;
    $('export').disabled=$('clear').disabled=!history.length;
    $('rows').replaceChildren();
    history.forEach(row=>{
      const btn=document.createElement('button');
      btn.className='history-grid';
      btn.innerHTML=`<span class="when">${dateOf(row)}<small>${timeOf(row)} · ${nameOf(row.mode)}${row.server?' · '+row.server:''}</small></span>`+
        keys.map(k=>`<span class="${k}">${format(row[k],k)} <small>${definitions[k][1]}</small></span>`).join('')+icon('right');
      btn.onclick=()=>showResult(row);
      $('rows').append(btn);
    });
  }
  function showHistory(value){
    $('test-page').hidden=value;
    $('history-page').hidden=!value;
    $(value?'history-tab':'test-tab').setAttribute('aria-current','page');
    $(value?'test-tab':'history-tab').removeAttribute('aria-current');
    if(value) renderHistory();
    window.scrollTo(0,0);
  }
  $('test-tab').onclick=$('back').onclick=()=>showHistory(false);
  $('history-tab').onclick=()=>showHistory(true);
  $('clear').onclick=()=>{
    modal('Clear test history?',`
      <p>This will permanently remove all ${history.length} saved ${history.length===1?'test':'tests'} from this device.</p>
      <div class="actions"><button class="secondary" id="cancel">Cancel</button><button class="secondary danger" id="confirm">Clear history</button></div>`);
    $('cancel').onclick=close;
    $('confirm').onclick=()=>{
      history=[];save('history',history);
      result=null;update();busy(false);
      $('failure').hidden=true;
      close();renderHistory();
    };
  };
  async function exportCSV(items){
    const rows=['UTC timestamp,Test mode,Cloudflare server,Download (Mbps),Upload (Mbps),Idle latency (ms),Jitter (ms),Download latency (ms),Upload latency (ms),Payload (bytes),Duration (s)'];
    for(const r of items)rows.push([new Date(r.date).toISOString(),r.mode,r.server,...keys.map(k=>r[k].toFixed(3)),r.downLatency?.toFixed(3),r.upLatency?.toFixed(3),r.bytes,r.duration.toFixed(2)].join(','));
    const csv=rows.join('\r\n')+'\r\n';
    try{
      if(window.desktop){
        if(!await desktop.exportCSV(csv))return;
      }else{
        const a=document.createElement('a');
        a.download='Relay.csv';
        a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),5000);
      }
      if($('modal').open) close();
      notify('CSV exported');
    }catch{
      if($('modal').open) close();
      notify('Could not save the file. Try another location.');
    }
  }
  $('export').onclick=()=>exportCSV(history);
  online();
  applyPrefs();
})();
