import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchStandings, readStandings, standingsLeagueForMatch, standingsLeagues } from '../js/sports-standings.js';

test('matches provider competition names to the right standings without confusing regional leagues', () => {
  const cases = [
    ['Premier League', 'England', 'eng.1'],
    ['Premier League', 'Russia', 'rus.1'],
    ['Premier League', 'Egypt', null],
    ['UEFA Champions League', '', 'uefa.champions'],
    ['UEFA Women Champions League', '', 'uefa.wchampions'],
    ['UEFA Europa Conference League', '', 'uefa.europa.conf'],
    ['Spanish Segunda Division', 'Spain', 'esp.2'],
    ['La Liga', 'Spain', 'esp.1'],
    ['Bundesliga', 'Germany', 'ger.1'],
    ['Bundesliga', 'Austria', 'aut.1'],
    ['Serie A', 'Italy', 'ita.1'],
    ['Serie A', 'Brazil', 'bra.1'],
    ['Brazilian Campeonato Serie A', '', 'bra.1'],
    ['Ligue 1', 'France', 'fra.1'],
    ['Australian A-League', 'Australia', 'aus.1'],
    ['A-League Women', 'Australia', 'aus.w.1'],
    ['AFC Champions League Elite', '', 'afc.champions'],
    ['AFC Champions League Two', '', 'afc.cup'],
    ['Copa del Rey', 'Spain', null],
    ['National league with an unknown name', '', null]
  ];
  for (const [competition, country, id] of cases) {
    assert.equal(standingsLeagueForMatch({ competition, country }), id, competition);
  }
  assert.equal(new Set(standingsLeagues.map(league => league.id)).size, standingsLeagues.length);
});

test('preserves standings groups and orders rows by the provider ranks', () => {
  const entry = (displayName, fields) => ({
    team: { displayName },
    stats: Object.entries(fields).map(([name, value]) => ({ name, value }))
  });
  const result = readStandings({
    season: { displayName: '2026-27 Test Cup' },
    children: [{
      name: 'Group A',
      standings: { entries: [
        entry('Away Team', { rank: 2, points: 0 }),
        entry('Home Team', { rank: 1, points: 3, gamesPlayed: 1, wins: 1, ties: 0, losses: 0, pointDifferential: 2 }),
        entry('Invalid Team', { rank: 0, points: 'unknown' })
      ] }
    }, {
      children: [{ name: 'Group B', standings: { entries: [entry('Another Team', { rank: 1, points: 2 })] } }]
    }]
  });
  assert.equal(result.season, '2026-27');
  assert.deepEqual(result.groups.map(group => group.name), ['Group A', 'Group B']);
  assert.deepEqual(result.groups[0].rows[0], {
    name: 'Home Team', rank: 1, played: 1, wins: 1, draws: 0, losses: 0, difference: 2, points: 3
  });
  assert.equal(result.groups[0].rows.length, 2);
  assert.equal(result.groups[0].rows[1].points, 0);
  assert.deepEqual(readStandings({ children: [{ standings: { entries: [] } }] }), { season: '', groups: [] });
});

test('rejects unknown competition IDs before requesting a table', async () => {
  await assert.rejects(fetchStandings('eng.1/../../anything'), /Unknown competition/);
});
