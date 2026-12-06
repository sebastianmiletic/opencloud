import { espnImage } from './sports-catalog.js';

function teamName(name) {
  return String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\b(?:fc|cf|afc|sc)\b/g, '').replace(/[^a-z0-9]/g, '');
}

export function sameTeams(left, right) {
  const [home, away] = [left.home, left.away].map(teamName);
  return Boolean(home && away && home === teamName(right.home) && away === teamName(right.away) &&
    Math.abs(left.startTime - right.startTime) <= 60 * 60_000);
}

export function followedMatch(match, teams, league) {
  return teams.some(team => {
    const sameLeague = team.league === league;
    if (sameLeague && (team.id === match.homeTeamId || team.id === match.awayTeamId)) return true;
    if (!sameLeague && !(team.sport === 'Football' && match.sportName === 'Football Soccer')) return false;
    return [match.home, match.away].some(name => teamName(name) === teamName(team.name));
  });
}

export function readMatchPlayers(payload, match, sport) {
  const rosters = Array.isArray(payload?.rosters) ? payload.rosters : [];
  const leaders = Array.isArray(payload?.leaders) ? payload.leaders : [];
  return ['home', 'away'].map(side => {
    const id = match[side + 'TeamId'];
    if (!id) return null;
    const roster = rosters.find(entry => String(entry.team?.id) === id)?.roster;
    const captain = roster?.find?.(entry => entry.captain === true || entry.isCaptain === true ||
      entry.athlete?.captain === true)?.athlete;
    const athlete = captain || leaders.find(entry => String(entry.team?.id) === id)
      ?.leaders?.flatMap(category => category.leaders || []).find(row => row.athlete?.id)?.athlete;
    const name = athlete?.displayName || athlete?.fullName;
    if (!name) return null;
    const headshot = espnImage(athlete.headshot?.href || athlete.headshot) ||
      (/^\d{1,12}$/.test(athlete.id || '') ? `https://a.espncdn.com/i/headshots/${sport}/players/full/${athlete.id}.png` : '');
    return { name, headshot, role: captain ? 'Captain' : 'Featured player' };
  });
}
