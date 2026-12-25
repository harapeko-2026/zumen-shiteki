// 手書き書き込み（図面・写真共通） v2
// 線の座標・太さは canvas の幅・高さに対する比率（0～1）で保持するので、拡大・縮小しても図面に付いたまま。
// v2：図面の書き込み中は、マウス・ペン・1本指の操作を最優先で受け取り、
//     図面のドラッグ移動（app.js 側の処理）に渡さないようにした。
const all = new Set();
const states = new WeakMap();
const MAX_PIXELS = 12_000_000;   // iPad Safari の canvas 上限対策

function state(canvas) {
  let s = states.get(canvas);
  if (s) return s;
  s = {
    canvas, strokes: [], saved: '[]', color: '#ef2b2b', px: 4, enabled: false,
    cur: null, pointers: new Map(), ac: new AbortController(), ro: null,
    surface: canvas, photo: null
  };
  states.set(canvas, s); all.add(s);
  s.ro = new ResizeObserver(() => redraw(s));
  s.ro.observe(canvas);
  bindCapture(s);
  return s;
}

const r5 = v => Math.round(v * 100000) / 100000;

function rel(s, e) {
  const r = s.canvas.getBoundingClientRect();
  return [r5((e.clientX - r.left) / (r.width || 1)), r5((e.clientY - r.top) / (r.height || 1))];
}

/**
 * 図面用：window の「捕捉段階」でイベントを先に受け取り、他の処理（図面のドラッグ移動など）へ渡さない。
 * 2本指の拡大・移動（pinch.js はタッチイベントを使用）は妨げない。
 */
function bindCapture(s) {
  const opt = { capture: true, passive: false, signal: s.ac.signal };
  const onCanvas = e => s.enabled && e.target === s.canvas;
  const tracking = e => s.enabled && s.pointers.has(e.pointerId);

  window.addEventListener('pointerdown', e => {
    if (!onCanvas(e)) return;
    e.stopPropagation();
    down(s, e);
  }, opt);
  window.addEventListener('pointermove', e => {
    if (!tracking(e)) return;
    e.stopPropagation();
    move(s, e);
  }, opt);
  window.addEventListener('pointerup', e => {
    if (!tracking(e)) return;
    e.stopPropagation();
    up(s, e);
  }, opt);
  window.addEventListener('pointercancel', e => {
    if (!tracking(e)) return;
    e.stopPropagation();
    up(s, e, true);
  }, opt);

  // マウスの互換イベントでドラッグ移動している場合の対策
  for (const n of ['mousedown', 'mousemove', 'mouseup']) {
    window.addEventListener(n, e => {
      if (!s.enabled) return;
      if (e.target === s.canvas || s.cur) { e.stopPropagation(); e.preventDefault(); }
    }, opt);
  }
  // 1本指のタッチは書き込み専用（2本指はそのまま pinch.js へ）
  for (const n of ['touchstart', 'touchmove']) {
    window.addEventListener(n, e => {
      if (!s.enabled || e.touches.length !== 1) return;
      if (e.target === s.canvas || s.cur) { e.stopPropagation(); e.preventDefault(); }
    }, opt);
  }
  // ドラッグ（画像の掴み移動など）を起こさない
  window.addEventListener('dragstart', e => { if (onCanvas(e)) e.preventDefault(); }, opt);
}

/** 写真用：書き込み画面（stage）全体で受け取る */
function bindStage(s, el) {
  const opt = { signal: s.ac.signal, passive: false };
  el.addEventListener('pointerdown', e => down(s, e), opt);
  el.addEventListener('pointermove', e => move(s, e), opt);
  el.addEventListener('pointerup', e => up(s, e), opt);
  el.addEventListener('pointercancel', e => up(s, e, true), opt);
}

function down(s, e) {
  if (!s.enabled) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  s.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  e.preventDefault();
  if (s.pointers.size === 1) {
    try { s.surface.setPointerCapture(e.pointerId); } catch { }
    const r = s.canvas.getBoundingClientRect();
    s.cur = { id: e.pointerId, stroke: { color: s.color, width: r5(s.px / (r.width || 1)), points: rel(s, e) } };
  } else {
    // 2本目の指 → 書きかけの線は取り消し（拡大・移動の操作）
    if (s.cur) { s.cur = null; redraw(s); }
    if (s.photo) gestureStart(s);
  }
}

