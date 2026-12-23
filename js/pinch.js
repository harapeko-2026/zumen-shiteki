// pinch.js - iPad two-finger pinch zoom for the drawing viewer (add-on)
// Load after app.js in wwwroot/index.html:  <script src="js/pinch.js"></script>
(function () {
  "use strict";
  var MIN = 0.5, MAX = 6;
  var touchCount = 0;
  var st = null; // pinch state

  function isScrollable(el) {
    var s = getComputedStyle(el);
    return /(auto|scroll|hidden)/.test(s.overflow + s.overflowX + s.overflowY);
  }
  // find drawing canvas -> content (canvas parent, also holds pins) -> viewport (scroll box)
  function findTargets(fromEl) {
    var canvas = null;
    if (fromEl && fromEl.closest) {
      var host = fromEl.closest("div");
      while (host && !canvas) { canvas = host.querySelector("canvas"); if (!canvas) host = host.parentElement; }
    }
    if (!canvas) return null;
    var content = canvas.parentElement;
    var vp = content.parentElement;
    while (vp && vp !== document.body && !isScrollable(vp)) vp = vp.parentElement;
    if (!vp || vp === document.body) return null;
    if (!vp.contains(fromEl)) return null;
    return { content: content, vp: vp };
  }
  function getScale(c) { return parseFloat(c.dataset.pinchScale || "1"); }
  function setScale(c, s) {
    c.dataset.pinchScale = String(s);
    c.style.transformOrigin = "0 0";
    c.style.transform = s === 1 ? "" : "scale(" + s + ")";
  }
  function dist(t) { var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY; return Math.hypot(dx, dy); }
  function mid(t) { return { x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 }; }

  document.addEventListener("touchstart", function (e) {
    touchCount = e.touches.length;
    if (e.touches.length !== 2) return;
    var tg = findTargets(e.target);
    if (!tg) return;
    var vpR = tg.vp.getBoundingClientRect(), cR = tg.content.getBoundingClientRect();
    var s0 = getScale(tg.content);
    var m = mid(e.touches);
    // content-local point under the fingers (unscaled)
    st = {
      tg: tg, d0: dist(e.touches) || 1, s0: s0,
      ox: cR.left - vpR.left + tg.vp.scrollLeft - 0, oy: cR.top - vpR.top + tg.vp.scrollTop,
      px: (m.x - cR.left) / s0, py: (m.y - cR.top) / s0
    };
    e.preventDefault();
  }, { passive: false, capture: true });

  document.addEventListener("touchmove", function (e) {
    touchCount = e.touches.length;
    if (!st || e.touches.length !== 2) return;
    e.preventDefault();
    var s = Math.min(MAX, Math.max(MIN, st.s0 * dist(e.touches) / st.d0));
    setScale(st.tg.content, s);
    var vp = st.tg.vp, vpR = vp.getBoundingClientRect(), m = mid(e.touches);
    vp.scrollLeft = st.ox + st.px * s - (m.x - vpR.left);
    vp.scrollTop = st.oy + st.py * s - (m.y - vpR.top);
  }, { passive: false, capture: true });

  function end(e) { touchCount = e.touches.length; if (e.touches.length < 2) st = null; }
  document.addEventListener("touchend", end, true);
  document.addEventListener("touchcancel", end, true);

  // keep the existing one-finger pan (pointer events) from moving while two fingers are down
  ["pointerdown", "pointermove"].forEach(function (type) {
    window.addEventListener(type, function (e) {
      if (e.pointerType === "touch" && (touchCount >= 2 || st)) e.stopImmediatePropagation();
    }, true);
  });
  // block Safari page zoom gestures
  ["gesturestart", "gesturechange", "gestureend"].forEach(function (type) {
    document.addEventListener(type, function (e) { e.preventDefault(); }, { passive: false });
  });

  window.zumenPinch = {
    reset: function () { document.querySelectorAll("[data-pinch-scale]").forEach(function (c) { setScale(c, 1); }); }
  };
})();
