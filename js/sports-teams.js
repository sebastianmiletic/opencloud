import { getCurrentAuthUser, getSupabaseClient } from './auth.js';
import { isElectron, isTauri, openExternal } from './desktop.js';
import { nativeFireTV } from './fire-tv.js';
import { openLiveGame, openSportsClip, openSportsStandings } from './sports.js';
import { fetchSportsContent, fetchStandings, getStandingsLeague, renderTable } from './sports-standings.js';
import { findTeamStanding, normalizeTeam, readTeamHighlights, readTeamReplays, readTeamSchedule, teamKey } from './sports-teams-data.js';
import { showToast } from './utils.js';

const FIELD = 'opencloud_followed_teams';
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const kickoffFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function element(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label) node.textContent = label;
  return node;
}

function crest(team) {
  const artwork = element('span', 'oc-team-crest', team.name.slice(0, 2).toUpperCase());
  artwork.setAttribute('aria-hidden', 'true');
  if (team.image) {
    const image = element('img');
    image.alt = '';
    image.src = team.image;
    image.loading = 'lazy';
    image.onerror = () => image.remove();
    artwork.append(image);
  }
  return artwork;
}

function button(label, className, onClick) {
  const control = element('button', className, label);
  control.type = 'button';
  control.addEventListener('click', onClick);
  return control;
}

export function sportsTeamCard(team, launch) {
  const label = element('span', 'oc-team-card-copy');
  label.append(element('strong', '', team.name), element('small', '', team.competition));
  const card = button('', 'oc-team-card', () => launch(team));
  card.dataset.teamKey = teamKey(team);
  card.append(crest(team), label);
  return card;
}

function snapshot(value) {
  const teams = Array.isArray(value?.teams) ? value.teams.slice(0, 50)
    .map(team => team && normalizeTeam(team)).filter(Boolean) : [];
  const leagues = Array.isArray(value?.leagues) ? [...new Set(value.leagues.filter(id => getStandingsLeague(id)))].slice(0, 30) : [];
  return { updatedAt: Number.isSafeInteger(value?.updatedAt) ? value.updatedAt : 0, teams, leagues };
}

function replayLink(replay) {
  const link = element('a', 'oc-team-replay');
  link.href = replay.url;
  if (!nativeFireTV) link.target = '_blank';
  link.rel = 'noreferrer noopener';
  link.append(element('strong', '', replay.title), element('small', '',
    [replay.network, replay.duration, replay.published && dateFormat.format(replay.published)].filter(Boolean).join(' · ')));
  if (isTauri() || isElectron()) link.onclick = event => {
    event.preventDefault();
    void openExternal(replay.url).catch(() => showToast('Could not open the ESPN replay', 'error'));
  };
  return link;
}

