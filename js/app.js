// =====================================================================
// 図面指摘・是正管理 - ブラウザ側の処理
//   ・IndexedDB（端末内データベース）への保存・読込
//   ・PDF.js による図面表示
//   ・写真の縮小保存
//   ・図面のパン（マウスでつかんで移動）。ピンはドラッグしない
// =====================================================================
import * as pdfjsLib from '../lib/pdfjs/pdf.min.js';

const PDFJS_BASE = new URL('../lib/pdfjs/', import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_BASE + 'pdf.worker.min.js';

// ---------------------------------------------------------------------
// IndexedDB
//   v1: projects / drawings / issues / photos / files
//   v2: settings（選択肢リスト）を追加
//   v3: 既存データはそのまま、不足しているストア・索引だけを補う
// ---------------------------------------------------------------------
const DB_NAME = 'zumen-shiteki';
const DB_VERSION = 3;

const SCHEMA = {
    projects: [],
    drawings: ['projectId'],
    issues: ['projectId', 'drawingId'],
    photos: ['projectId', 'issueId'],
    files: [],
    settings: []
};

let dbPromise = null;

function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            const tx = req.transaction;
            for (const [name, indexes] of Object.entries(SCHEMA)) {
                const store = db.objectStoreNames.contains(name)
                    ? tx.objectStore(name)
                    : db.createObjectStore(name, { keyPath: 'id' });
                for (const idx of indexes) {
                    if (!store.indexNames.contains(idx)) store.createIndex(idx, idx, { unique: false });
                }
            }
        };
        req.onsuccess = () => {
            const db = req.result;
            db.onversionchange = () => { db.close(); dbPromise = null; };
            resolve(db);
        };
        req.onerror = () => { dbPromise = null; reject(req.error); };
        req.onblocked = () => console.warn('IndexedDB: 別のタブを閉じてください');
    });
    return dbPromise;
}

function run(storeName, mode, fn) {
    return openDb().then(db => new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let result;
        const req = fn(store);
        if (req) req.onsuccess = () => { result = req.result; };
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('保存が中断されました（容量不足の可能性があります）'));
    }));
}

export async function dbGetAll(storeName) {
    return (await run(storeName, 'readonly', s => s.getAll())) ?? [];
}

export async function dbGetAllByIndex(storeName, indexName, value) {
    return (await run(storeName, 'readonly', s => s.index(indexName).getAll(value))) ?? [];
}

export async function dbGet(storeName, id) {
    return (await run(storeName, 'readonly', s => s.get(id))) ?? null;
}

export function dbPut(storeName, item) {
    return run(storeName, 'readwrite', s => s.put(item));
}

export function dbDelete(storeName, id) {
    if (!id) return Promise.resolve();
    return run(storeName, 'readwrite', s => s.delete(id));
}

// ---------- ファイル（PDF・写真の本体） ----------
function toBlob(rec) {
    if (!rec) return null;
    if (rec instanceof Blob) return rec;
    if (rec.blob instanceof Blob) return rec.blob;
    if (rec.data) return new Blob([rec.data], { type: rec.type || '' });   // 旧形式への対応
    return null;
}

async function getFileBlob(fileId) {
    return toBlob(await dbGet('files', fileId));
}

export function saveFile(fileId, bytes, type) {
    const blob = new Blob([bytes], { type: type || 'application/octet-stream' });
    return dbPut('files', { id: fileId, blob, type: blob.type, size: blob.size });
}

/** 写真を長辺 2000px 以内の JPEG に縮小して保存（失敗したら元のまま保存） */
export async function savePhoto(fileId, bytes, type) {
    const original = new Blob([bytes], { type: type || 'image/jpeg' });
    let blob = original;
    try {
        const bmp = await createImageBitmap(original);
        const max = 2000;
        const r = Math.min(1, max / Math.max(bmp.width, bmp.height));
        if (r < 1 || original.size > 1_500_000) {
            const c = document.createElement('canvas');
            c.width = Math.round(bmp.width * r);
            c.height = Math.round(bmp.height * r);
            c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
            const out = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.85));
            if (out && out.size < original.size) blob = out;
        }
        bmp.close?.();
    } catch (e) {
        console.warn('写真の縮小に失敗したため元のまま保存します', e);
    }
    await dbPut('files', { id: fileId, blob, type: blob.type, size: blob.size });
}

export async function fileUrl(fileId) {
    const blob = await getFileBlob(fileId);
    return blob ? URL.createObjectURL(blob) : '';
}

