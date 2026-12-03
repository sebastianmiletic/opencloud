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
  newyear: { title: 'New Year’s Movie Night', picks: movie(62838, 639, 284, 122906) },
  valentine: { title: 'Valentine’s Movies & Shows', picks: [
    ...movie(4951, 4348, 455207, 122906), ...tv(124834, 91602)
  ] }
};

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

export function initSeasonalTheme() {
  const root = document.documentElement;
  const favicon = document.querySelector('link[rel="icon"]');
  const originalIcon = favicon?.href;
  const requested = import.meta.env?.DEV && new URLSearchParams(location.search).get('holiday');
  const override = requested && Object.hasOwn(seasonalShelves, requested) ? requested : '';
  let timer;
  function refresh() {
    const now = new Date();
    const holiday = override || holidayFor(now);
    if ((root.dataset.holiday || '') !== holiday) {
      if (holiday) root.dataset.holiday = holiday;
      else delete root.dataset.holiday;
      if (favicon) {
        favicon.href = holiday ? new URL(`../assets/seasonal/${holiday}.svg`, import.meta.url).href : originalIcon;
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
