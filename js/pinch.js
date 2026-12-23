// pinch.js v2 - iPad two-finger pinch zoom linked to the toolbar "%" zoom
// Load after app.js in wwwroot/index.html:  <script src="js/pinch.js"></script>
(function () {
  "use strict";
  var touchCount = 0, st = null, busy = false;

  function isScrollable(el) {
    var s = getComputedStyle(el);
    return /(auto|scroll|hidden)/.test(s.overflow + s.overflowX + s.overflowY);
  }
  function findTargets(fromEl) {
    var canvas = null, host = fromEl && fromEl.closest ? fromEl.closest("div") : null;
    while (host && !canvas) { canvas = host.querySelector("canvas"); if (!canvas) host = host.parentElement; }
    if (!canvas) return null;
    var content = canvas.parentElement, vp = content.parentElement;
    while (vp && vp !== document.body && !isScrollable(vp)) vp = vp.parentElement;
    if (!vp || vp === document.body || !vp.contains(fromEl)) return null;
    return { content: content, vp: vp };
  }
  // toolbar: the "95%" label and its "-" / "+" buttons
  function findZoomUi() {
    var all = document.querySelectorAll("span,div,button,label,b,strong");
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.children.length === 0 && /^\s*\d+(\.\d+)?\s*%\s*$/.test(el.textContent)) {
        var box = el.parentElement;
        for (var k = 0; k < 3 && box; k++) {
          var btns = Array.prototype.filter.call(box.querySelectorAll("button"), function (b) {
            return /^\s*[-−－+＋]\s*$/.test(b.textContent);
          });
          var minus = btns.find(function (b) { return /[-−－]/.test(b.textContent); });
          var plus = btns.find(function (b) { return /[+＋]/.test(b.textContent); });
          if (minus && plus) return { label: el, minus: minus, plus: plus };
          box = box.parentElement;
        }
      }
    }
    return null;
  }
  function pct(ui) { return parseFloat(ui.label.textContent) || 100; }
  function setTransform(c, s) { c.style.transformOrigin = "0 0"; c.style.transform = s === 1 ? "" : "scale(" + s + ")"; }
  function dist(t) { return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY); }
  function mid(t) { return { x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 }; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function waitChange(ui, before) {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      (function chk() {
        var lbl = findZoomUi(); if (lbl) ui.label = lbl.label;
        if (pct(ui) !== before || Date.now() - t0 > 600) resolve(); else setTimeout(chk, 30);
      })();
    });
  }

  document.addEventListener("touchstart", function (e) {
    touchCount = e.touches.length;
    if (e.touches.length !== 2 || busy) return;
    var tg = findTargets(e.target), ui = findZoomUi();
    if (!tg) return;
    e.preventDefault();
    var vpR = tg.vp.getBoundingClientRect(), cR = tg.content.getBoundingClientRect(), m = mid(e.touches);
    st = {
      tg: tg, ui: ui, d0: dist(e.touches) || 1, s: 1, p0: ui ? pct(ui) : 100,
      labelText: ui ? ui.label.textContent : "",
      ox: cR.left - vpR.left + tg.vp.scrollLeft, oy: cR.top - vpR.top + tg.vp.scrollTop,
      px: m.x - cR.left, py: m.y - cR.top, mx: m.x, my: m.y
    };
  }, { passive: false, capture: true });

  document.addEventListener("touchmove", function (e) {
    touchCount = e.touches.length;
    if (!st || e.touches.length !== 2) return;
    e.preventDefault();
    var s = st.d0 ? dist(e.touches) / st.d0 : 1;
    var target = st.p0 * s;
    if (target < 10) s = 10 / st.p0;            // keep within 10%-800%
    if (target > 800) s = 800 / st.p0;
    st.s = s;
    setTransform(st.tg.content, s);
    var vp = st.tg.vp, vpR = vp.getBoundingClientRect(), m = mid(e.touches);
    st.mx = m.x; st.my = m.y;
    vp.scrollLeft = st.ox + st.px * s - (m.x - vpR.left);
    vp.scrollTop = st.oy + st.py * s - (m.y - vpR.top);
    if (st.ui) st.ui.label.textContent = Math.round(st.p0 * s) + "%"; // live display
  }, { passive: false, capture: true });

  async function finish(p) {
    var c = p.tg.content, vp = p.tg.vp;
    // remember the drawing point under the fingers (fraction of drawing size)
    var cR = c.getBoundingClientRect();
    var fx = (p.mx - cR.left) / cR.width, fy = (p.my - cR.top) / cR.height;
    setTransform(c, 1);
    if (!p.ui) return;
    p.ui.label.textContent = p.labelText;   // let Blazor own the label again
    var ui = findZoomUi() || p.ui, target = p.p0 * p.s;
    busy = true;
    try {
      for (var i = 0; i < 40; i++) {
        var cur = pct(ui);
        var up = target > cur;
        var btn = up ? ui.plus : ui.minus;
        if (btn.disabled) break;
        btn.click();
        await waitChange(ui, cur);
        var now = pct(ui);
        if (now === cur) break;                              // reached limit
        if ((up && now >= target) || (!up && now <= target)) {
          if (Math.abs(now - target) > Math.abs(cur - target)) { // overshoot: go back one step
            (up ? ui.minus : ui.plus).click(); await waitChange(ui, now);
          }
          break;
        }
        ui = findZoomUi() || ui;
      }
      await sleep(120);                                      // wait for PDF re-render
      var tg = findTargets(vp) ? findTargets(vp) : p.tg;
      var r = (tg.content || c).getBoundingClientRect();
      vp.scrollLeft += (r.left + fx * r.width) - p.mx;
      vp.scrollTop += (r.top + fy * r.height) - p.my;
    } finally { busy = false; }
  }

  function end(e) {
    touchCount = e.touches.length;
    if (st && e.touches.length < 2) { var p = st; st = null; finish(p); }
  }
  document.addEventListener("touchend", end, true);
  document.addEventListener("touchcancel", end, true);

  ["pointerdown", "pointermove"].forEach(function (type) {
    window.addEventListener(type, function (e) {
      if (e.pointerType === "touch" && (touchCount >= 2 || st)) e.stopImmediatePropagation();
    }, true);
  });
  ["gesturestart", "gesturechange", "gestureend"].forEach(function (type) {
    document.addEventListener(type, function (e) { e.preventDefault(); }, { passive: false });
  });
})();