export function revokeUrl(url) {
    if (url) URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------
const pdfCache = new Map();
const renderTasks = new WeakMap();

function getPdf(fileId) {
    if (!pdfCache.has(fileId)) {
        const p = (async () => {
            const blob = await getFileBlob(fileId);
            if (!blob) throw new Error('図面ファイルが見つかりません');
            const data = new Uint8Array(await blob.arrayBuffer());
            return await pdfjsLib.getDocument({
                data,
                cMapUrl: PDFJS_BASE + 'cmaps/',
                cMapPacked: true,
                standardFontDataUrl: PDFJS_BASE + 'standard_fonts/',
                wasmUrl: PDFJS_BASE + 'wasm/'
            }).promise;
        })();
        p.catch(() => pdfCache.delete(fileId));
        pdfCache.set(fileId, p);
    }
    return pdfCache.get(fileId);
}

export async function forgetPdf(fileId) {
    const p = pdfCache.get(fileId);
    pdfCache.delete(fileId);
    if (p) { try { (await p).destroy(); } catch { } }
}

export async function pdfPageCount(fileId) {
    return (await getPdf(fileId)).numPages;
}

export async function fitZoom(viewerEl, fileId, pageNo) {
    const page = await (await getPdf(fileId)).getPage(pageNo);
    const vp = page.getViewport({ scale: 1 });
    const w = Math.max(200, (viewerEl?.clientWidth || 800) - 32);
    return Math.max(0.1, Math.min(8, w / vp.width));
}

export async function renderPage(canvas, fileId, pageNo, zoom) {
    const page = await (await getPdf(fileId)).getPage(pageNo);
    const vp = page.getViewport({ scale: zoom });

    // 高精細表示。ただし iPad の canvas 上限を超えないよう画素数を制限
    let out = Math.min(window.devicePixelRatio || 1, 3);
    const maxPixels = 14_000_000;
    if (vp.width * vp.height * out * out > maxPixels) out = Math.sqrt(maxPixels / (vp.width * vp.height));

    const prev = renderTasks.get(canvas);
    if (prev) { try { prev.cancel(); } catch { } }

    canvas.width = Math.max(1, Math.floor(vp.width * out));
    canvas.height = Math.max(1, Math.floor(vp.height * out));
    canvas.style.width = vp.width + 'px';
    canvas.style.height = vp.height + 'px';

    const task = page.render({
        canvas,
        canvasContext: canvas.getContext('2d'),
        viewport: vp,
        transform: out !== 1 ? [out, 0, 0, out, 0, 0] : null
    });
    renderTasks.set(canvas, task);
    try {
        await task.promise;
    } catch (e) {
        if (e?.name !== 'RenderingCancelledException') throw e;
    } finally {
        if (renderTasks.get(canvas) === task) renderTasks.delete(canvas);
    }
    return { width: vp.width, height: vp.height };
}

export function getRelativePoint(el, clientX, clientY) {
    const r = el.getBoundingClientRect();
    return [clamp01((clientX - r.left) / r.width), clamp01((clientY - r.top) / r.height)];
}

function clamp01(v) { return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0; }

// ---------------------------------------------------------------------
// 図面ビューアのマウス操作：空白部分をつかんでドラッグ → 図面をスクロール
//   ピンの上では何もしない（クリックで選択のみ）。iPad は標準のスクロール
// ---------------------------------------------------------------------
const viewers = new Map();
const DRAG_THRESHOLD = 4;

function suppressNextClick() {
    const h = e => { e.stopPropagation(); e.preventDefault(); };
    window.addEventListener('click', h, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', h, { capture: true }), 400);
}

export function initViewer(viewerEl, dotnet) {
    disposeViewer(viewerEl);
    let st = null;

    const onDown = e => {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        if (e.target.closest('input, select, textarea, button, a, .pin')) return;
        st = { sx: e.clientX, sy: e.clientY, moved: false, left: viewerEl.scrollLeft, top: viewerEl.scrollTop };
        e.preventDefault();
    };

    const onMove = e => {
        if (!st) return;
        const dx = e.clientX - st.sx, dy = e.clientY - st.sy;
        if (!st.moved) {
            if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return;
            st.moved = true;
            try { viewerEl.setPointerCapture(e.pointerId); } catch { }
            viewerEl.classList.add('panning');
        }
        viewerEl.scrollLeft = st.left - dx;
        viewerEl.scrollTop = st.top - dy;
    };

    const onUp = e => {
        if (!st) return;
        const s = st;
        st = null;
        try { viewerEl.releasePointerCapture(e.pointerId); } catch { }
        viewerEl.classList.remove('panning');
        if (s.moved) suppressNextClick();
    };

    viewerEl.addEventListener('pointerdown', onDown);
    viewerEl.addEventListener('pointermove', onMove);
    viewerEl.addEventListener('pointerup', onUp);
    viewerEl.addEventListener('pointercancel', onUp);
    viewers.set(viewerEl, { onDown, onMove, onUp });
}

export function disposeViewer(viewerEl) {
    const v = viewers.get(viewerEl);
    if (!v) return;
    viewerEl.removeEventListener('pointerdown', v.onDown);
    viewerEl.removeEventListener('pointermove', v.onMove);
    viewerEl.removeEventListener('pointerup', v.onUp);
    viewerEl.removeEventListener('pointercancel', v.onUp);
    viewers.delete(viewerEl);
}

export function scrollToPoint(viewerEl, sheetEl, x, y) {
    if (!viewerEl || !sheetEl) return;
    const left = sheetEl.offsetLeft + sheetEl.offsetWidth * x - viewerEl.clientWidth / 2;
    const top = sheetEl.offsetTop + sheetEl.offsetHeight * y - viewerEl.clientHeight / 2;
    viewerEl.scrollTo({ left: Math.max(0, left), top: Math.max(0, top), behavior: 'smooth' });
}
