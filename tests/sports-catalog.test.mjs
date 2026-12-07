import assert from 'node:assert/strict';
import test from 'node:test';
import { groupFixtureLeagues, highlightVideoSource, isSportsGuideUrl, readHighlights, readScoreboard, sportsWatchGuide } from '../js/sports-catalog.js';
import { getStandingsLeague, readStandings, sportsContentUpstream, standingsUpstream } from '../js/sports-standings.js';

import { readMatchPlayers, sameTeams } from '../js/sports-match-players.js';

test('supported sports and competitions resolve to fixed provider endpoints', () => {
  assert.equal(standingsUpstream('nfl').href, 'https://site.api.espn.com/apis/v2/sports/football/nfl/standings');
  assert.equal(sportsContentUpstream('scores', 'nba', '20261202').href,
    'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261202');
  assert.equal(sportsContentUpstream('highlights', 'esp.1').href,
    'https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/news?limit=40');
  assert.equal(sportsContentUpstream('scores', 'nfl', '20260230'), null);
  assert.equal(sportsContentUpstream('scores', 'nba/../anything'), null);
  assert.equal(sportsContentUpstream('stream', 'nba'), null);
  assert.equal(sportsContentUpstream('scores', 'nfl', '20261205-20261213').searchParams.get('limit'), '100');
  assert.equal(sportsContentUpstream('scores', 'nhl', '20261206-20261205'), null);
  assert.equal(sportsContentUpstream('scores', 'mlb', '20261205-20261214'), null);
  assert.equal(sportsContentUpstream('scores', 'wnba', '20260230-20260302'), null);
});

test('scoreboards preserve home and away, real zeroes, and withhold playback actions', () => {
  const teams = [
    { homeAway: 'away', score: '7', team: { displayName: 'Visitors' } },
    { homeAway: 'home', score: '0', team: { displayName: 'Home' } },
  ];
  const game = (id, state) => ({ id, date: '2026-12-02T08:00:00Z',
    competitions: [{ competitors: teams, status: { type: { state } } }] });
  const [live, result, upcoming] = readScoreboard({ events: [game('1', 'in'), game('2', 'post'), game('3', 'pre'), game('x', 'in')] },
    getStandingsLeague('nfl'));
  assert.equal(live.id, 'espn-nfl-1');
  assert.deepEqual([live.home, live.away, live.homeScore, live.awayScore], ['Home', 'Visitors', 0, 7]);
  assert.equal(live.watchable, false);
  assert.equal(result.phase, 'results');
  assert.equal(upcoming.homeScore, null);
});

test('game viewing options accept official guides and ESPN event player links only', () => {
  for (const id of ['nba', 'wnba', 'nfl', 'nhl', 'mlb']) {
    assert.ok(isSportsGuideUrl(sportsWatchGuide(id, 'Australia/Sydney').url));
  }
  assert.match(sportsWatchGuide('nfl', 'Australia/Sydney').url, /\/australia$/);
  assert.equal(isSportsGuideUrl('https://www.nhl.com/redirect'), false);
  const [game] = readScoreboard({ events: [{
    id: '4', date: '2026-12-07T11:30:00Z',
    links: [
      { rel: ['watch'], href: 'https://www.espn.com.example.test/watch/player/_/eventCalendarId/19' },
      { rel: ['watch'], href: 'https://www.espn.com/watch/player/_/eventCalendarId/20?tracking=remove' }
    ],
    competitions: [{
      status: { type: { state: 'in' } },
      competitors: ['home', 'away'].map(homeAway => ({ homeAway, team: { displayName: homeAway } })),
      broadcasts: [{ names: ['ESPN', 'ABC', null, 'ESPN'] }]
    }]
  }] }, getStandingsLeague('nhl'));
  assert.equal(game.watchUrl, 'https://www.espn.com/watch/player/_/eventCalendarId/20');
  assert.deepEqual(game.broadcasters, ['ESPN', 'ABC']);
  assert.equal(game.watchable, false);
});

