// 図面の表示状態（図面ID・ページ・倍率・スクロール位置）を、このタブの sessionStorage に工事ごとに保存する。
function read(key) {
  try { return JSON.parse(sessionStorage.getItem(key) || 'null'); }
  catch { return null; }
}
function write(key, patch) {
  try {
    const s = read(key) || {};
    Object.assign(s, patch);
    sessionStorage.setItem(key, JSON.stringify(s));
  } catch { /* 保存できない環境では何もしない */ }
}

export function loadView(key) { return read(key); }

// 図面・ページ・倍率が変わって描画されるたびに呼ばれる
export function saveView(key, drawingId, page, zoom) {
  const s = read(key);
  const changed = !s || s.drawingId !== drawingId || s.page !== page;
  // 別の図面・ページに切り替えたときはスクロール位置をリセット
  write(key, changed ? { drawingId, page, zoom, left: 0, top: 0 } : { drawingId, page, zoom });
}

// スクロールのたびに位置を記録（少し待ってから保存）
export function trackScroll(viewer, key) {
  if (!viewer || viewer.__viewReturnTracked) return;
  viewer.__viewReturnTracked = true;
  let timer = 0;
  viewer.addEventListener('scroll', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (viewer.__viewReturnRestoring) return;
      write(key, { left: viewer.scrollLeft, top: viewer.scrollTop });
    }, 150);
  }, { passive: true });
}

// PDFの描画・図面サイズの反映を待ちながら、目標位置に届くまで数フレーム再試行する
export function restoreScroll(viewer, left, top) {
  if (!viewer) return;
  left = Number(left) || 0; top = Number(top) || 0;
  viewer.__viewReturnRestoring = true;
  let tries = 0;
  const step = () => {
    viewer.scrollLeft = left;
    viewer.scrollTop = top;
    const ok = Math.abs(viewer.scrollLeft - left) <= 1 && Math.abs(viewer.scrollTop - top) <= 1;
    if (!ok && tries++ < 60) { requestAnimationFrame(step); return; }
    setTimeout(() => {
      viewer.__viewReturnRestoring = false;
    }, 200);
  };
  requestAnimationFrame(step);
}