function move(s, e) {
  if (!s.pointers.has(e.pointerId)) return;
  s.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (s.photo && s.pointers.size >= 2) { gestureMove(s); return; }
  if (!s.cur || s.cur.id !== e.pointerId) return;
  e.preventDefault();
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  const pts = s.cur.stroke.points;
  for (const ev of (evs.length ? evs : [e])) {
    const [x, y] = rel(s, ev);
    const lx = pts[pts.length - 2], ly = pts[pts.length - 1];
    if (Math.abs(x - lx) < 0.0004 && Math.abs(y - ly) < 0.0004) continue;
    pts.push(x, y);
    segment(s, s.cur.stroke, lx, ly, x, y);
  }
}

function up(s, e, cancel) {
  s.pointers.delete(e.pointerId);
  try { s.surface.releasePointerCapture(e.pointerId); } catch { }
  if (s.photo && s.pointers.size < 2) s.photo.g = null;
  if (!s.cur || s.cur.id !== e.pointerId) return;
  const st = s.cur.stroke; s.cur = null;
  if (cancel) { redraw(s); return; }
  // 離した位置も確実に記録
  if (e.clientX || e.clientY) {
    const [x, y] = rel(s, e), p = st.points;
    if (Math.abs(x - p[p.length - 2]) >= 0.0004 || Math.abs(y - p[p.length - 1]) >= 0.0004) p.push(x, y);
  }
  if (st.points.length === 2) st.points.push(st.points[0] + 0.0002, st.points[1]);   // クリック・タップは点
  s.strokes.push(st);
  redraw(s);
}

// ---------- 描画 ----------
function size(s) {
  const c = s.canvas, w = c.clientWidth, h = c.clientHeight;
  if (!w || !h) return null;
  let k = Math.min(window.devicePixelRatio || 1, 2);
  if (w * h * k * k > MAX_PIXELS) k = Math.sqrt(MAX_PIXELS / (w * h));
  const pw = Math.max(1, Math.round(w * k)), ph = Math.max(1, Math.round(h * k));
  if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
  return { w: pw, h: ph };
}

function strokeOn(ctx, st, w, h) {
  const p = st.points;
  if (!p || p.length < 4) return;
  ctx.strokeStyle = st.color; ctx.lineWidth = Math.max(1, st.width * w);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(p[0] * w, p[1] * h);
  for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] * w, p[i + 1] * h);
  ctx.stroke();
}

function redraw(s) {
  const z = size(s); if (!z) return;
  const ctx = s.canvas.getContext('2d');
  ctx.clearRect(0, 0, z.w, z.h);
  for (const st of s.strokes) strokeOn(ctx, st, z.w, z.h);
  if (s.cur) strokeOn(ctx, s.cur.stroke, z.w, z.h);
}

function segment(s, st, x0, y0, x1, y1) {
  const c = s.canvas, ctx = c.getContext('2d');
  ctx.strokeStyle = st.color; ctx.lineWidth = Math.max(1, st.width * c.width);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(x0 * c.width, y0 * c.height); ctx.lineTo(x1 * c.width, y1 * c.height); ctx.stroke();
}

