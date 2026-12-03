const STORE = 'movies';
export const OFFLINE_ACCOUNT_KEY = 'opencloud.offlineAccount';
const VIDEO_TYPES = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm',
  mov: 'video/quicktime', mkv: 'video/x-matroska', ogv: 'video/ogg'
};
let database;

function openDatabase() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open('opencloud-downloads', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('account', 'account');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => {
      database = null;
      throw error;
    });
  }
  return database;
}

async function transact(mode, run) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = run(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || request.error);
  });
}

export function directMovieURL(input) {
  let url;
  try { url = new URL(input); } catch { /* The field accepts absolute URLs. */ }
  if (url?.protocol !== 'https:' || url.username || url.password) {
    throw new Error('Enter a direct HTTPS video link.');
  }
  return url;
}

export function videoFileType(name, type = '') {
  const value = type.split(';')[0].toLowerCase().trim();
  if (value === 'video/x-m4v') return 'video/mp4';
  if (Object.values(VIDEO_TYPES).includes(value)) return value;
  if (value && value !== 'application/octet-stream') return '';
  return VIDEO_TYPES[name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase()] || '';
}

function fileNameOf(url, title, type) {
  const last = url.pathname.split('/').at(-1);
  if (last && videoFileType(last)) {
    try { return decodeURIComponent(last); } catch { return last; }
  }
  const extension = Object.keys(VIDEO_TYPES).find(key => VIDEO_TYPES[key] === type);
  return `${title}.${extension}`;
}

async function directory() {
  const root = await navigator.storage?.getDirectory?.();
  return root?.getDirectoryHandle('opencloud-movies', { create: true });
}

export async function saveMovieDownload(account, movie, input, { signal, progress, expectedBytes } = {}) {
  const record = { id: crypto.randomUUID(), account, movieId: movie.id, title: movie.title,
    poster: movie.poster || '', mediaType: movie.type || 'movie', season: movie.season, episode: movie.episode, addedAt: Date.now() };
  let origin;
  let handle;
  try {
    let source;
    let contentLength;
    if (input instanceof Blob) {
      const name = input.name || movie.title;
      record.type = videoFileType(name, input.type);
      if (!record.type || !input.size) throw new Error('Choose a non-empty MP4, WebM, MOV, MKV or OGV file.');
      record.name = name;
      contentLength = input.size;
      source = input.stream();
    } else {
      const link = directMovieURL(input);
      let response;
      try {
        response = await fetch(link, { credentials: 'omit', referrerPolicy: 'no-referrer', signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error('This host does not allow the file to be downloaded here. You can add the video file from your device.');
      }
      if (!response.ok || response.status === 206 || !response.body) {
        void response.body?.cancel().catch(() => {});
        throw new Error('The source did not return a complete video file.');
      }
      const finalURL = directMovieURL(response.url || link.href);
      record.type = videoFileType(finalURL.pathname, response.headers.get('content-type') || '');
      if (!record.type) {
        void response.body.cancel().catch(() => {});
        throw new Error('This link did not return a supported video file.');
      }
      record.name = fileNameOf(finalURL, movie.title || 'Downloaded movie', record.type);
      contentLength = Number(response.headers.get('content-length')) || expectedBytes;
      source = response.body;
    }

    record.title ||= record.name.replace(/\.[^.]+$/, '');
    origin = await directory().catch(() => null);
    handle = await origin?.getFileHandle(record.id, { create: true });
    let bytes = 0;
    const stream = source.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        progress?.(bytes, contentLength);
        controller.enqueue(chunk);
      }
    }));

    if (handle?.createWritable) {
      await stream.pipeTo(await handle.createWritable(), { signal });
      record.disk = true;
    } else {
      if (handle) await origin.removeEntry(record.id);
      // Older desktop webviews can keep a disk-backed IndexedDB blob.
      const reader = stream.getReader();
      const cancel = () => { void reader.cancel(signal.reason).catch(() => {}); };
      const parts = [];
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        while (!signal?.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          parts.push(value);
        }
        if (signal?.aborted) throw signal.reason;
        record.blob = new Blob(parts, { type: record.type });
      } finally {
        signal?.removeEventListener('abort', cancel);
        reader.releaseLock();
      }
    }
    if (!bytes) throw new Error('The video file was empty.');
    if (signal?.aborted) throw signal.reason;
    record.size = bytes;
    await transact('readwrite', store => store.add(record));
    return record;
  } catch (error) {
    if (handle) await origin.removeEntry(record.id).catch(() => {});
    throw error;
  }
}

export async function listMovieDownloads(account) {
  if (!account) return [];
  const items = await transact('readonly', store => store.index('account').getAll(account));
  return items.sort((a, b) => b.addedAt - a.addedAt).map(({ blob, ...metadata }) => metadata);
}

export async function readMovieDownload(account, id) {
  const item = await transact('readonly', store => store.get(id));
  if (!item || item.account !== account) throw new Error('This movie is unavailable on this device.');
  return item;
}

export async function movieDownloadFile(account, id) {
  const item = await readMovieDownload(account, id);
  const data = item.disk ? await (await (await directory()).getFileHandle(id)).getFile() : item.blob;
  return { ...item, file: data.type === item.type ? data : data.slice(0, data.size, item.type) };
}

export async function deleteMovieDownload(account, id) {
  const item = await readMovieDownload(account, id);
  if (item.disk) {
    try { await (await directory()).removeEntry(id); }
    catch (error) { if (error.name !== 'NotFoundError') throw error; }
  }
  await transact('readwrite', store => store.delete(id));
}
