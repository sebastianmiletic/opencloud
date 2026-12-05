import { fetchWithAuth } from './api.js';
import { getCurrentAuthUser } from './auth.js';
import { BASE_URL, IMG_BASE } from './config.js';
import { recommendationProfile, recommendationsForSeed } from './recommendations.js';
import { getWatchProgress } from './storage.js';
import { getWatchSessions } from './supabase.js';
import { openItemModal } from './ui.js';
import { aggregateStats, localDayKey, sessionsInViewingRange } from './watch-stats.js';

const byId = id => document.getElementById(id);
const compactDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
let refreshId = 0;
let sessionsRequest;

export function initViewingStats() {
  byId('statsRetry').onclick = () => void renderViewingStats();
  const range = byId('statsRange');
  for (const button of range.querySelectorAll('button')) {
    button.onclick = () => {
      if (button.getAttribute('aria-pressed') === 'true') return;
      range.querySelector('[aria-pressed="true"]').setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-pressed', 'true');
      void renderViewingStats({ reuse: true });
    };
  }
}

function elapsed(seconds) {
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return minutes ? `${minutes}m` : `${Math.round(seconds)}s`;
}

function dayCount(days) {
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

function renderCalendar(daily, days, now) {
  const calendar = byId('statsHeatmap');
  const dateLabels = byId('statsCalendarDates');
  const start = new Date(now);
  start.setDate(start.getDate() - days + 1);
  calendar.style.setProperty('--stats-days-per-row', days === 7 ? 7 : 15);
  const cells = [];
  for (const date = new Date(start); localDayKey(date) <= localDayKey(now); date.setDate(date.getDate() + 1)) {
    const time = daily[localDayKey(date)] || 0;
    const level = time >= 7200 ? 4 : time >= 3600 ? 3 : time >= 1800 ? 2 : time > 0 ? 1 : 0;
    const cell = document.createElement('div');
    cell.className = `heatmap-cell level-${level}`;
    cell.title = `${fullDate.format(date)} · ${time ? elapsed(time) : 'No playback'}`;
    cells.push(cell);
  }
  calendar.replaceChildren(...cells);
  calendar.setAttribute('aria-label', cells.filter(cell => !cell.classList.contains('level-0'))
    .map(cell => cell.title).join(', '));
  dateLabels.replaceChildren(...[start, now].map(date => {
    const label = document.createElement('span');
    label.textContent = compactDate.format(date);
    return label;
  }));
}

function titleButton(label, className, id, type) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.setAttribute('aria-label', `Open ${label}`);
  button.onclick = () => {
    byId('settingsClose').click();
    void openItemModal(id, type);
  };
  return button;
}

function renderTopTitles(titles) {
  byId('statsTopEmpty').hidden = titles.length > 0;
  byId('statsTopTitles').replaceChildren(...titles.map(item => {
    const label = item.title;
    const row = document.createElement('li');
    const button = titleButton(label, 'stats-title-button', item.id, item.type);
    const title = document.createElement('span');
    title.textContent = label;
    const time = document.createElement('small');
    time.textContent = elapsed(item.seconds);
    button.append(title, time);
    row.append(button);
    return row;
  }));
}

async function renderPicks(sessions, current) {
  const panel = byId('statsPicks');
  const status = byId('statsPicksStatus');
  const cards = byId('statsPickCards');
  const { seeds, excluded } = recommendationProfile(sessions, getWatchProgress());
  if (!seeds.length) return;
  panel.hidden = false;
  status.textContent = 'Finding picks from your viewing history…';
  try {
    for (const seed of seeds.slice(0, 2)) {
      const { title, items } = await recommendationsForSeed(fetchWithAuth, BASE_URL, seed, excluded, current);
      if (!current()) return;
      if (!items.length) continue;
      status.textContent = title ? `Because you watched ${title}` : 'Based on your viewing history';
      cards.replaceChildren(...items.slice(0, 3).map(item => {
        const label = item.title || item.name;
        const button = titleButton(label, 'stats-pick', item.id, item.media_type);
        const imagePath = item.backdrop_path || item.poster_path;
        if (/^\/[\w-]+\.(jpg|png|webp)$/i.test(imagePath || '')) {
          const image = document.createElement('img');
          image.src = `${IMG_BASE}w500${imagePath}`;
          image.alt = '';
          image.loading = 'lazy';
          image.onerror = () => image.remove();
          button.append(image);
        }
        const caption = document.createElement('span');
        caption.textContent = label;
        button.append(caption);
        return button;
      }));
      return;
    }
  } catch {
    if (!current()) return;
  }
  status.textContent = 'No close matches available yet.';
}

export async function renderViewingStats({ reuse = false } = {}) {
  const run = ++refreshId;
  const account = getCurrentAuthUser()?.id;
  const current = () => run === refreshId && account === getCurrentAuthUser()?.id &&
    !byId('settingsModal').classList.contains('hidden') && !byId('statsDashboard').closest('[data-panel]').classList.contains('hidden');
  const days = Number(byId('statsRange').querySelector('[aria-pressed="true"]').dataset.days);
  const dashboard = byId('statsDashboard');
  const status = byId('statsStatus');
  status.textContent = 'Loading viewing activity…';
  dashboard.setAttribute('aria-busy', 'true');
  byId('statsContent').hidden = true;
  byId('statsPicks').hidden = true;
  byId('statsPickCards').replaceChildren();
  byId('statsRetry').classList.add('hidden');
  if (!reuse || sessionsRequest?.account !== account) {
    sessionsRequest = { account, promise: getWatchSessions(90, { strict: true }) };
  }
  try {
    const sessions = await sessionsRequest.promise;
    if (!current()) return;
    const now = new Date();
    const stats = aggregateStats(sessionsInViewingRange(sessions, days, now), now);
    status.textContent = stats.totalSeconds ? 'Based on measured playback on your account.'
      : 'No measured playback for this date range.';
    if (stats.totalSeconds) {
      byId('statsContent').hidden = false;
      byId('statsTotalHours').textContent = elapsed(stats.totalSeconds);
      byId('statsMoviesCount').textContent = stats.movies;
      byId('statsEpisodesCount').textContent = stats.episodes;
      byId('statsActiveDays').textContent = stats.activeDays;
      byId('statsStreak').textContent = `${dayCount(stats.streak)} current · ${dayCount(stats.longestStreak)} best`;
      const movie = Math.round(stats.movieSeconds / stats.totalSeconds * 100);
      byId('statsMix').textContent = `${movie}% movies · ${100 - movie}% series`;
      renderCalendar(stats.daily, days, now);
      renderTopTitles(stats.topTitles);
    }
    void renderPicks(sessions, current);
  } catch {
    if (!current()) return;
    sessionsRequest = null;
    status.textContent = 'Your viewing activity could not be loaded.';
    byId('statsRetry').classList.remove('hidden');
  } finally {
    if (current()) dashboard.setAttribute('aria-busy', 'false');
  }
}