// ---------- 写真：2本指で拡大・移動 ----------
function applyT(s) {
  const t = s.photo.t;
  s.photo.wrap.style.transform = `translate(${t.x}px,${t.y}px) scale(${t.k})`;
}
function two(s) { const v = [...s.pointers.values()]; return [v[0], v[1]]; }
function gestureStart(s) {
  const [a, b] = two(s);
  const r = s.photo.stage.getBoundingClientRect();
  const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
  const t = s.photo.t;
  s.photo.g = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, k0: t.k, lx: (mx - t.x) / t.k, ly: (my - t.y) / t.k };
}
function gestureMove(s) {
  if (!s.photo.g) gestureStart(s);
  const g = s.photo.g, [a, b] = two(s);
  const r = s.photo.stage.getBoundingClientRect();
  const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
  const k = Math.min(6, Math.max(1, g.k0 * Math.hypot(a.x - b.x, a.y - b.y) / g.d));
  s.photo.t = { k, x: mx - g.lx * k, y: my - g.ly * k };
  applyT(s);
}
function fit(s) {
  const p = s.photo, img = p.img;
  const sw = p.stage.clientWidth, sh = p.stage.clientHeight;
  const nw = img.naturalWidth || 1, nh = img.naturalHeight || 1;
  const f = Math.min(sw / nw, sh / nh);
  const w = Math.floor(nw * f), h = Math.floor(nh * f);
  p.wrap.style.width = w + 'px'; p.wrap.style.height = h + 'px';
  p.t = { k: 1, x: (sw - w) / 2, y: (sh - h) / 2 };
  applyT(s);
}

// ================= 公開関数 =================
export function setStrokes(canvas, strokes) {
  const s = state(canvas);
  s.strokes = JSON.parse(JSON.stringify(strokes || []));
  s.saved = JSON.stringify(s.strokes);
  s.cur = null;
  redraw(s);
}
export function setPen(canvas, color, px) { const s = state(canvas); s.color = color; s.px = px; }
export function enable(canvas, on) {
  const s = state(canvas); s.enabled = !!on; s.cur = null; s.pointers.clear();
}
export function undo(canvas) { const s = state(canvas); s.strokes.pop(); redraw(s); }
export function clear(canvas) { const s = state(canvas); s.strokes = []; redraw(s); }
export function isDirty(canvas) { const s = state(canvas); return JSON.stringify(s.strokes) !== s.saved; }
export function getStrokes(canvas) { return state(canvas).strokes; }
export function redrawNow(canvas) { redraw(state(canvas)); }

/** 写真の書き込み画面を開く */
export async function openPhoto(stage, wrap, img, canvas, strokes, color, px) {
  const s = state(canvas);
  // 写真では描画もジェスチャーも stage（画面全体）で受ける
  s.ac.abort(); s.ac = new AbortController();
  s.surface = stage; bindStage(s, stage);
  const opt = { signal: s.ac.signal, passive: false };
  for (const n of ['gesturestart', 'gesturechange', 'gestureend']) stage.addEventListener(n, e => e.preventDefault(), opt);
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    const r = stage.getBoundingClientRect(), t = s.photo.t;
    const k = Math.min(6, Math.max(1, t.k * Math.exp(-e.deltaY * 0.0015)));
    const lx = (e.clientX - r.left - t.x) / t.k, ly = (e.clientY - r.top - t.y) / t.k;
    s.photo.t = { k, x: e.clientX - r.left - lx * k, y: e.clientY - r.top - ly * k };
    applyT(s);
  }, opt);
  s.photo = { stage, wrap, img, t: { k: 1, x: 0, y: 0 }, g: null, ro: null };
  if (!img.complete || !img.naturalWidth) {
    await new Promise(res => { img.addEventListener('load', res, { once: true }); img.addEventListener('error', res, { once: true }); });
  }
  fit(s);
  s.photo.ro = new ResizeObserver(() => fit(s));
  s.photo.ro.observe(stage);
  setPen(canvas, color, px);
  setStrokes(canvas, strokes);
  enable(canvas, true);
}

/** 元の写真＋書き込みを合成した JPEG を返す */
export async function exportPhoto(canvas, img) {
  const s = state(canvas);
  let w = img.naturalWidth, h = img.naturalHeight;
  const long = Math.max(w, h), cap = 4000;
  if (long > cap) { w = Math.round(w * cap / long); h = Math.round(h * cap / long); }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  for (const st of s.strokes) strokeOn(ctx, st, w, h);
  const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.9));
  return new Uint8Array(await blob.arrayBuffer());
}

export function close(canvas) {
  const s = states.get(canvas); if (!s) return;
  s.ac.abort(); s.ro?.disconnect(); s.photo?.ro?.disconnect();
  states.delete(canvas); all.delete(s);
}
export function disposeAll() { for (const s of [...all]) close(s.canvas); }
