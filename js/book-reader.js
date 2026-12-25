import pdfModule from 'pdfjs-dist/legacy/build/pdf.min.mjs?url';
import pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { parseEpub } from './epub-reader.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const limit = 128 * 1024 * 1024;

async function readBytes(url, signal, notice) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('Download failed');
  const length = Number(response.headers.get('Content-Length'));
  const reader = response.body.getReader();
  const parts = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit || length > limit) {
      await reader.cancel();
      throw new Error('Book is too large');
    }
    parts.push(value);
    if (length) notice.textContent = 'Opening book · ' + Math.round(size * 100 / length) + '%';
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

export function openReader({ title, type, url, key }) {
  const dialog = document.getElementById('bookReader');
  const get = name => dialog.querySelector('#reader' + name);
  const viewport = get('Viewport');
  const notice = get('Notice');
  const number = get('Number');
  const progress = get('Progress');
  const previous = get('Previous');
  const next = get('Next');
  const larger = get('Larger');
  const smaller = get('Smaller');
  const isPdf = type === 'pdf';
  const controller = new AbortController();
  const { signal } = controller;
  let pdf, task, epub, rendering, resizeTimer, saveTimer;
  let count = 0, current = 1, revision = 0, ready = false;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch { /* Storage is optional. */ }
  let zoom = clamp(Number(saved?.zoom) || 1, 0.7, isPdf ? 3 : 2);
  const themes = ['night', 'paper', 'sepia'];
  dialog.dataset.theme = themes.includes(saved?.theme) ? saved.theme : 'night';
  get('Title').textContent = title;
  get('Info').textContent = type.toUpperCase();
  get('Unit').textContent = isPdf ? 'Page' : 'Section';
  get('Count').textContent = '';
  notice.textContent = 'Opening book…';
  viewport.replaceChildren();
  viewport.classList.toggle('pdf-view', isPdf);
  dialog.querySelector('footer').hidden = true;
  smaller.disabled = larger.disabled = true;
  dialog.showModal();
  viewport.focus({ preventScroll: true });

  let scrollPosition = 0;
  function fraction() {
    // A closed native dialog has zero layout dimensions. Keep the last visible position.
    if (viewport.clientHeight) {
      scrollPosition = clamp(viewport.scrollTop / Math.max(1, viewport.scrollHeight - viewport.clientHeight), 0, 1);
    }
    return scrollPosition;
  }
  function save() {
    if (!ready) return;
    try {
      localStorage.setItem(key, JSON.stringify({ page: current, scroll: fraction(), zoom, theme: dialog.dataset.theme }));
    } catch { /* Reading works without local storage. */ }
  }
  function controls() {
    previous.disabled = current === 1;
    next.disabled = current === count;
    larger.disabled = zoom >= (isPdf ? 3 : 2);
    smaller.disabled = zoom <= 0.7;
    number.max = progress.max = String(count);
    number.value = progress.value = String(current);
    get('Count').textContent = 'of ' + count;
    get('Info').textContent = type.toUpperCase() + ' · ' + Math.round(zoom * 100) + '%';
    dialog.querySelector('footer').hidden = false;
  }
  async function display(page, scroll = 0, anchor = '') {
    if (!count || signal.aborted) return;
    const run = ++revision;
    rendering?.cancel();
    ready = false;
    current = clamp(Math.round(page) || 1, 1, count);
    controls();
    notice.textContent = isPdf ? 'Rendering page…' : '';
    try {
      if (isPdf) {
        const sheet = await pdf.getPage(current);
        if (signal.aborted || run !== revision) return;
        const base = sheet.getViewport({ scale: 1 });
        const width = Math.min(940, viewport.clientWidth - 28) * zoom;
        const density = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(12000000 * base.width / base.height) / width);
        const view = sheet.getViewport({ scale: width * density / base.width });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(view.width);
        canvas.height = Math.ceil(view.height);
        canvas.style.width = width + 'px';
        canvas.setAttribute('aria-label', 'Page ' + current);
        rendering = sheet.render({ canvas, viewport: view });
        await rendering.promise;
        if (signal.aborted || run !== revision) return;
        viewport.replaceChildren(canvas);
        sheet.cleanup();
      } else {
        const { article, anchors } = epub.section(current - 1, (n, id) => display(n, 0, id));
        article.style.fontSize = (zoom * 20) + 'px';
        viewport.replaceChildren(article);
        if (anchor && anchors.has(anchor)) anchors.get(anchor).scrollIntoView();
        else anchor = '';
      }
      if (!anchor) viewport.scrollTop = scroll * Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      viewport.scrollLeft = 0;
      notice.textContent = '';
      ready = true;
      save();
    } catch {
      if (signal.aborted || run !== revision) return;
      viewport.replaceChildren();
      notice.textContent = 'This page couldn’t be displayed. Try the next page or another format.';
    }
  }
  function resize(step) {
    if (!count) return;
    zoom = clamp(Math.round((zoom + step) * 10) / 10, 0.7, isPdf ? 3 : 2);
    void display(current, fraction());
  }
  function on(element, event, listener) { element.addEventListener(event, listener, { signal }); }
  on(previous, 'click', () => display(current - 1));
  on(next, 'click', () => display(current + 1));
  on(larger, 'click', () => resize(isPdf ? 0.2 : 0.1));
  on(smaller, 'click', () => resize(isPdf ? -0.2 : -0.1));
  on(get('Theme'), 'click', () => {
    dialog.dataset.theme = themes[(themes.indexOf(dialog.dataset.theme) + 1) % themes.length];
    save();
  });
  on(number, 'change', () => display(number.valueAsNumber));
  on(number, 'keydown', event => { if (event.key === 'Enter') number.blur(); });
  on(progress, 'input', () => { number.value = progress.value; });
  on(progress, 'change', () => display(progress.valueAsNumber));
  on(dialog, 'keydown', event => {
    if (event.target.matches('input') || event.altKey || event.metaKey || event.ctrlKey) return;
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (move) {
      event.preventDefault();
      event.stopPropagation();
      if (current + move >= 1 && current + move <= count) void display(current + move);
    }
  });
  on(viewport, 'scroll', () => {
    if (!ready) return;
    fraction();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 180);
  });
  on(window, 'pagehide', save);
  on(window, 'resize', () => {
    clearTimeout(resizeTimer);
    if (isPdf) resizeTimer = setTimeout(() => resize(0), 160);
  });

  async function load() {
    if (isPdf) {
      const lib = await import(/* @vite-ignore */ pdfModule);
      if (signal.aborted) return;
      lib.GlobalWorkerOptions.workerSrc = pdfWorker;
      const root = import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : '/pdf-resources/';
      task = lib.getDocument({ url, isEvalSupported: false, cMapUrl: root + 'cmaps/',
        standardFontDataUrl: root + 'standard_fonts/', wasmUrl: root + 'wasm/' });
      task.onProgress = ({ loaded, total }) => {
        if (!signal.aborted && !count && total) notice.textContent = 'Opening PDF · ' + Math.min(100, Math.round(100 * loaded / total)) + '%';
      };
      pdf = await task.promise;
      count = pdf.numPages;
    } else {
      const bytes = await readBytes(url, signal, notice);
      if (signal.aborted) return;
      epub = parseEpub(bytes);
      count = epub.count;
    }
    await display(Number(saved?.page) || 1, Number(saved?.scroll) || 0);
  }

  const closed = new Promise(resolve => dialog.addEventListener('close', () => {
    save();
    controller.abort();
    clearTimeout(resizeTimer);
    clearTimeout(saveTimer);
    rendering?.cancel();
    void task?.destroy().catch(() => {});
    epub?.release();
    viewport.replaceChildren();
    resolve();
  }, { once: true }));
  load().catch(error => {
    if (signal.aborted) return;
    notice.textContent = error.message === 'Book is too large'
      ? 'This EPUB is too large to open here. Go back to download it.'
      : 'Couldn’t open this ' + type.toUpperCase() + '. Go back to try another format or download the book.';
  });
  return closed;
}
