/** Featured titles carousel */
import { heroSlides, currentHeroIndex, setCurrentHeroIndex, setHeroSlideInterval, userCollection } from './state.js';
import { HERO_SLIDE_DURATION, IMG_BASE } from './config.js';
import { openPlayer } from './player.js';
import { addTitleArtwork } from './title-art.js';
import { formatPlaybackTime } from './playback-progress.js';
import { escapeAttribute, escapeHtml } from './utils.js';
import { rankBadge } from './top-ten.js';
import { fireTV } from './fire-tv.js';

let transitionTimer = null;
const HERO_TRANSITION_MS = 400;
let artworkTimer = null;
let slideElements = [];
let dotElements = [];
let progressBar = null;
let heroSection = null;
let slidesContainer = null;
let reflection = null;
let timerStart = 0;
let timerId = null;
let personalSlides = [];
let heroOnScreen = true;
const backdropTints = new Map();
const preparedTitles = new WeakSet();
const fireArtwork = new WeakMap();
let pendingFireTimer = null;
let tintRequest = 0;

export function backdropTint(path) {
  if (!/^\/[\w-]+\.(?:jpg|png|webp)$/i.test(path || '')) return Promise.resolve(null);
  if (!backdropTints.has(path)) {
    if (backdropTints.size >= 24) backdropTints.delete(backdropTints.keys().next().value);
    backdropTints.set(path, new Promise(resolve => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onerror = () => resolve(null);
      image.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 12;
        canvas.height = 8;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) return resolve(null);
        try {
          const start = image.naturalHeight * 0.35;
          context.drawImage(image, 0, start, image.naturalWidth, image.naturalHeight - start, 0, 0, 12, 8);
          const { data } = context.getImageData(0, 0, 12, 8);
          const left = { channels: [0, 0, 0], total: 0 };
          const right = { channels: [0, 0, 0], total: 0 };
          for (let i = 0; i < data.length; i += 4) {
            const min = Math.min(data[i], data[i + 1], data[i + 2]);
            const max = Math.max(data[i], data[i + 1], data[i + 2]);
            const weight = Math.min(max, 155) * (0.25 + (max - min) / 255);
            const sample = (i / 4) % canvas.width < canvas.width / 2 ? left : right;
            sample.total += weight;
            for (let channel = 0; channel < 3; channel++) sample.channels[channel] += data[i + channel] * weight;
          }
          const rgb = ({ channels, total }) => total ? `rgb(${channels.map(channel => Math.round(channel / total)).join(' ')})` : '';
          resolve({ left: rgb(left), right: rgb(right) });
        } catch { resolve(null); }
      };
      image.src = IMG_BASE + (fireTV ? 'w300' : 'w780') + path;
    }));
  }
  return backdropTints.get(path);
}

function updateBackdropTint(item) {
  const request = ++tintRequest;
  const home = heroSection?.closest('.home-view');
  if (!home) return;
  const image = item ? backdropUrl(item, fireTV ? 'w780' : undefined) : '';
  reflection.style.backgroundImage = image ? `url('${image}')` : '';
  void backdropTint(item?.backdrop_path).then(colors => {
    if (request !== tintRequest) return;
    home.style.setProperty('--hero-art-color', colors?.left || colors?.right || '');
    home.style.setProperty('--hero-secondary-color', colors?.right || colors?.left || '');
  });
}

const displayedSlides = () => {
  const personalKeys = new Set(personalSlides.map(titleKey));
  const featured = [...new Map(heroSlides.filter(item => !personalKeys.has(titleKey(item)))
    .map(item => [titleKey(item), item])).values()];
  const [first, ...other] = personalSlides;
  if (!first) return featured;
  const gap = Math.min(2, Math.ceil(featured.length / 2));
  return [first, ...featured.slice(0, gap), ...other, ...featured.slice(gap)];
};

export function setPersonalHeroSlides(items) {
  const firstPersonalLoad = personalSlides.length === 0 && items.length > 0;
  personalSlides = items;
  renderHeroSlides(firstPersonalLoad);
}

export function initHero() {
  heroSection = document.getElementById('heroSection');
  slidesContainer = document.getElementById('heroSlides');
  progressBar = document.getElementById('heroProgressBar');
  reflection = document.getElementById('heroReflection');

  if (heroSection) {
    if (fireTV) {
      const observer = new IntersectionObserver(([entry]) => {
        const visible = entry.isIntersecting && entry.intersectionRatio >= .05;
        if (visible === heroOnScreen) return;
        heroOnScreen = visible;
        if (visible) resumeHero();
        else pauseHero();
      }, { threshold: .05 });
      observer.observe(heroSection);
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) pauseHero();
        else resumeHero();
      });
    } else {
      heroSection.addEventListener('focusin', event => {
        if (event.target.matches(':focus-visible')) pauseHero();
      });
      heroSection.addEventListener('focusout', event => {
        if (!heroSection.contains(event.relatedTarget)) requestAnimationFrame(resumeHero);
      });
    }
  }
  window.addEventListener('opencloud:player-opened', pauseHero);
  window.addEventListener('opencloud:player-closed', resumeHero);
}

