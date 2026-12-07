import { loadFollowedGames, openLiveGame, openSportsStandings, searchLiveGames, sportsViewingLabel } from './sports.js';
import { sportsTeamCard } from './sports-teams.js';
import { searchSportsTeams } from './sports-teams-data.js';
import { getStandingsLeague, standingsLeagues } from './sports-standings.js';
import { createAppIntro } from './app-intro.js';

const espnIntro = new URL('../assets/watch-apps/intros/espn.mp4', import.meta.url).href;
const espnIntroFallback = new URL('../assets/watch-apps/intros/espn.webm', import.meta.url).href;

const kickoff = new Intl.DateTimeFormat(undefined, {
  weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
});

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(text, className, handler) {
  const control = element('button', className, text);
  control.type = 'button';
  control.onclick = handler;
  return control;
}

function gameCard(match) {
  const card = button('', 'espn-game-card', () => openLiveGame(match, { trigger: card }));
  const status = match.live ? 'LIVE' : match.phase === 'results' ? 'Final' :
    Number.isFinite(match.startTime) ? kickoff.format(match.startTime) : 'Time to be confirmed';
  const state = element('span', 'espn-game-state', status);
  state.classList.toggle('espn-live-badge', match.live);
  const comparison = element('span', 'espn-game-teams');
  for (const [side, crest] of [[match.home, match.homeLogo], [match.away, match.awayLogo]]) {
    const emblem = element('span', 'espn-game-crest', side.slice(0, 2).toUpperCase());
    if (crest) {
      const image = element('img');
      image.src = crest;
      image.alt = '';
      image.loading = 'lazy';
      image.onerror = () => image.remove();
      emblem.append(image);
    }
    comparison.append(emblem);
  }
  const score = [match.homeScore, match.awayScore].every(Number.isFinite)
    ? `${match.homeScore} – ${match.awayScore}` : 'vs';
  comparison.insertBefore(element('span', '', score), comparison.lastChild);
  card.append(state, comparison, element('strong', '', `${match.home} vs ${match.away}`),
    element('small', '', match.competition));
  const viewing = sportsViewingLabel(match);
  if (viewing) card.append(element('span', 'espn-game-state', viewing));
  return card;
}

function renderGames(node, matches, message) {
  node.replaceChildren(...(matches.length ? matches.map(gameCard) : message ? [element('p', 'espn-note', message)] : []));
}

