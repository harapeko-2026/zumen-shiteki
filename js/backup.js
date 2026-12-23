// バックアップ・復元用：ファイル本体（PDF・写真）の読み書きとダウンロード
// 既存のデータベースをバージョン指定なしで開くため、app.js の構造変更に影響しません。
const DB_NAME = 'zumen-shiteki';
let dbPromise = null;

function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME);
        req.onsuccess = () => {
            const db = req.result;
            db.onversionchange = () => { db.close(); dbPromise = null; };
            resolve(db);
        };
        req.onerror = () => { dbPromise = null; reject(req.error); };
    });
    return dbPromise;
}

function run(mode, fn) {
    return openDb().then(db => new Promise((resolve, reject) => {
        const tx = db.transaction('files', mode);
        let result;
        const req = fn(tx.objectStore('files'));
        if (req) req.onsuccess = () => { result = req.result; };
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('保存が中断されました（端末の空き容量不足の可能性があります）'));
    }));
}

function toBlob(rec) {
    if (!rec) return null;
    if (rec instanceof Blob) return rec;
    if (rec.blob instanceof Blob) return rec.blob;
    if (rec.data) return new Blob([rec.data], { type: rec.type || '' });
    return null;
}

export async function getFileType(fileId) {
    const blob = toBlob(await run('readonly', s => s.get(fileId)));
    return blob ? (blob.type || 'application/octet-stream') : '';
}

export async function readFileBytes(fileId) {
    const blob = toBlob(await run('readonly', s => s.get(fileId)));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

export function writeFile(fileId, bytes, type) {
    const blob = new Blob([bytes], { type: type || 'application/octet-stream' });
    return run('readwrite', s => s.put({ id: fileId, blob, type: blob.type, size: blob.size }));
}

export async function downloadStream(fileName, streamRef) {
    const buf = await streamRef.arrayBuffer();
    const blob = new Blob([buf], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}