export function renderHeroSlides(preferFirst = false) {
  if (!slidesContainer) return;
  const dotsContainer = document.getElementById('heroDots');
  if (!dotsContainer) return;

  const items = displayedSlides();
  const controls = heroSection?.querySelector('.hero-controls');
  if (controls) controls.hidden = items.length < 2;

  clearTimeout(transitionTimer);
  transitionTimer = null;
  clearTimeout(artworkTimer);
  const previousSlide = slideElements[currentHeroIndex];
  const restoreAction = fireTV && previousSlide?.contains(document.activeElement) ? document.activeElement : null;
  const previousKey = previousSlide?.dataset.titleKey;
  const currentIndex = preferFirst ? 0 : Math.max(0, items.findIndex(item => titleKey(item) === previousKey));
  const count = items.length;
  heroSection?.classList.toggle('has-slides', count > 0);
  if (count === 0) {
    stopHeroTimer();
    updateBackdropTint(null);
    slidesContainer.innerHTML = '';
    dotsContainer.innerHTML = '';
    return;
  }

  slidesContainer.innerHTML = items.map(buildSlideHtml).join('');
  slideElements = slidesContainer.querySelectorAll('.hero-slide');
  setCurrentHeroIndex(currentIndex);

  if (fireTV) dotsContainer.setAttribute('aria-hidden', 'true');
  dotsContainer.innerHTML = items.map((_, i) => fireTV
    ? '<span class="hero-dot"></span>'
    : `<button class="hero-dot" type="button" aria-label="Show featured title ${i + 1} of ${count}"></button>`
  ).join('');
  dotElements = dotsContainer.querySelectorAll('.hero-dot');
  updateSlideAccess(currentIndex);
  if (fireTV) {
    void prepareFireArtwork(currentIndex, 'high');
    warmNextFireSlide(currentIndex);
    if (restoreAction) focusHeroAction(slideElements[currentIndex], restoreAction);
  }

  if (!fireTV) dotElements.forEach((dot, index) => dot.addEventListener('click', () => goToSlide(index)));

  slideElements.forEach((slide, i) => {
    const item = items[i];

    if (!fireTV) addTitleArtwork(slide.querySelector('h1'), item.media_type || 'movie', item.id);
    const content = slide.querySelector('.hero-slide-content');
    if (content) {
      content.addEventListener('click', (e) => {
        if (e.target.closest('.hero-actions')) return;
        window.dispatchEvent(new CustomEvent('heroOpenModal', {
          detail: { id: item.id, type: item.media_type || 'movie' }
        }));
      });
    }

    const watchBtn = slide.querySelector('.hero-watch-btn');
    const colBtn = slide.querySelector('.hero-collection-btn');

    if (watchBtn) {
      watchBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openPlayer(item.id, item.media_type || 'movie', item.resume?.next?.season, item.resume?.next?.episode);
      });
    }
    if (colBtn) {
      colBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        try {
          if (userCollection.some(c => c.id === item.id && c.media_type === item.media_type)) return;
          window.dispatchEvent(new CustomEvent('heroAddToCollection', { detail: item }));
          colBtn.innerHTML = '<i class="fas fa-check"></i> In Collection';
          colBtn.disabled = true;
        } catch (err) {
          console.error('[Hero collection btn] Error:', err);
        }
      });
    }
  });

  startHeroTimer();
}

function titleKey(item) {
  return `${item.media_type || 'movie'}:${item.id}`;
}

function backdropUrl(item, size) {
  const physicalWidth = window.innerWidth * Math.max(1, window.devicePixelRatio || 1);
  const resolution = size || (fireTV || physicalWidth < 1100 ? 'w1280' : 'original');
  return /^\/[\w-]+\.(?:jpg|png|webp)$/i.test(item.backdrop_path || '')
    ? IMG_BASE + resolution + item.backdrop_path : '';
}

