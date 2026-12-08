import { getMovieDownloadSources, lookupMovieDownloadSources } from '../js/movie-download-sources.js';
import { authorizeSportsStream, camelData, filterSportsMatches, isMainFootballMatch, normalizeSportsMatches, sportsStreamName, sportsStreams } from '../js/sports-data.js';
import { highlightVideoSource, readHighlights, readScoreboard } from '../js/sports-catalog.js';
import { getStandingsLeague, readStandings } from '../js/sports-standings.js';
import { isBroadcastLeague } from '../js/sports-broadcasts.js';

const numeric = value => /^\d{1,9}$/.test(value || '') && Number(value) > 0;
const art = (path, size) => /^\/[a-zA-Z0-9_.-]+\.jpg$/.test(path || '') ? 'https://image.tmdb.org/t/p/' + size + path : '';
const line = (...fields) => fields.map(value => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ')).join('\t');
const tmdb = path => '/api/tmdb/' + path;
const camel = (resource, params) => '/api/sports?' + new URLSearchParams({ resource, ...params });
const titleRow = (item, group) => line(item.media_type === 'tv' || group === 'tv' ? 'tv' : 'movie', item.id,
  item.title || item.name, (item.release_date || item.first_air_date || '').slice(0, 4),
  art(item.poster_path, 'w185'), art(item.backdrop_path, 'w780'), Number(item.vote_average || 0).toFixed(1));
const list = rows => rows.slice(0, 24).join('\n') + '\n';
const openFilm = 'https://test-streams.mux.dev/x36xhzz/url_6/193039199_mp4_h264_aac_hq_7.m3u8';

export function createHandheld({ request, broadcasts, env = {}, fetchImpl = fetch }) {
  return async function handheld(params) {
    const action = params.get('action') || 'home';
    const type = params.get('type'), id = params.get('id');
    const season = params.get('season'), episode = params.get('episode');
    const league = params.get('league') || 'soccer';
    const espnLeague = league === 'soccer' ? 'eng.1' : league;
    const sports = (kind, values) => '/api/sports-content?' + new URLSearchParams({ kind, ...values });
    if (action === 'library') {
      const film = await request(tmdb('movie/10378')).catch(() => ({}));
      return list([line('movie', '10378', 'Big Buck Bunny', 'Open film', art(film.poster_path, 'w185'), art(film.backdrop_path, 'w780'))]);
    }
    if (['home', 'movies', 'series', 'search'].includes(action)) {
      const group = action === 'movies' ? 'movie' : action === 'series' ? 'tv' : 'all';
      const query = (params.get('q') || '').trim().slice(0, 72);
      if (action === 'search' && !query) return '\n';
      const source = action === 'search' ? 'search/multi?' + new URLSearchParams({ query }) : 'trending/' + group + '/week';
      const result = await request(tmdb(source));
      return list((result.results || []).filter(item => numeric(item.id) && (group !== 'all' ||
        ['tv', 'movie'].includes(item.media_type))).map(item => titleRow(item, group)));
    }
    if (action === 'details' || action === 'episodes') {
      if (!['movie', 'tv'].includes(type) || !numeric(id)) return null;
      if (action === 'episodes' && (type !== 'tv' || !numeric(season))) return null;
      const data = await request(tmdb(type + '/' + id + (action === 'episodes' ? '/season/' + season : '')));
      if (action === 'episodes') return list((data.episodes || []).map(ep =>
        line('episode', ep.episode_number, ep.name, 'Episode ' + ep.episode_number, '', art(ep.still_path, 'w300'))));
      return list([titleRow({ ...data, media_type: type }, type), line('description', data.overview),
        ...(data.seasons || []).filter(item => item.season_number > 0).map(item =>
          line('season', item.season_number, item.name, item.episode_count + ' episodes', art(item.poster_path, 'w185')))]);
    }
    if (action === 'standings' || action === 'highlights') {
      if (league !== 'soccer' && !isBroadcastLeague(league)) return null;
      const competition = getStandingsLeague(espnLeague);
      if (action === 'highlights') {
        const news = await request(sports('highlights', { league: espnLeague }));
        return list(readHighlights(news, competition).map(clip => line('highlight', clip.id, clip.title, 'Watch')));
      }
      const table = await request('/api/standings?' + new URLSearchParams({ league: espnLeague }));
      return list(readStandings(table, competition.sport).groups.flatMap(group => group.rows.map(row =>
        line('standing', row.teamId, (row.rank ? row.rank + '. ' : '') + row.name,
          competition.sport === 'soccer' ? (row.points ?? 0) + ' pts' : (row.wins ?? 0) + ' W  ' + (row.losses ?? 0) + ' L'))));
    }
    if (action === 'sports') {
      if (league === 'soccer') {
        const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const data = camelData(await request(camel('schedule', { date })));
        return list(filterSportsMatches(normalizeSportsMatches(data).filter(isMainFootballMatch)).map(game =>
          line('sport', game.id, game.home + ' vs ' + game.away, game.live ? 'LIVE' : game.statusLabel, '', '', 'soccer', game.watchable ? '1' : '0')));
      }
      if (!isBroadcastLeague(league)) return null;
      const [scores, availability] = await Promise.all([
        request(sports('scores', { league })),
        broadcasts.lookup(new URLSearchParams({ league }))
      ]);
      const available = new Set(availability?.events);
      return list(filterSportsMatches(readScoreboard(scores, getStandingsLeague(league))).map(game =>
        line('sport', game.eventId, game.home + ' vs ' + game.away, game.live ? 'LIVE' : game.statusLabel, '', '', league,
          game.live && available.has(game.eventId) ? '1' : '0')));
    }
    if (action === 'play') {
      if (type === 'highlight') {
        if (!/^\d{1,12}$/.test(id || '')) return null;
        const url = highlightVideoSource(await request(sports('highlight-clip', { id })), id);
        return url ? line(url, 'vod') + '\n' : '\n';
      }
      if (type === 'sport') {
        if (league === 'soccer' && id) {
          const data = camelData(await request(camel('streams', { matchId: id })));
          const sources = sportsStreams(data);
          // Prefer an SD feed on the handheld when the provider supplies one.
          const source = sources.find(item => sportsStreamName(item.url).startsWith('sd-')) || sources[0];
          if (!source) return '\n';
          const token = camelData(await request(camel('token', { streamName: sportsStreamName(source.url) })));
          return line(await authorizeSportsStream(source.url, token), 'live') + '\n';
        }
        if (!isBroadcastLeague(league)) return null;
        const result = await broadcasts.lookup(new URLSearchParams({ league, event: id || '' }));
        return result?.sources?.[0] ? line(result.sources[0].url, 'live') + '\n' : '\n';
      }
      if (!['movie', 'tv'].includes(type) || !numeric(id) || (type === 'tv' && (!numeric(season) || !numeric(episode)))) return null;
      if (type === 'movie' && id === '10378') return line(openFilm, 'vod') + '\n';
      let source = type === 'movie' ? getMovieDownloadSources(Number(id)) : null;
      if (!source && env.MOVIE_DOWNLOAD_CATALOG_URL) {
        source = await lookupMovieDownloadSources(env.MOVIE_DOWNLOAD_CATALOG_URL, Number(id), {
          signal: AbortSignal.timeout(8000), fetchImpl,
          ...(type === 'tv' ? { season: Number(season), episode: Number(episode) } : {})
        });
      }
      const files = [...(source?.files || [])].filter(file => file.height <= 480).sort((a, b) => b.height - a.height);
      return files.length ? line(files[0].url, 'vod') + '\n' : '\n';
    }
    return null;
  };
}