export function initEspn({ following, navigate, exit }) {
  const root = document.getElementById('espnView');
  const intro = createAppIntro();
  const home = document.getElementById('espnHome');
  const saved = document.getElementById('espnFollowing');
  const homeTeams = document.getElementById('espnHomeFollowing');
  const savedTeams = document.getElementById('espnFollowingTeams');
  const liveGames = document.getElementById('espnLive');
  const upcoming = document.getElementById('espnUpcoming');
  const search = document.getElementById('espnSearch');
  const searchPanel = document.getElementById('espnSearchPanel');
  const input = document.getElementById('espnSearchField');
  const status = document.getElementById('espnSearchStatus');
  const teamResults = document.getElementById('espnTeamResults');
  const gameResults = document.getElementById('espnGameResults');
  const tabs = [...root.querySelectorAll('.espn-nav-pages button')];
  let page = 'home';
  let searchOrigin = 'home';
  let teamOrigin;
  let searchTimer;
  let searchRun = 0;
  let homeRun = 0;
  let refreshTimer;

  function openTeam(team) {
    if (page !== 'team') teamOrigin = { page, scrollY: window.scrollY, focus: document.activeElement };
    show('team', team);
  }

  function drawFollowing(container, manage) {
    const state = following.getFollowing();
    const old = container.contains(document.activeElement) ? document.activeElement : null;
    const teams = element('div', 'oc-team-card-grid');
    teams.append(...state.teams.map(team => sportsTeamCard(team, openTeam)));
    if (!state.teams.length) teams.append(element('p', 'espn-note', 'Find a team to follow from its team page.'));
    const find = button('Find teams', 'sports-pill', () => show('search'));
    const leagues = element('div', 'espn-leagues');
    for (const id of state.leagues) {
      const league = getStandingsLeague(id);
      const chip = button(league.name, 'sports-pill', () => openSportsStandings(id, chip));
      leagues.append(chip);
    }
    const content = [element('h2', '', 'Teams'), teams, find, element('h2', '', 'Leagues')];
    if (state.leagues.length) content.push(leagues);
    if (manage) {
      const details = element('details', 'espn-league-picker');
      details.open = container.querySelector('details')?.open || false;
      details.append(element('summary', '', 'Manage followed leagues'));
      const options = element('div', 'espn-leagues');
      for (const league of standingsLeagues) {
        const item = button(league.name, 'sports-pill', () => following.toggleLeague(league.id));
        item.dataset.espnLeague = league.id;
        item.setAttribute('aria-pressed', String(state.leagues.includes(league.id)));
        options.append(item);
      }
      details.append(options);
      content.push(details);
    } else if (!state.leagues.length) {
      content.push(button('Find leagues', 'sports-pill', () => show('following')));
    }
    container.replaceChildren(...content);
    if (old?.dataset.espnLeague) {
      container.querySelector(`[data-espn-league="${CSS.escape(old.dataset.espnLeague)}"]`)?.focus({ preventScroll: true });
    }
  }

  async function refreshHome() {
    const run = ++homeRun;
    const { teams, leagues } = following.getFollowing();
    if (!teams.length && !leagues.length) {
      renderGames(liveGames, [], 'Follow a team or league to see its live games here.');
      renderGames(upcoming, [], 'Upcoming games from your teams and leagues will appear here.');
      return;
    }
    try {
      const matches = await loadFollowedGames(teams, leagues);
      if (run !== homeRun || page !== 'home' || root.classList.contains('hidden')) return;
      renderGames(liveGames, matches.filter(match => match.live).slice(0, 10), 'None of your teams or leagues are live right now.');
      renderGames(upcoming, matches.filter(match => match.phase === 'upcoming' && match.startTime >= Date.now()).slice(0, 8),
        'No upcoming games are listed.');
    } catch {
      if (run === homeRun) renderGames(liveGames, [], 'The game feed is temporarily unavailable.');
    }
  }

  function changeQuery() {
    const run = ++searchRun;
    clearTimeout(searchTimer);
    const term = input.value.trim();
    teamResults.replaceChildren();
    gameResults.replaceChildren();
    status.textContent = '';
    searchPanel.setAttribute('aria-busy', String(term.length >= 2));
    if (term.length < 2) return;
    const accepts = () => run === searchRun && page === 'search' && !root.classList.contains('hidden');
    searchTimer = setTimeout(async () => {
      const [teams, games] = await Promise.allSettled([
        searchSportsTeams(term).then(items => {
          if (accepts()) teamResults.replaceChildren(...items.map(team => sportsTeamCard(team, openTeam)));
          return items;
        }),
        searchLiveGames(term, { isCurrent: accepts, onUpdate: items => {
          if (accepts()) renderGames(gameResults, items);
        } })
      ]);
      if (!accepts()) return;
      if (games.status === 'fulfilled') renderGames(gameResults, games.value);
      status.textContent = teamResults.childElementCount || gameResults.childElementCount ? ''
        : teams.status === 'rejected' && games.status === 'rejected' ? 'Search is unavailable.' : 'No teams or games found.';
      searchPanel.setAttribute('aria-busy', 'false');
    }, 180);
  }

  function show(next, team) {
    if (next === 'search' && page !== 'search' && page !== 'team') searchOrigin = page;
    clearInterval(refreshTimer);
    if (next !== 'search') {
      searchRun++;
      clearTimeout(searchTimer);
    }
    page = next;
    root.dataset.espnPage = page;
    tabs.forEach(tab => {
      if (tab.dataset.espnPage === page) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
    home.hidden = page !== 'home';
    saved.hidden = page !== 'following';
    searchPanel.hidden = page !== 'search';
    search.setAttribute('aria-expanded', String(page === 'search'));
    navigate(team);
    if (page === 'home') {
      drawFollowing(homeTeams, false);
      void refreshHome();
      refreshTimer = setInterval(() => void refreshHome(), 60_000);
    } else if (page === 'following') drawFollowing(savedTeams, true);
    else if (page === 'search') {
      input.focus({ preventScroll: true });
      changeQuery();
    }
  }

  function closeSearch() {
    input.value = '';
    show(searchOrigin);
    search.focus({ preventScroll: true });
  }
  document.querySelector('.watch-app-card[data-watch-app="espn"]').onclick = () => {
    show('home');
    intro.play({
      app: 'espn', label: 'ESPN', src: espnIntro, fallback: espnIntroFallback, startupTimeout: 6000,
      onStart() {
        root.setAttribute('data-launching', '');
        root.inert = true;
        document.getElementById('providerLaunch').focus({ preventScroll: true });
      },
      onStop(restoreFocus) {
        root.removeAttribute('data-launching');
        root.inert = false;
        if (restoreFocus) tabs[0].focus({ preventScroll: true });
      }
    });
  };
  root.querySelectorAll('button[data-espn-page]').forEach(tab => {
    tab.onclick = () => {
      if (page !== tab.dataset.espnPage) {
        show(tab.dataset.espnPage);
        return;
      }
      window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    };
  });
  document.getElementById('espnBack').onclick = exit;
  search.onclick = () => { if (page === 'search') closeSearch(); else show('search'); };
  document.getElementById('espnSearchClose').onclick = closeSearch;
  input.addEventListener('input', event => { if (!event.isComposing) changeQuery(); });
  input.addEventListener('compositionend', changeQuery);
  searchPanel.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    closeSearch();
  });
  window.addEventListener('opencloud:sports-following', () => {
    if (root.classList.contains('hidden')) return;
    if (page === 'home') {
      drawFollowing(homeTeams, false);
      void refreshHome();
    } else if (page === 'following') drawFollowing(savedTeams, true);
  });
  return {
    get page() { return page; },
    backFromTeam() {
      const origin = teamOrigin;
      show(origin?.page || 'following');
      requestAnimationFrame(() => {
        window.scrollTo(0, origin?.scrollY || 0);
        origin?.focus?.focus({ preventScroll: true });
      });
    },
    close() {
      intro.stop(false);
      searchRun++;
      homeRun++;
      clearInterval(refreshTimer);
      clearTimeout(searchTimer);
      input.value = '';
    }
  };
}
