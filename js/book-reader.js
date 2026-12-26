import { flipPage, snapshotPage } from './page-turn.js';
import { recordPages, swipeDirection, pdfPageWidth, pageMetrics, pdfSpread } from './reader-layout.js';
import pdfModule from 'pdfjs-dist/legacy/build/pdf.min.mjs?url';
import pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { parseEpub } from './epub-reader.js';

export const epubReaderLimit = 128 * 1024 * 1024;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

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
    if (size > epubReaderLimit || length > epubReaderLimit) {
      await reader.cancel();
      throw new Error('Book is too large');
    }
    parts.push(value);
    if (length) notice.textContent = 'Opening book · ' + Math.round(size * 100 / length) + '%';
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

export function openReader({ title, type, url, key, cover, work }) {
  const dialog = document.getElementById('bookReader');
  const get = name => dialog.querySelector('#reader' + name);
  const viewport = get('Viewport');
  const notice = get('Notice');
  const number = get('Number');
  const progress = get('Progress');
  const previous = get('Previous');
  const next = get('Next');
  const size = get('Size');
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
  let seen = recordPages(saved?.seen, []);
  const alternate = new URL(url, location.href).searchParams.get('alternate');
  const options = get('Options');
  const settings = get('Settings');
  const header = dialog.querySelector('header');
  const footer = dialog.querySelector('footer');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const preferenceKey = key.split('_/api/books/')[0] + '_preferences_' + type;
  const preferences = { theme: 'night', layout: 'book', font: 'serif', spacing: 'normal', motion: 'slide', scans: 'auto' };
  let stored;
  try { stored = JSON.parse(localStorage.getItem(preferenceKey)); } catch { /* Optional storage. */ }
  if (!isPdf && !saved?.zoom && Number.isFinite(stored?.textZoom)) zoom = clamp(stored.textZoom, .7, 2);
  const groups = [...options.querySelectorAll('fieldset')];
  for (const group of groups) {
    const name = group.dataset.pref;
    const value = stored?.[name] ?? saved?.[name];
    if ([...group.querySelectorAll('button')].some(button => button.dataset.value === value)) preferences[name] = value;
    group.hidden = name === 'scans' || isPdf && (name === 'font' || name === 'spacing');
  }
  const layoutButtons = options.querySelector('[data-pref="layout"]').querySelectorAll('button');
  layoutButtons[1].textContent = isPdf ? 'Fit page' : 'Fit screen';
  layoutButtons[2].textContent = isPdf ? 'Fit width' : 'Scroll';
  size.max = isPdf ? 300 : 40;
  size.min = isPdf ? 70 : 14;
  size.step = isPdf ? 10 : 1;
  size.value = Math.round(zoom * (isPdf ? 100 : 20));
  get('ScaleLabel').textContent = isPdf ? 'Zoom' : 'Text size';
  get('Title').textContent = title;
  dialog.classList.toggle('illustrated', /\b(?:graphic novels?|comics?|manga)\b/i.test(title));
  get('Info').textContent = type.toUpperCase();
  get('Unit').textContent = isPdf ? 'Page' : 'Section';
  get('Count').textContent = '';
  get('Zoom').textContent = size.value + (isPdf ? '%' : ' px');
  notice.textContent = 'Opening book…';
  viewport.replaceChildren();
  viewport.classList.toggle('pdf-view', isPdf);
  viewport.classList.remove('pdf-pannable');
  footer.hidden = true;
  smaller.disabled = larger.disabled = true;
  let scrollPosition = 0, leaf = 0, pages = 1, stride = 0;
  let turnAnimation, gesture, ignoreTapUntil = 0;
  const wide = matchMedia('(min-width: 1080px) and (min-height: 620px)');
  const facing = () => isPdf && wide.matches && preferences.layout === 'book';
  const spread = () => pdfSpread(current, count, facing());
  const paged = () => !isPdf && preferences.layout !== 'scroll';
  function applySettings() {
    Object.assign(dialog.dataset, preferences);
    for (const group of groups) {
      for (const button of group.querySelectorAll('button')) {
        button.setAttribute('aria-pressed', String(button.dataset.value === preferences[group.dataset.pref]));
      }
    }
    try { localStorage.setItem(preferenceKey, JSON.stringify({ ...preferences, ...(!isPdf && { textZoom: zoom }) })); } catch { /* Optional storage. */ }
  }
  function showOptions(open) {
    options.hidden = !open;
    settings.setAttribute('aria-expanded', String(open));
    if (open) get('Dismiss').focus({ preventScroll: true });
    else viewport.focus({ preventScroll: true });
  }
  function showControls(show) {
    dialog.classList.toggle('reader-quiet', !show);
    header.inert = footer.inert = !show;
    if (!show) showOptions(false);
  }
  applySettings();
  options.hidden = true;
  settings.setAttribute('aria-expanded', 'false');
  showControls(true);
  dialog.showModal();
  viewport.focus({ preventScroll: true });

  function fraction() {
    if (paged()) return scrollPosition;
    if (viewport.clientHeight) {
      scrollPosition = clamp(viewport.scrollTop / Math.max(1, viewport.scrollHeight - viewport.clientHeight), 0, 1);
    }
    return scrollPosition;
  }
  function trackPage() {
    if (!ready || seen.length >= 10) return;
    if (isPdf) {
      const { start, end } = spread();
      seen = recordPages(seen, [start, end]);
      return;
    }
    const columns = paged() && wide.matches && preferences.layout === 'book' ? 2 : 1;
    const index = paged() ? leaf * columns : Math.round(viewport.scrollTop / Math.max(1, viewport.clientHeight));
    const positions = [current + ':' + index];
    if (columns === 2 && (leaf + 1 < pages || hasRightColumn())) positions.push(current + ':' + (index + 1));
    seen = recordPages(seen, positions);
  }
  function hasRightColumn() {
    const article = viewport.querySelector('article');
    if (!article) return false;
    const range = document.createRange();
    range.selectNodeContents(article);
    const middle = viewport.getBoundingClientRect().left + viewport.clientWidth / 2;
    return [...range.getClientRects()].some(rect => rect.left > middle && rect.left < middle + viewport.clientWidth / 2);
  }
  function save() {
    if (!ready) return;
    try {
      const scroll = fraction();
      const percent = 100 * (isPdf ? spread().end : current - 1 + (paged() ? (leaf + 1) / pages : scroll)) / count;
      localStorage.setItem(key, JSON.stringify({ page: current, scroll, zoom, theme: preferences.theme,
        seen, title, work, cover, alternate, percent, time: Date.now(), leaf: paged() ? leaf + 1 : undefined }));
    } catch { /* Reading works without local storage. */ }
  }
  function controls() {
    previous.disabled = current === 1 && !leaf;
    next.disabled = spread().end === count && leaf >= pages - 1;
    larger.disabled = zoom >= (isPdf ? 3 : 2);
    smaller.disabled = zoom <= 0.7;
    number.max = progress.max = String(count);
    number.value = progress.value = String(current);
    get('Count').textContent = 'of ' + count;
    size.value = Math.round(zoom * (isPdf ? 100 : 20));
    get('Zoom').textContent = size.value + (isPdf ? '%' : ' px');
    get('Info').textContent = type.toUpperCase() + ' · ' + (paged() ? 'Page ' + (leaf + 1) + ' of ' + pages : get('Zoom').textContent);
    if (facing() && spread().start !== spread().end) {
      get('Info').textContent = 'PDF · Pages ' + spread().start + '–' + spread().end;
    }
    footer.hidden = false;
  }
  function snapshot(direction) {
    turnAnimation?.cancel();
    if (direction && preferences.motion === 'turn' && !reduceMotion.matches && viewport.firstElementChild) {
      return snapshotPage(viewport);
    }
  }
  function animate(direction, old) {
    turnAnimation?.cancel();
    if (!direction || preferences.motion === 'none' || reduceMotion.matches) return;
    if (preferences.motion === 'turn') {
      if (old) turnAnimation = flipPage(viewport, old, direction, wide.matches && preferences.layout === 'book');
      return;
    }
    const slide = preferences.motion === 'slide';
    const distance = Math.min(viewport.clientWidth * .16, 120) * direction;
    turnAnimation = viewport.firstElementChild?.animate([
      { opacity: slide ? .35 : 0, transform: slide ? 'translateX(' + distance + 'px)' : 'none' },
      { opacity: 1, transform: 'none' }
    ], { duration: slide ? 245 : 180, easing: 'cubic-bezier(.2,.7,.2,1)' });
  }
  function goToLeaf(index) {
    leaf = clamp(index, 0, pages - 1);
    viewport.firstElementChild.scrollLeft = Math.round(leaf * stride);
    scrollPosition = pages > 1 ? leaf / (pages - 1) : 0;
    controls();
  }
  function turn(direction) {
    if (!count) return;
    if (paged() && ready && leaf + direction >= 0 && leaf + direction < pages) {
      const old = snapshot(direction);
      goToLeaf(leaf + direction);
      trackPage();
      save();
      animate(direction, old);
      return;
    }
    const destination = direction < 0 ? spread().previous : spread().next;
    if (destination < 1 || destination > count) return;
    void display(destination, paged() && direction < 0 ? 1 : 0, '', direction);
  }
  async function display(page, scroll = 0, anchor = '', direction = 0, track = true) {
    if (!count || signal.aborted) return;
    const old = snapshot(direction);
    const run = ++revision;
    viewport.setAttribute('aria-busy', 'true');
    rendering?.cancel();
    turnAnimation?.cancel();
    ready = false;
    leaf = 0;
    pages = 1;
    current = clamp(Math.round(page) || 1, 1, count);
    controls();
    notice.textContent = isPdf && !viewport.childElementCount ? 'Rendering page…' : '';
    try {
      if (isPdf) {
        const { start, end } = spread();
        const viewBox = document.createElement('div');
        viewBox.className = 'reader-pdf-pages';
        const style = getComputedStyle(viewport);
        const availableWidth = viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const availableHeight = viewport.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
        for (let index = start; index <= end; index++) {
          const sheet = await pdf.getPage(index);
          if (signal.aborted || run !== revision) return;
          const base = sheet.getViewport({ scale: 1 });
          const width = pdfPageWidth(facing() ? (availableWidth - 4) / 2 : availableWidth,
            availableHeight, base.width / base.height, preferences.layout, zoom);
          const density = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(12000000 * base.width / base.height) / width);
          const view = sheet.getViewport({ scale: width * density / base.width });
          const canvas = document.createElement('canvas');
          canvas.width = Math.ceil(view.width);
          canvas.height = Math.ceil(view.height);
          canvas.style.width = width + 'px';
          canvas.setAttribute('aria-label', 'Page ' + index);
          rendering = sheet.render({ canvas, viewport: view });
          await rendering.promise;
          if (signal.aborted || run !== revision) return;
          viewBox.append(canvas);
          sheet.cleanup();
        }
        viewport.replaceChildren(viewBox);
        viewport.classList.toggle('pdf-pannable', viewBox.offsetWidth > availableWidth + 1);
      } else {
        const { article, anchors, scanPage } = epub.section(current - 1, (n, id) => display(n, 0, id, Math.sign(n - current)));
        article.style.fontSize = (zoom * 20) + 'px';
        const surface = document.createElement('div');
        surface.className = 'reader-surface';
        surface.append(article);
        viewport.replaceChildren(surface);
        const images = [...article.querySelectorAll('img')];
        if (images.length) await Promise.allSettled(images.map(img => img.decode()));
        if (signal.aborted || run !== revision) return;
        const image = images[0];
        const fullImage = scanPage && preferences.scans === 'auto' && images.length === 1 &&
          image.naturalHeight >= 500 && image.naturalHeight >= image.naturalWidth * 1.1;
        const target = anchor && anchors.get(anchor);
        if (fullImage) {
          article.replaceChildren(image);
          article.className = 'scan-page';
          goToLeaf(0);
        } else if (paged()) {
          const gap = parseFloat(getComputedStyle(article).columnGap);
          const width = surface.getBoundingClientRect().width;
          ({ pages, stride } = pageMetrics(width, surface.scrollWidth, gap));
          if (pages > 1 && surface.scrollWidth < (pages - 1) * stride + width - 1) {
            // Let the final left-hand column sit on its own when a spread is incomplete.
            const end = document.createElement('span');
            end.style.cssText = 'position:absolute;top:0;width:1px;height:1px;left:' + ((pages - 1) * stride + width - 1) + 'px';
            surface.append(end);
          }
          const position = target ? Math.floor((target.getBoundingClientRect().left - article.getBoundingClientRect().left + gap / 2) / stride)
            : Math.round(scroll * (pages - 1));
          goToLeaf(position);
        } else if (target) target.scrollIntoView({ block: 'start' });
        else anchor = '';
      }
      if (!anchor) viewport.scrollTop = paged() ? 0 : scroll * Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      viewport.scrollLeft = 0;
      notice.textContent = '';
      ready = true;
      if (track) trackPage();
      animate(direction, old);
      save();
    } catch {
      if (signal.aborted || run !== revision) return;
      viewport.replaceChildren();
      notice.textContent = 'This page couldn’t be displayed. Try the next page or another format.';
    } finally {
      if (run === revision && !signal.aborted) viewport.removeAttribute('aria-busy');
    }
  }
  function resize(step) {
    if (!count) return;
    zoom = clamp(Math.round((zoom + step) * 20) / 20, 0.7, isPdf ? 3 : 2);
    applySettings();
    void display(current, fraction(), '', 0, false);
  }
  function on(element, event, listener) { element.addEventListener(event, listener, { signal }); }
  function turnButton(event) {
    if (event.detail) viewport.focus({ preventScroll: true });
    turn(event.currentTarget === next ? 1 : -1);
  }
  on(previous, 'click', turnButton);
  on(next, 'click', turnButton);
  on(size, 'input', () => {
    get('Zoom').textContent = size.value + (isPdf ? '%' : ' px');
  });
  on(size, 'change', () => resize(size.valueAsNumber / (isPdf ? 100 : 20) - zoom));
  on(larger, 'click', () => resize(isPdf ? 0.2 : 0.1));
  on(smaller, 'click', () => resize(isPdf ? -0.2 : -0.1));
  on(settings, 'click', () => showOptions(options.hidden));
  on(get('Dismiss'), 'click', () => showOptions(false));
  on(options, 'click', event => {
    const button = event.target.closest('button[data-value]');
    if (!button) return;
    const name = button.closest('fieldset').dataset.pref;
    if (preferences[name] === button.dataset.value) return;
    const position = fraction();
    preferences[name] = button.dataset.value;
    if (name === 'layout' && isPdf) zoom = 1;
    applySettings();
    if (name === 'motion' || name === 'theme') save();
    else void display(current, position, '', 0, false);
  });
  on(number, 'change', () => display(number.valueAsNumber));
  on(number, 'keydown', event => { if (event.key === 'Enter') viewport.focus(); });
  on(progress, 'input', () => { number.value = progress.value; });
  on(progress, 'change', () => display(progress.valueAsNumber));
  on(progress, 'pointerup', () => viewport.focus({ preventScroll: true }));
  on(viewport, 'click', event => {
    if (!options.hidden) { showOptions(false); return; }
    if (performance.now() < ignoreTapUntil || event.target.closest('a') || !window.getSelection()?.isCollapsed) return;
    showControls(dialog.classList.contains('reader-quiet'));
  });
  on(viewport, 'touchstart', event => {
    gesture = null;
    if (!options.hidden || event.touches.length !== 1 || viewport.classList.contains('pdf-pannable')) return;
    const touch = event.touches[0];
    gesture = { x: touch.clientX, y: touch.clientY, time: performance.now() };
  });
  on(viewport, 'touchcancel', () => { gesture = null; });
  on(viewport, 'touchend', event => {
    if (!gesture) return;
    const touch = event.changedTouches[0];
    const direction = swipeDirection(touch.clientX - gesture.x, touch.clientY - gesture.y,
      viewport.clientWidth, performance.now() - gesture.time);
    gesture = null;
    if (!direction || !window.getSelection()?.isCollapsed) return;
    ignoreTapUntil = performance.now() + 350;
    turn(direction);
  });
  on(dialog, 'keydown', event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'Escape' && !options.hidden) {
      event.preventDefault();
      event.stopPropagation();
      showOptions(false);
      return;
    }
    if (event.key === 'Tab') showControls(true);
    if (event.target.matches('input,select,textarea') || !options.hidden) return;
    if (event.key === ' ' && !event.target.closest('button,a')) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) showControls(dialog.classList.contains('reader-quiet'));
      return;
    }
    const move = { ArrowLeft: -1, ArrowRight: 1, PageUp: -1, PageDown: 1 }[event.key];
    if (move) {
      event.preventDefault();
      event.stopPropagation();
      turn(move);
    }
  });
  on(viewport, 'scroll', () => {
    if (!ready) return;
    fraction();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!isPdf && !paged()) trackPage();
      save();
    }, 180);
  });
  on(window, 'pagehide', save);
  on(window, 'resize', () => {
    clearTimeout(resizeTimer);
    if (isPdf || paged()) resizeTimer = setTimeout(() => resize(0), 160);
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
      options.querySelector('[data-pref="scans"]').hidden = !epub.scan;
    }
    await display(Number(saved?.page) || 1, Number(saved?.scroll) || 0);
  }

  const closed = new Promise(resolve => dialog.addEventListener('close', () => {
    if (ready && !isPdf && !paged()) trackPage();
    save();
    controller.abort();
    clearTimeout(resizeTimer);
    clearTimeout(saveTimer);
    rendering?.cancel();
    turnAnimation?.cancel();
    void task?.destroy().catch(() => {});
    epub?.release();
    viewport.removeAttribute('aria-busy');
    viewport.replaceChildren();
    if (seen.length >= 10) window.dispatchEvent(new Event('opencloud:progress-refreshed'));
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
