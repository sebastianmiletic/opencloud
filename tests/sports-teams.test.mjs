import assert from 'node:assert/strict';
import test from 'node:test';
import { readTeamSearch, readTeamSchedule, readTeamReplays, findTeamStanding } from '../js/sports-teams-data.js';
import { sportsContentUpstream } from '../js/sports-standings.js';

const team = readTeamSearch({ items: [
  { type: 'team', id: '359', displayName: 'Arsenal', sport: 'soccer', league: 'eng.1' },
  { type: 'team', id: '123', displayName: 'Wrong sport', sport: 'baseball', league: 'eng.1' }
] })[0];

test('team feeds use fixed ESPN paths and preserve team names as query data', () => {
  const search = sportsContentUpstream('team-search', null, null, { query: 'Paris Saint-Germain' });
  assert.equal(search.origin, 'https://site.api.espn.com');
  assert.equal(search.searchParams.get('query'), 'Paris Saint-Germain');
  assert.equal(sportsContentUpstream('team-schedule', 'eng.1', null, {team: '359'}).pathname,
    '/apis/site/v2/sports/soccer/eng.1/teams/359/schedule');
  assert.equal(sportsContentUpstream('team-news', 'nba', null, { team: '../359' }), null);
  assert.equal(sportsContentUpstream('team-schedule', '../nba', null, { team: '359' }), null);
  assert.equal(sportsContentUpstream('team-replays', null, null, { query: '' }), null);
});

test('team schedule and standings identify a team by ID, including results decided on penalties', () => {
  const event = { id: '100', date: '2026-11-10T12:00:00Z', competitions: [
    { status: { type: { state: 'post' } }, competitors: [
      { homeAway: 'home', team: { id: '359', displayName: 'Arsenal' }, score: { value: 1 }, winner: false },
      { homeAway: 'away', team: { id: '360', displayName: 'Rivals' }, score: { value: 1 }, winner: true }
    ] }
  ] };
  const [game] = readTeamSchedule({ events: [event] }, team);
  assert.equal(game.homeScore, 1);
  assert.equal(game.form, 'L');
  assert.equal(readTeamSchedule({ events: [event] }, { ...team, id: '19973' }).length, 0);
  assert.equal(findTeamStanding({ groups: [{ rows: [{ teamId: '19973' }, { teamId: '359', rank: 2 }] }] }, team).rank, 2);
});

test('replays require a completed team fixture and an official ESPN watch URL', () => {
  const replay = { type: 'listing', status: 'replay', eventId: '100', displayName: 'Arsenal vs Rivals',
    link: { web: 'https://www.espn.com/watch/player/_/eventCalendarId/100' } };
  const feed = { results: [{ type: 'replay', contents: [
    replay, { ...replay, link: { web: 'https://example.test/watch/player/_/eventCalendarId/100' } },
    { ...replay, eventId: '999' }, { ...replay, airing: { withinPlayWindow: false } }
  ] }] };
  assert.equal(readTeamReplays(feed, [{ eventId: '100', phase: 'results' }]).length, 1);
  assert.equal(readTeamReplays(feed, [{ eventId: '100', phase: 'upcoming' }]).length, 0);
});