function prepareFireArtwork(index, priority = 'auto') {
  const slide = slideElements[index];
  const item = displayedSlides()[index];
  if (!slide || !item) return Promise.resolve(false);
  if (fireArtwork.has(slide)) return fireArtwork.get(slide);
  const src = backdropUrl(item);
  if (!src) return Promise.resolve(true);
  const image = new Image();
  image.className = 'hero-backdrop-image';
  image.alt = '';
  image.decoding = 'async';
  image.fetchPriority = priority;
  image.src = src;
  slide.querySelector('.hero-slide-backdrop').append(image);
  if (!preparedTitles.has(slide)) {
    preparedTitles.add(slide);
    addTitleArtwork(slide.querySelector('h1'), item.media_type || 'movie', item.id);
  }
  const ready = image.decode().then(() => {
    if (image.isConnected && !slide.classList.contains('is-active')) slide.classList.add('is-primed');
    return image.isConnected;
  }).catch(() => {
    image.remove();
    if (fireArtwork.get(slide) === ready) fireArtwork.delete(slide);
    return false;
  });
  fireArtwork.set(slide, ready);
  return ready;
}

function warmNextFireSlide(index) {
  const count = slideElements.length;
  if (count < 2) return;
  const next = (index + 1) % count;
  void prepareFireArtwork(next).then(ready => {
    if (ready && currentHeroIndex === index) void backdropTint(displayedSlides()[next]?.backdrop_path);
  });
}

function finishFireSlide(index) {
  clearTimeout(artworkTimer);
  // Give the compositor a chance to finish the fade before changing the page
  // wash or starting the next decode. The visible slide already has its art.
  artworkTimer = setTimeout(() => {
    const nextIndex = (index + 1) % slideElements.length;
    slideElements.forEach((slide, slot) => {
      if (slot === index || slot === nextIndex) return;
      slide.classList.remove('is-primed');
      slide.querySelector('.hero-backdrop-image')?.remove();
      fireArtwork.delete(slide);
    });
    updateBackdropTint(displayedSlides()[index]);
    if (heroOnScreen && !document.hidden) warmNextFireSlide(index);
  }, 750);
}

function focusHeroAction(slide, previous) {
  const collection = previous.matches('.hero-collection-btn') && slide.querySelector('.hero-collection-btn:not(:disabled)');
  const action = collection || slide.querySelector('.hero-watch-btn');
  action?.focus({ preventScroll: true });
}

