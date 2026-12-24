// ZumenShiteki smooth zoom v6. Replaces wwwroot/js/pinch.js.
// Requires Inspect.razor: pinchZoomBridge.register(viewerEl,selfRef),
// [JSInvokable] PinchSetZoom(double), pinchZoomBridge.reposition().
(() => {
  'use strict';
  const MIN = 0.1, MAX = 8;
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  let viewer = null, dotnet = null, state = null, raf = 0, wheelTimer = 0, anchor = null, committing = false;
  const sheet = () => viewer?.querySelector('.sheet');
  const label = () => document.querySelector('.inspect .zoom-label') ||
    [...document.querySelectorAll('.inspect .view-bar .pill span')].find(e => /^\d+(\.\d+)?%$/.test(e.textContent.trim()));
  function readZoom() { const n = parseFloat(label()?.textContent || '100'); return Number.isFinite(n) ? clamp(n / 100, MIN, MAX) : 1; }
  function writeZoom(z) { const e = label(); if (e) e.textContent = `${Math.round(z * 100)}%`; }
  const dist = t => Math.hypot(t[0].clientX-t[1].clientX, t[0].clientY-t[1].clientY);
  const mid = t => ({x:(t[0].clientX+t[1].clientX)/2, y:(t[0].clientY+t[1].clientY)/2});

  function start(x,y,kind) {
    if (!viewer || !dotnet || !sheet() || committing) return null;
    const el=sheet(), r=el.getBoundingClientRect(), z=readZoom();
    const s={kind,el,z0:z,target:z,shown:z, x,y,x0:x,y0:y,
      localX:clamp(x-r.left,0,r.width),localY:clamp(y-r.top,0,r.height),
      scrollX:viewer.scrollLeft,scrollY:viewer.scrollTop, raf:0};
    state=s; return s;
  }
  function draw(s) {
    if (state!==s) return;
    // Interpolate only wheel motion. Pinch follows fingers without lag.
    s.shown = s.kind==='wheel' ? s.shown+(s.target-s.shown)*0.32 : s.target;
    if (Math.abs(s.target-s.shown)<0.0002) s.shown=s.target;
    const scale=s.shown/s.z0;
    s.el.style.transformOrigin='0 0';
    s.el.style.transform=`scale(${scale})`;
    viewer.scrollLeft=s.scrollX+s.localX*(scale-1)-(s.x-s.x0);
    viewer.scrollTop=s.scrollY+s.localY*(scale-1)-(s.y-s.y0);
    writeZoom(s.shown);
    if (s.kind==='wheel' && s.shown!==s.target) raf=requestAnimationFrame(()=>draw(s));
    else raf=0;
  }
  function schedule(s) { if (!raf) raf=requestAnimationFrame(()=>draw(s)); }
  async function finish(s) {
    if (state!==s || committing) return;
    clearTimeout(wheelTimer); wheelTimer=0;
    if (raf) { cancelAnimationFrame(raf); raf=0; }
    s.shown=s.target; draw(s);
    state=null; committing=true;
    const r=s.el.getBoundingClientRect();
    anchor={x:s.x,y:s.y,fx:clamp((s.x-r.left)/r.width,0,1),fy:clamp((s.y-r.top)/r.height,0,1)};
    try { await dotnet.invokeMethodAsync('PinchSetZoom',s.target); }
    catch(e) { console.error('PinchSetZoom failed',e); anchor=null; }
    finally { s.el.style.transform=''; committing=false; }
  }
  function onWheel(e) {
    if (!viewer?.contains(e.target) || !sheet() || !dotnet) return;
    e.preventDefault();
    if (committing || (state && state.kind==='pinch')) return;
    let s=state;
    if (!s) s=start(e.clientX,e.clientY,'wheel');
    if (!s) return;
    // Mouse wheels and touchpads: small deltas yield small steps.
    const dy=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?400:1);
    s.target=clamp(s.target*Math.exp(-clamp(dy,-300,300)*0.0015),MIN,MAX);
    schedule(s);
    clearTimeout(wheelTimer);
    wheelTimer=setTimeout(()=>finish(s),240);
  }
  function onStart(e) {
    if (e.touches.length!==2 || !viewer?.contains(e.target) || committing) return;
    const m=mid(e.touches); const s=start(m.x,m.y,'pinch');
    if (!s) return;
    e.preventDefault(); s.distance=dist(e.touches)||1;
  }
  function onMove(e) {
    const s=state;
    if (!s || s.kind!=='pinch' || e.touches.length!==2) return;
    e.preventDefault(); const m=mid(e.touches);
    s.x=m.x; s.y=m.y;
    s.target=clamp(s.z0*dist(e.touches)/s.distance,MIN,MAX);
    schedule(s);
  }
  function onEnd(e) {
    const s=state;
    if (s?.kind==='pinch' && e.touches.length<2) finish(s);
  }
  function reposition() {
    if (!anchor || !viewer) return;
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if (!anchor || !viewer || !sheet()) return;
      const r=sheet().getBoundingClientRect();
      viewer.scrollLeft+=r.left+anchor.fx*r.width-anchor.x;
      viewer.scrollTop+=r.top+anchor.fy*r.height-anchor.y;
      anchor=null;
    }));
  }
  document.addEventListener('wheel',onWheel,{capture:true,passive:false});
  document.addEventListener('touchstart',onStart,{capture:true,passive:false});
  document.addEventListener('touchmove',onMove,{capture:true,passive:false});
  document.addEventListener('touchend',onEnd,{capture:true,passive:false});
  document.addEventListener('touchcancel',onEnd,{capture:true,passive:false});
  for(const name of ['gesturestart','gesturechange','gestureend'])
    document.addEventListener(name,e=>{if(state?.kind==='pinch')e.preventDefault();},{passive:false});
  window.pinchZoomBridge={
    register(v,ref){viewer=v;dotnet=ref;}, reposition,
    unregister(v){if(v===viewer){viewer=null;dotnet=null;state=null;anchor=null;clearTimeout(wheelTimer);cancelAnimationFrame(raf);raf=0;}},
    status(){return {viewer:!!viewer,dotnet:!!dotnet,sheet:!!sheet(),zoom:readZoom()};}
  };
})();
