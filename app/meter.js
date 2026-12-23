(() => {
  'use strict';
  const svg = document.getElementById('gauge');
  const waves = document.getElementById('waves');
  const ctx = waves.getContext('2d');
  const polar = (r,t) => {
    const a = (150 + 240*t)*Math.PI/180;
    return [230+Math.cos(a)*r,224+Math.sin(a)*r];
  };
  const arc = r => 'M' + polar(r,0) + ' A' + r + ' ' + r + ' 0 1 1 ' + polar(r,1);
  const scale = [0,5,10,25,50,100,250,500,1000];
  const face = [];
  face.push(`<defs>
    <linearGradient id="spectrum" gradientUnits="userSpaceOnUse" x1="37" y1="275" x2="423" y2="275">
      <stop stop-color="#34e4ff"/><stop offset=".30" stop-color="#35adff"/>
      <stop offset=".56" stop-color="#5577ff"/><stop offset=".82" stop-color="#8a6aff"/>
      <stop offset="1" stop-color="#cc83ff"/>
    </linearGradient>
    <filter id="haze" x="-40%" y="-50%" width="180%" height="210%"><feGaussianBlur stdDeviation="10"/></filter>
    <filter id="halo" x="-250%" y="-250%" width="600%" height="600%"><feGaussianBlur stdDeviation="6"/></filter>
  </defs>
  <path class="rim" d="${arc(207)}" stroke="#232c42"/>
  <g id="sweep" fill="none" stroke="url(#spectrum)" stroke-linecap="round">
    <path d="${arc(193)}" stroke-width="13" opacity=".52" filter="url(#haze)"/>
    <path d="${arc(193)}" stroke-width="8"/>
  </g>`);
  for(let i=0;i<=120;i++){
    const long = i%15===0;
    face.push(`<path d="M${polar(178,i/120)} L${polar(long ? 163 : i%5===0 ? 167 : 171,i/120)}" stroke="${long?'#b5c5e8':'#66759b'}" stroke-width="${long?2.1:1.35}" stroke-linecap="round"/>`);
    if(long){
      const [x,y] = polar(142,i/120);
      face.push(`<text x="${x}" y="${y+5}" text-anchor="middle" fill="#9aa8c5" id="step-${i/15}" font-size="14" font-weight="530">${scale[i/15]}</text>`);
    }
  }
  face.push(`<g id="needle">
    <circle r="13" fill="currentColor" filter="url(#halo)"/>
    <circle r="9" stroke="currentColor" stroke-width="3" fill="#fff"/>
  </g>`);
  svg.innerHTML = face.join('');
  const needle = document.getElementById('needle');
  const marks = scale.map((_,i)=>document.getElementById('step-'+i));
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let t = 0, raf, factor = 1, reduce = false;

  function position(value){
    t = value;
    needle.setAttribute('transform','translate('+polar(193,t)+')');
    needle.style.color = t < .25 ? '#35deff' : t < .64 ? '#538aff' : '#b07aff';
  }

  function meter(value, animate = true){
    let ratio = 1;
    while (value>1000*ratio && ratio < 1e6) ratio*=10;
    if (ratio!==factor){
      factor = ratio;
      scale.forEach((v,i)=>{ marks[i].textContent = v*factor>=1000 ? v*factor/1000+'k' : v*factor; });
    }
    const rate = Math.min(value / ratio,1000);
    const ix = Math.max(1,scale.findIndex(v=>v>=rate));
    const target = (ix-1+(rate-scale[ix-1])/(scale[ix]-scale[ix-1]))/8;
    cancelAnimationFrame(raf);
    if(!animate || motion.matches || reduce) return position(target);
    const start = performance.now(), initial = t;
    function frame(now){
      const p = Math.min(1, Math.max(0,(now-start)/280));
      position(initial+(target-initial)*(1-Math.pow(1-p,3)));
      if (p<1) raf=requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
  }

  // Two flowing meshes frame the dial. The ridges are decorative, and never
  // represent measurements. The actual sample data is plotted in Results.
  let active = false, waveFrame = 0, last = 0;
  function paint(time=0){
    const w = waves.clientWidth, h = waves.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (waves.width!==Math.round(w*dpr) || waves.height!==Math.round(h*dpr)){
      waves.width = Math.round(w*dpr);
      waves.height = Math.round(h*dpr);
    }
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,w,h);
    let seed = 879240;
    const random = () => (seed = (Math.imul(1664525,seed) + 1013904223)>>>0)/4294967296;
    const dark = Math.min(w*.27,h*.44);
    const width = w*.5-dark*.62;
    const shift = Math.sin(time*.0018);
    for(const side of [0,1]){
      ctx.save();
      if(side){ ctx.translate(w,0); ctx.scale(-1,1); }
      const rgb = side?'142,94,255':'27,147,255';
      const light = side?'194,143,255':'70,205,255';
      const grad = ctx.createLinearGradient(0,0,width,0);
      grad.addColorStop(0,'rgba('+rgb+',.90)');
      grad.addColorStop(.42,'rgba('+rgb+',.9)');
      grad.addColorStop(.68,'rgba('+rgb+',.48)');
      grad.addColorStop(.92,'rgba('+rgb+',.055)');
      grad.addColorStop(1,'rgba('+rgb+',0)');
      const aura=ctx.createRadialGradient(width*.29,h*.54,0,width*.29,h*.54,width*.72);
      aura.addColorStop(0,'rgba('+rgb+',.105)');
      aura.addColorStop(1,'rgba('+rgb+',0)');
      ctx.fillStyle=aura;
      ctx.fillRect(0,0,width*1.1,h);
      const curve = (x,v,layer) => {
        const phase = (side?-.8:.15) + .36*shift;
        const y = layer===0 ?
          .552 + (.119+.082*v)*Math.sin(6.1*x+.5+phase+2.5*v) + v*.125 - .07 :
          .53 + (.082+.060*v)*Math.sin(7.4*x+3.15+phase+2*v) + .118*v - .026;
        return y*h;
      };
      ctx.globalCompositeOperation='lighter';
      for (let layer=0;layer<2;layer++){
        const count=layer?27:44;
        for(let i=0;i<count;i++){
          const v=i/(count-1);
          ctx.beginPath();
          for(let x=0;x<=width;x+=3) ctx.lineTo(x,curve(x/width,v,layer));
          ctx.lineWidth = i%9===0 ? 1.05 : .72;
          ctx.strokeStyle=grad;
          ctx.globalAlpha=(layer?.125:.20)+.12*Math.sin(v*5.2+layer);
          ctx.stroke();
        }
      }
      for(let i=0;i<460;i++){
        const x=random()*.9, v=random();
        const y=curve(x,v,i%2)+(random()-.5)*(i%3===0?.67:.05)*h;
        const r=i%17===0?1.4:.36+random()*.6;
        ctx.globalAlpha=(.14+random()*.65)*(1-x);
        ctx.beginPath();
        ctx.fillStyle='rgb('+light+')';
        ctx.arc(x*width,y,r,0,Math.PI*2); ctx.fill();
      }
      ctx.restore();
    }
  }
  function flow(now){
    if(now-last>48){ paint(now); last=now; }
    waveFrame=requestAnimationFrame(flow);
  }
  function run(value){
    active=value;
    cancelAnimationFrame(waveFrame);
    if(value && !reduce && !motion.matches && !document.hidden) waveFrame=requestAnimationFrame(flow);
    else paint();
  }
  new ResizeObserver(()=>paint()).observe(waves);
  document.addEventListener('visibilitychange',()=>run(active));
  motion.addEventListener('change',()=>run(active));
  position(0);
  window.RelayMeter = {meter, run, reduce(value){ reduce=value; run(active); }};
})();