function buildSlideHtml(item, index) {
  const backdrop = backdropUrl(item);
  const title = item.title || item.name;
  const overview = item.overview || '';
  const year = (item.release_date || item.first_air_date || '').slice(0, 4);
  const rating = item.omdbRating != null ? item.omdbRating.toFixed(1) : (item.vote_average != null ? item.vote_average.toFixed(1) : 'N/A');
  const typeLabel = item.media_type === 'tv' ? 'TV Series' : 'Movie';
  const resume = item.resume;
  const continueLabel = resume?.next.advanced && !resume.seconds ? 'Next episode' : 'Resume';
  const episode = resume?.type === 'tv' ? `S${resume.next.season} E${resume.next.episode}` : '';
  const time = resume?.seconds > 0 ? formatPlaybackTime(resume.seconds) : '';
  const detail = [episode, resume?.episodeName, time && `Resume at ${time}`].filter(Boolean).join(' · ');
  const progress = resume?.duration > 0 ? Math.min(100, Math.max(0, resume.seconds / resume.duration * 100)) : 0;
  const watchLabel = resume ? continueLabel : 'Watch now';
  const isInCollection = userCollection.some(c => c.id === item.id && c.media_type === item.media_type);
  const colBtnHtml = isInCollection
    ? `<button class="btn btn-secondary hero-collection-btn" data-index="${index}" disabled><i class="fas fa-check"></i> In Collection</button>`
    : `<button class="btn btn-secondary hero-collection-btn" data-index="${index}"><i class="fas fa-plus"></i> Add to Collection</button>`;

  return `
    <div class="hero-slide${resume ? ' hero-slide-resume' : ''}" data-title-key="${escapeHtml(titleKey(item))}">
      <div class="hero-slide-backdrop"${fireTV ? '' : ` style="background-image: url('${backdrop}')"`}></div>
      <div class="hero-slide-content">
        <div class="hero-info">
          <div class="hero-tags">
            <span class="hero-badge">${item.personalLabel || (resume ? 'Continue' : typeLabel)}</span>
            <span class="opencloud-rank">${rankBadge(titleKey(item))}</span>
          </div>
          <h1><span class="title-text-fallback">${escapeHtml(title ?? '')}</span></h1>
          ${detail ? `<div class="hero-resume-detail">${escapeHtml(detail)}</div>` : ''}
          ${overview ? `<p>${escapeHtml(overview)}</p>` : ''}
          <div class="hero-meta">
            <span>${year || ''}</span>
            <span class="hero-rating"><i class="fas fa-star"></i> ${rating}</span>
          </div>
          <div class="hero-actions">
            <button class="btn btn-primary hero-watch-btn" data-index="${index}" aria-label="${escapeAttribute(`${watchLabel} ${title || ''}${episode ? ', ' + episode : ''}`)}"><i class="fas fa-play" aria-hidden="true"></i> ${watchLabel}</button>
            ${colBtnHtml}
          </div>
          ${progress > 0 ? `<div class="hero-resume-progress" aria-label="${Math.floor(progress)} percent watched" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(progress)}"><span style="width:${progress}%"></span></div>` : ''}
        </div>
      </div>
    </div>`;
}

function startHeroTimer() {
  stopHeroTimer();
  if (displayedSlides().length < 2 || document.body.classList.contains('player-active') ||
      (fireTV && (!heroOnScreen || document.hidden)) ||
      (!fireTV && heroSection?.matches(':has(:focus-visible)'))) return;
  timerStart = Date.now();
  if (progressBar) {
    progressBar.style.transition = 'none';
    progressBar.style.transform = 'scaleX(0)';
    progressBar.offsetHeight;
    progressBar.style.transition = `transform ${HERO_SLIDE_DURATION}ms linear`;
    progressBar.style.transform = 'scaleX(1)';
  }
  timerId = setInterval(nextHeroSlide, HERO_SLIDE_DURATION);
  setHeroSlideInterval(timerId);
}

function stopHeroTimer() {
  if (timerId) {
    clearInterval(timerId);
    timerId = null;
    setHeroSlideInterval(null);
  }
  if (progressBar) {
    progressBar.style.transition = 'none';
    const elapsed = timerStart ? Date.now() - timerStart : 0;
    const fraction = Math.min(1, elapsed / HERO_SLIDE_DURATION);
    progressBar.style.transform = `scaleX(${fraction})`;
  }
}

export function pauseHero() {
  stopHeroTimer();
}

export function resumeHero() {
  if (displayedSlides().length > 0) {
    if (fireTV && heroOnScreen && !document.hidden) warmNextFireSlide(currentHeroIndex);
    startHeroTimer();
  }
}

export async function nextHeroSlide() {
  const count = slideElements.length;
  if (count < 2) return;
  if (!fireTV) {
    goToSlide((currentHeroIndex + 1) % count);
    return;
  }
  const activeTimer = timerId;
  if (!activeTimer || activeTimer === pendingFireTimer) return;
  pendingFireTimer = activeTimer;
  try {
    for (let step = 1; step < count; step++) {
      const index = (currentHeroIndex + step) % count;
      const ready = await prepareFireArtwork(index);
      if (timerId !== activeTimer) return;
      if (ready) {
        goToSlide(index);
        return;
      }
    }
  } finally {
    if (pendingFireTimer === activeTimer) pendingFireTimer = null;
  }
}

function goToSlide(index) {
  if (!slideElements[index] || index === currentHeroIndex) return;

  clearTimeout(transitionTimer);
  slideElements.forEach(slide => slide.classList.remove('is-entering', 'is-leaving'));
  const previous = slideElements[currentHeroIndex];
  const next = slideElements[index];
  const oldFocus = document.activeElement;
  next.classList.remove('is-primed');
  updateSlideAccess(index, !fireTV);
  if (previous?.contains(oldFocus)) {
    if (fireTV) focusHeroAction(next, oldFocus);
    else dotElements[index]?.focus({ preventScroll: true });
  }
  setCurrentHeroIndex(index);

  if (previous && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    previous.classList.add('is-leaving');
    next.classList.add('is-entering');
    transitionTimer = setTimeout(() => {
      previous.classList.remove('is-leaving');
      next.classList.remove('is-entering');
      transitionTimer = null;
      if (fireTV) finishFireSlide(index);
    }, HERO_TRANSITION_MS);
  } else if (fireTV) finishFireSlide(index);
  startHeroTimer();
}

function updateSlideAccess(activeIndex, refreshTint = true) {
  if (refreshTint) updateBackdropTint(displayedSlides()[activeIndex]);
  slideElements.forEach((slide, i) => {
    const active = i === activeIndex;
    slide.classList.toggle('is-active', active);
    slide.setAttribute('aria-hidden', String(!active));
    slide.querySelectorAll('button').forEach(button => {
      button.tabIndex = active ? 0 : -1;
    });
  });
  dotElements.forEach((dot, i) => {
    dot.classList.toggle('active', i === activeIndex);
    if (!fireTV) dot.setAttribute('aria-pressed', String(i === activeIndex));
  });
}