export function initSportsTeams({ launch, back }) {
  const page = document.getElementById('sportsTeamView');
  const shelf = document.getElementById('followedTeams');
  const shelfItems = document.getElementById('followedTeamCards');
  const title = document.getElementById('sportsTeamName');
  const subtitle = document.getElementById('sportsTeamLeague');
  const badge = document.getElementById('sportsTeamCrest');
  const follow = document.getElementById('sportsTeamFollow');
  const tableButton = document.getElementById('sportsTeamTable');
  const retry = document.getElementById('sportsTeamRetry');
  const status = document.getElementById('sportsTeamStatus');
  const sections = Object.fromEntries(['stats', 'upcoming', 'results', 'highlights', 'replays'].map(name =>
    [name, page.querySelector(`[data-team-content="${name}"]`)]));
  const account = getCurrentAuthUser()?.id;
  const storageKey = `${FIELD}.${account}`;
  let local;
  try { local = snapshot(JSON.parse(localStorage.getItem(storageKey))); }
  catch { local = snapshot(); }
  const remote = snapshot(getCurrentAuthUser()?.user_metadata?.[FIELD]);
  let state = remote.updatedAt >= local.updatedAt ? remote : local;
  let write = Promise.resolve();
  let team;
  let run;
  let espn = false;

  function sync() {
    if (!account || !state.updatedAt) return;
    const current = state;
    write = write.catch(() => {}).then(async () => {
      const client = getSupabaseClient();
      if (current !== state || !client || getCurrentAuthUser()?.id !== account) return;
      const { error } = await client.auth.updateUser({ data: { [FIELD]: current } });
      if (error) throw error;
    }).catch(error => { console.warn('[Sports] Followed teams will sync when reconnected.', error); });
  }

  function drawFollowing() {
    shelfItems.replaceChildren(...state.teams.map(item => sportsTeamCard(item, launch)));
    shelf.hidden = !state.teams.length;
    window.dispatchEvent(new CustomEvent('opencloud:sports-following'));
    if (!team) return;
    const following = state.teams.some(item => teamKey(item) === teamKey(team));
    follow.setAttribute('aria-pressed', String(following));
    follow.textContent = following ? 'Following' : 'Follow team';
  }

  function store() {
    try { localStorage.setItem(storageKey, JSON.stringify(state)); }
    catch { /* Account metadata can still be saved. */ }
  }

  follow.onclick = () => {
    if (!team || !account || getCurrentAuthUser()?.id !== account) return;
    const key = teamKey(team);
    const following = state.teams.some(item => teamKey(item) === key);
    if (!following && state.teams.length >= 50) {
      showToast('You can follow up to 50 teams', 'info');
      return;
    }
    state = { ...state, teams: following ? state.teams.filter(item => teamKey(item) !== key) : [...state.teams, team],
      updatedAt: Math.max(Date.now(), state.updatedAt + 1) };
    store();
    drawFollowing();
    sync();
  };
  tableButton.onclick = () => { if (team) openSportsStandings(team.league, tableButton); };
  retry.onclick = () => { if (team) void load(team); };
  document.getElementById('sportsTeamBack').onclick = back;
  window.addEventListener('online', sync);
  drawFollowing();
  if (account) void getSupabaseClient()?.auth.getUser?.().then(({ data, error }) => {
    if (error || data?.user?.id !== account || getCurrentAuthUser()?.id !== account) return;
    const saved = snapshot(data.user.user_metadata?.[FIELD]);
    if (saved.updatedAt > state.updatedAt) {
      state = saved;
      store();
      drawFollowing();
    } else if (state.updatedAt > saved.updatedAt) sync();
  }).catch(() => {});

  function empty(section, message) {
    section.replaceChildren(element('p', 'oc-team-empty', message));
  }

  function renderStanding(standing, table) {
    if (espn && table.groups.length) {
      const group = table.groups.find(entry => entry.rows.some(row => row.teamId === team.id)) || table.groups[0];
      const sheet = element('div', 'espn-team-table');
      sheet.tabIndex = 0;
      sheet.setAttribute('role', 'region');
      sheet.setAttribute('aria-label', 'League standings');
      sheet.append(renderTable(group, getStandingsLeague(team.league), { compact: true, teamId: team.id }));
      sections.stats.replaceChildren(sheet);
      tableButton.hidden = false;
      return;
    }
    tableButton.hidden = !standing;
    if (!standing) return empty(sections.stats, 'Standings and season totals are unavailable for this team.');
    const facts = [
      ['Position', standing.rank], ['Played', standing.played], ['Wins', standing.wins],
      ['Losses', standing.losses], ['Draws', standing.draws], ['Points', standing.points],
      ['OT losses', standing.overtime],
      [team.sport === 'Football' ? 'Goal difference' : 'Score difference', standing.difference]
    ].filter(([, value]) => Number.isFinite(value));
    const stats = element('dl', 'oc-team-stats');
    stats.append(...facts.map(([label, value]) => {
      const stat = element('div');
      stat.append(element('dt', '', label), element('dd', '', label === 'Position' ? `#${value}` : String(value)));
      return stat;
    }));
    const context = [standing.season, standing.group].filter(Boolean).join(' · ');
    sections.stats.replaceChildren(element('p', 'oc-team-context', context), stats);
  }

  function renderMatches(games, finished) {
    const section = sections[finished ? 'results' : 'upcoming'];
    if (!games.length) return empty(section, finished ? 'No recent results are available.' : 'No upcoming fixtures are listed.');
    section.replaceChildren(...games.slice(0, finished ? (espn ? 5 : 10) : 6).map(match => {
      const card = button('', 'oc-team-match', () => openLiveGame(match, { play: false, trigger: card }));
      card.append(element('small', '', finished ? dateFormat.format(match.startTime) : kickoffFormat.format(match.startTime)),
        element('strong', '', `${match.home} vs ${match.away}`));
      const score = Number.isFinite(match.homeScore) && Number.isFinite(match.awayScore)
        ? `${match.homeScore}–${match.awayScore}` : match.statusLabel || '';
      const detail = element('span', 'oc-team-match-detail');
      if (score) detail.append(element('span', '', score));
      if (match.form) {
        const form = element('span', 'oc-team-form', match.form);
        form.dataset.outcome = match.form;
        form.setAttribute('aria-label', { W: 'Win', D: 'Draw', L: 'Loss' }[match.form]);
        detail.append(form);
      }
      card.append(detail);
      return card;
    }));
  }

  function renderHighlights(clips) {
    if (!clips.length) return empty(sections.highlights, 'ESPN has no clips listed for this team.');
    sections.highlights.replaceChildren(...clips.map(clip => {
      const card = button('', 'oc-team-clip', () => openSportsClip(clip, card));
      if (clip.image) {
        const image = element('img');
        image.src = clip.image;
        image.loading = 'lazy';
        image.alt = '';
        card.append(image);
      }
      card.append(element('small', '', clip.isHighlight ? 'Highlight' : 'ESPN clip'), element('strong', '', clip.title));
      return card;
    }));
  }

  async function load(selected) {
    run?.abort();
    const controller = new AbortController();
    run = controller;
    const { signal } = controller;
    const current = () => !signal.aborted && !page.classList.contains('hidden');
    retry.hidden = true;
    status.textContent = 'Loading team data…';
    tableButton.hidden = true;
    let failed = false;
    const show = (name, work, render) => work.then(data => {
      if (current()) render(data);
    }).catch(() => {
      if (!current()) return;
      failed = true;
      empty(sections[name], 'This feed could not load.');
    });
    const schedule = fetchSportsContent('team-schedule', selected.league, { team: selected.id, signal })
      .then(data => readTeamSchedule(data, selected));
    await Promise.all([
      show('stats', fetchStandings(selected.league, signal), data => renderStanding(findTeamStanding(data, selected), data)),
      show('upcoming', schedule, games => renderMatches(games.filter(match => match.phase !== 'results'), false)),
      show('results', schedule, games => renderMatches(games.filter(match => match.phase === 'results').reverse(), true)),
      show('highlights', fetchSportsContent('team-news', selected.league, { team: selected.id, signal }),
        data => renderHighlights(readTeamHighlights(data, selected))),
      show('replays', Promise.all([schedule, fetchSportsContent('team-replays', null, { query: selected.name, signal })]),
        ([games, feed]) => {
          const replays = readTeamReplays(feed, games);
          if (!replays.length) return empty(sections.replays, 'ESPN has no available full replays for these fixtures.');
          sections.replays.replaceChildren(...replays.map(replayLink));
        })
    ]);
    if (!current()) return;
    status.textContent = failed ? 'Some team data could not load.' : '';
    retry.hidden = !failed;
  }

  return {
    getFollowing: () => state,
    toggleLeague(id) {
      if (!account || !getStandingsLeague(id) || getCurrentAuthUser()?.id !== account) return;
      const leagues = state.leagues.includes(id) ? state.leagues.filter(league => league !== id) : [...state.leagues, id];
      if (leagues.length > 30) return showToast('You can follow up to 30 leagues', 'info');
      state = { ...state, leagues, updatedAt: Math.max(Date.now(), state.updatedAt + 1) };
      store();
      drawFollowing();
      sync();
    },
    open(selected, options = {}) {
      espn = Boolean(options.espn);
      team = selected;
      page.classList.toggle('espn-team-page', espn);
      document.getElementById('sportsTeamStatsTitle').textContent = espn ? 'League table' : 'Season record';
      document.getElementById('sportsTeamResultsTitle').textContent = espn ? 'Last five results' : 'Results';
      tableButton.textContent = espn ? 'Full table' : 'League table';
      title.textContent = team.name;
      subtitle.textContent = `${team.competition} · ${team.sport}`;
      badge.replaceChildren(crest(team));
      for (const section of Object.values(sections)) empty(section, 'Loading…');
      drawFollowing();
      title.focus({ preventScroll: true });
      void load(team);
    },
    close() {
      run?.abort();
    }
  };
}
