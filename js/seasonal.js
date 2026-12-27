const movie = (...ids) => ids.map(id => ['movie', id]);
const tv = (...ids) => ids.map(id => ['tv', id]);

export const seasonalShelves = {
  christmas: {
    title: 'Christmas Movies & Shows',
    picks: [...movie(771, 10719, 508965, 10437), ...tv(111625), ...movie(5255, 772, 17979), ...tv(155631)],
    posterOverrides: { 771: '/if5MdSJoIowSZPXPBHWUo2Tk0CK.jpg' }
  },
  halloween: { title: 'Halloween Movies & Shows', picks: [
    ...movie(10439, 14836, 9479, 948), ...tv(119051, 61617), ...movie(77174, 8839)
  ] },
  easter: { title: 'Easter Movies & Shows', picks: [
    ...tv(85077), ...movie(335778, 615, 30628), ...tv(19649, 43899), ...movie(9837, 50359)
  ] },
  newyear: {
    title: 'New Year’s Movie Picks',
    picks: movie(299534, 140607, 19995, 76600, 634649, 13)
  },
  valentine: { title: 'Valentine’s Movies & Shows', picks: [
    ...movie(4951, 4348, 455207, 122906), ...tv(124834, 91602)
  ] }
};

export const ENDGAME = seasonalShelves.newyear.picks[0][1];

export function newYearMovies(rows) {
  const picks = seasonalShelves.newyear.picks.map(([, id]) => id);
  const watched = [...new Set(rows.map(row => row?.tmdb_id)
    .filter(id => Number.isSafeInteger(id) && id > 0 && id !== ENDGAME))];
  // Reserve room for every requested film, then rank the rest by audience.
  const extras = watched.filter(id => !picks.includes(id)).slice(0, 10 - picks.length);
  const ranked = watched.filter(id => picks.includes(id) || extras.includes(id));
  return { picks: movie(...new Set([ENDGAME, ...ranked, ...picks])), ranked };
}

// Platinum / Nebula, 3:01:36 cut. The flash begins during 2:30:31.
const snapSeconds = 2 * 3600 + 30 * 60 + 31;
function secondsUntilStart(now) {
  const midnight = new Date(now.getFullYear() + 1, 0, 1);
  return Math.ceil((midnight - now) / 1000) - snapSeconds;
}

export function snapPosition(now) {
  return Math.max(0, -secondsUntilStart(now));
}

function clock(seconds) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}

export function snapCountdown(now) {
  if (now.getMonth() !== 11 || now.getDate() < 27) return null;
  const remaining = secondsUntilStart(now);
  if (remaining < 0) return { label: 'Seek to', time: clock(-remaining) };
  if (!remaining) return { label: 'Start now', time: '00:00:00' };
  const days = Math.floor(remaining / 86400);
  return { label: 'Start in', time: (days ? days + 'd ' : '') + clock(remaining % 86400) };
}

export function initSnapCountdown() {
  const feature = document.getElementById('snapFeature');
  const hint = document.getElementById('snapHint');
  let watching = false;
  let timer;
  function tick() {
    clearTimeout(timer);
    const now = new Date();
    const cue = document.documentElement.dataset.holiday === 'newyear' && snapCountdown(now);
    feature.hidden = !cue;
    hint.hidden = !cue || !watching;
    if (!cue) return;
    document.getElementById('snapLabel').textContent = cue.label;
    document.getElementById('snapTime').textContent = cue.time;
    if (watching) hint.textContent = cue.label + ' · ' + cue.time;
    if (!document.hidden) timer = setTimeout(tick, 1000 - now.getMilliseconds());
  }
  window.addEventListener('watchStarted', ({ detail }) => {
    watching = detail?.snapEvent === true && detail.type === 'movie' && Number(detail.id) === ENDGAME;
    tick();
  });
  window.addEventListener('opencloud:player-closed', () => { watching = false; tick(); });
  window.addEventListener('opencloud:seasonal-change', tick);
  document.addEventListener('visibilitychange', tick);
  tick();
}

// Gregorian computus for Western Easter Sunday.
export function easterSunday(year) {
  const cycle = year % 19;
  const century = Math.floor(year / 100);
  const rest = year % 100;
  const correction = Math.floor((century + 8) / 25);
  const moon = (19 * cycle + century - Math.floor(century / 4) - Math.floor((century - correction + 1) / 3) + 15) % 30;
  const weekday = (32 + 2 * (century % 4) + 2 * Math.floor(rest / 4) - moon - rest % 4) % 7;
  const adjustment = Math.floor((cycle + 11 * moon + 22 * weekday) / 451);
  const date = moon + weekday - 7 * adjustment + 114;
  return new Date(year, Math.floor(date / 31) - 1, date % 31 + 1);
}

export function holidayFor(date) {
  const month = date.getMonth();
  const day = date.getDate();
  if ((month === 11 && day >= 27) || (month === 0 && day <= 2)) return 'newyear';
  if (month === 11) return 'christmas';
  if (month === 9 && day >= 24) return 'halloween';
  if (month === 1 && day >= 10 && day <= 14) return 'valentine';
  if (month === 2 || month === 3) {
    const year = date.getFullYear();
    const easter = easterSunday(year);
    const first = new Date(year, easter.getMonth(), easter.getDate() - 7);
    const after = new Date(year, easter.getMonth(), easter.getDate() + 2);
    if (date >= first && date < after) return 'easter';
  }
  return '';
}

export function seasonalIcon(date, preview = '') {
  return preview || (date.getMonth() === 11 ? 'christmas' : holidayFor(date));
}

function updateSnow(active) {
  const existing = document.getElementById('seasonSnow');
  if (!active) { existing?.remove(); return; }
  if (existing) return;
  const snow = document.createElement('div');
  snow.id = 'seasonSnow';
  snow.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 42; i++) {
    const flake = document.createElement('i');
    const duration = 16 + i * 7 % 19;
    flake.style.setProperty('--x', (i * 61.803 % 100) + '%');
    flake.style.setProperty('--size', (1.5 + i % 5 * .52) + 'px');
    flake.style.setProperty('--drift', (i * 31 % 107 - 53) + 'px');
    flake.style.setProperty('--fall', duration + 's');
    flake.style.setProperty('--delay', -(i * 17 % 43) / 43 * duration + 's');
    snow.appendChild(flake);
  }
  document.body.appendChild(snow);
}

export function initSeasonalTheme() {
  initSnapCountdown();
  const root = document.documentElement;
  const favicon = document.querySelector('link[rel="icon"]');
  const originalIcon = favicon?.href;
  const requested = import.meta.env?.DEV && new URLSearchParams(location.search).get('holiday');
  const override = requested && Object.hasOwn(seasonalShelves, requested) ? requested : '';
  let timer;
  function refresh() {
    const now = new Date();
    const holiday = override || holidayFor(now);
    const icon = seasonalIcon(now, override);
    if ((root.dataset.holiday || '') !== holiday || root.hasAttribute('data-santa') !== (icon === 'christmas')) {
      root.toggleAttribute('data-santa', icon === 'christmas');
      updateSnow(icon === 'christmas');
      if (holiday) root.dataset.holiday = holiday;
      else delete root.dataset.holiday;
      if (favicon) {
        favicon.href = icon ? new URL(`../assets/seasonal/${icon}.svg`, import.meta.url).href : originalIcon;
      }
      window.dispatchEvent(new Event('opencloud:seasonal-change'));
    }
    clearTimeout(timer);
    if (!override) {
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(refresh, midnight - now + 150);
    }
  }
  refresh();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('focus', refresh);
}