test('sports highlights are public ESPN videos, with analysis distinguished from game highlights', () => {
  const entry = (headline, base, id, overrides = {}) => ({ type: 'Media', headline,
    links: { web: { href: `${base}/video/clip/_/id/${id}/title?tracking=foo` } }, ...overrides });
  const espn = 'https://www.espn.com';
  const payload = { articles: [
    entry('Game Highlights', espn, 42), entry('Duplicate', espn, 42),
    entry('Analysis', espn, 43), entry('Other site', 'https://example.test', 44),
    entry('Premium', espn, 45, { premium: true })
  ] };
  const clips = readHighlights(payload, getStandingsLeague('esp.1'));
  assert.deepEqual(clips.map(clip => [clip.id, clip.isHighlight]), [['42', true], ['43', false]]);
  assert.equal(clips[0].url, 'https://www.espn.com/video/clip/_/id/42/title');
  assert.equal(clips[0].leagueId, 'esp.1');
});

test('in-app clips use the matching public ESPN MP4 and reject premium or foreign sources', () => {
  const href = 'https://espnmedia-cdn.akamaized.net/espn/media/16x9/highlight.mp4';
  const data = { videos: [{ id: 42, links: { source: { HD: { href: 'https://example.test/video.mp4' }, href } } }] };
  assert.equal(highlightVideoSource(data, '42'), href);
  assert.equal(highlightVideoSource(data, '43'), '');
  assert.equal(highlightVideoSource({ videos: {} }, '42'), '');
  data.videos[0].premium = true;
  assert.equal(highlightVideoSource(data, '42'), '');
});

test('non-football tables support win percentages even when the feed has no points column', () => {
  const entry = (displayName, seed, wins, winPercent) => ({ team: { displayName }, stats:
    Object.entries({ playoffSeed: seed, wins, winPercent }).map(([name, value]) => ({ name, value })) });
  const data = { children: [{ name: 'Conference', standings: { entries: [
    entry('Second', 2, 9, 0.75), entry('First', 1, 10, 0.8333)
  ] } }] };
  const rows = readStandings(data, 'football').groups[0].rows;
  assert.deepEqual(rows.map(row => [row.name, row.rank, row.percentage]),
    [['First', 1, '0.833'], ['Second', 2, '0.750']]);
});

test('fixtures keep league identity and put major competitions first within each section', () => {
  const match = (id, competition, competitionId) => ({ id, competition, competitionId });
  const groups = groupFixtureLeagues([
    match('other', 'Copa del Rey', 'copa'), match('eng-one', 'English Premier League', 'eng.1'),
    match('second', 'Serie A', 'bra.1'), match('eng-two', 'Premier League', 'eng.1'),
    match('first', 'Serie A', 'ita.1'), match('europe', 'UEFA Champions League', 'uefa.champions')
  ], fixture => fixture.competitionId);
  assert.deepEqual(groups.map(group => group.key), ['eng.1', 'uefa.champions', 'ita.1', 'copa', 'bra.1']);
  assert.equal(groups[0].name, 'Premier League');
  assert.deepEqual(groups[0].games.map(game => game.id), ['eng-one', 'eng-two']);
});

test('match preview only calls a player captain when the roster identifies them as captain', () => {
  const home = { id: '101', displayName: 'Home Captain' };
  const away = { id: '102', displayName: 'Away Leader' };
  const summary = {
    rosters: [{ team: { id: '5' }, roster: [{ athlete: home, captain: true }] }],
    leaders: [{ team: { id: '7' }, leaders: [{ leaders: [{ athlete: away }] }] }]
  };
  const match = { homeTeamId: '5', awayTeamId: '7' };
  const players = readMatchPlayers(summary, match, 'soccer');
  assert.deepEqual(players.map(({ role }) => role), ['Captain', 'Featured player']);
  assert.match(players[0].headshot, /^https:\/\/a\.espncdn\.com\/i\/headshots\/soccer\/players\/full\/101\.png$/);
  assert.deepEqual(readMatchPlayers({}, match, 'soccer'), [null, null]);
});

test('match summaries use a validated ESPN event id and match links require both teams and a close kickoff', () => {
  assert.equal(sportsContentUpstream('match-summary', 'eng.1', null, { team: '740725' }).href,
    'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/summary?event=740725');
  assert.equal(sportsContentUpstream('match-summary', 'eng.1', null, { team: '740725&league=other' }), null);
  const source = { home: 'Arsenal FC', away: 'Manchester United', startTime: 5_000 };
  const fixture = { home: 'Arsenal', away: 'Manchester United', startTime: 5_001 };
  assert.equal(sameTeams(source, fixture), true);
  assert.equal(sameTeams(source, { ...fixture, away: 'Manchester City' }), false);
  assert.equal(sameTeams(source, { ...fixture, startTime: 8_000_000 }), false);
});
