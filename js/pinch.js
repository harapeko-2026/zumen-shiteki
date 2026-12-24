// pinch.js v5 - iPad pinch zoom + PC mouse-wheel zoom
// v5: % label is found by ".zoom-label" (new top toolbar layout)
(function () {
  "use strict";
  const MIN = 0.1, MAX = 8;
  const WHEEL_STEP = 1.1;
  const WHEEL_COMMIT_MS = 180;
  let viewer = null, dotnet = null;
  let gesture = null;
  let anchor = null, committing = false, wheelTimer = null;

  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const distance = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const midpoint = t => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
  const sheet = () => viewer && viewer.querySelector(".sheet");

  function zoomLabel() {
    const el = document.querySelector(".zoom-label");
    if (el) return el;
    const bar = viewer?.parentElement?.querySelector(".view-bar");
    for (const s of bar?.querySelectorAll(".pill span") || []) {
      if (/^\d+(\.\d+)?%$/.test(s.textContent.trim())) return s;
    }
    return null;
  }
  function currentZoom() {
    const el = zoomLabel();
    const n = el ? parseFloat(el.textContent) : NaN;
    return isFinite(n) && n > 0 ? n / 100 : 1;
  }
  function showZoom(z) { const el = zoomLabel(); if (el) el.textContent = Math.round(z * 100) + "%"; }

  function begin(x, y) {
    const el = sheet();
    if (!el) return null;
    const r = el.getBoundingClientRect(), z = currentZoom();
    return { el, z0: z, zoom: z, fx: clamp((x - r.left) / r.width, 0, 1), fy: clamp((y - r.top) / r.height, 0, 1), x, y };
  }
  function preview(g) {
    g.el.style.transformOrigin = "0 0";
    g.el.style.transform = `scale(${g.zoom / g.z0})`;
    const r = g.el.getBoundingClientRect();
    viewer.scrollLeft += r.left + g.fx * r.width - g.x;
    viewer.scrollTop += r.top + g.fy * r.height - g.y;
    showZoom(g.zoom);
  }
  async function commit(g) {
    if (!dotnet) { g.el.style.transform = ""; return; }
    committing = true;
    anchor = { fx: g.fx, fy: g.fy, x: g.x, y: g.y };
    try {
      await dotnet.invokeMethodAsync("PinchSetZoom", g.zoom);
    } catch (err) {
      console.error("Zoom failed", err);
      anchor = null;
    } finally {
      g.el.style.transform = "";
      committing = false;
    }
  }

  function touchStart(e) {
    if (!viewer || !viewer.contains(e.target) || e.touches.length !== 2 || committing) return;
    const m = midpoint(e.touches);
    const g = begin(m.x, m.y);
    if (!g) return;
    e.preventDefault();
    g.kind = "pinch"; g.d0 = distance(e.touches) || 1;
    gesture = g;
  }
  function touchMove(e) {
    if (!gesture || gesture.kind !== "pinch" || e.touches.length !== 2) return;
    e.preventDefault();
    const m = midpoint(e.touches);
    gesture.x = m.x; gesture.y = m.y;
    gesture.zoom = clamp(gesture.z0 * distance(e.touches) / gesture.d0, MIN, MAX);
    preview(gesture);
  }
  function touchEnd(e) {
    if (!gesture || gesture.kind !== "pinch" || e.touches.length >= 2) return;
    const g = gesture; gesture = null;
    commit(g);
  }

  function wheel(e) {
    if (!viewer || !viewer.contains(e.target) || committing) return;
    if (!sheet()) return;
    e.preventDefault();
    if (!gesture || gesture.kind !== "wheel") {
      const g = begin(e.clientX, e.clientY);
      if (!g) return;
      g.kind = "wheel";
      gesture = g;
    }
    const g = gesture;
    g.x = e.clientX; g.y = e.clientY;
    const notches = clamp(-e.deltaY / (e.deltaMode === 1 ? 3 : 100), -5, 5);
    g.zoom = clamp(g.zoom * Math.pow(WHEEL_STEP, notches), MIN, MAX);
    preview(g);
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => {
      if (gesture === g) { gesture = null; commit(g); }
    }, WHEEL_COMMIT_MS);
  }

  function reposition() {
    if (!anchor || !viewer) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = sheet();
      if (!anchor || !el) { anchor = null; return; }
      const r = el.getBoundingClientRect();
      viewer.scrollLeft += r.left + anchor.fx * r.width - anchor.x;
      viewer.scrollTop += r.top + anchor.fy * r.height - anchor.y;
      anchor = null;
    }));
  }

  document.addEventListener("touchstart", touchStart, { capture: true, passive: false });
  document.addEventListener("touchmove", touchMove, { capture: true, passive: false });
  document.addEventListener("touchend", touchEnd, { capture: true, passive: false });
  document.addEventListener("touchcancel", touchEnd, { capture: true, passive: false });
  window.addEventListener("wheel", wheel, { capture: true, passive: false });
  for (const t of ["gesturestart", "gesturechange", "gestureend"]) {
    document.addEventListener(t, e => { if (gesture) e.preventDefault(); }, { passive: false });
  }
  for (const t of ["pointerdown", "pointermove"]) {
    window.addEventListener(t, e => {
      if (e.pointerType === "touch" && gesture && gesture.kind === "pinch") e.stopImmediatePropagation();
    }, true);
  }

  window.pinchZoomBridge = {
    register(v, ref) { viewer = v; dotnet = ref; },
    reposition,
    unregister(v) {
      if (viewer === v) { viewer = null; dotnet = null; gesture = null; anchor = null; clearTimeout(wheelTimer); }
    },
    // F12 で状態確認用: pinchZoomBridge.status()
    status() { return { viewer: !!viewer, dotnet: !!dotnet, sheet: !!sheet(), zoom: currentZoom() }; }
  };
})();
