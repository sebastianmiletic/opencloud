export const MIN_CONTENT_DURATION_SECONDS = 180;

export function episodeProgressKey(season, episode) {
  return `s${Number(season) || 1}e${Number(episode) || 1}`;
}

export function isPlausiblePlaybackSample(sample) {
  const seconds = Number(sample?.seconds);
  const durationSeconds = Number(sample?.durationSeconds);
  return Number.isFinite(seconds)
    && Number.isFinite(durationSeconds)
    && seconds >= 0
    && durationSeconds >= MIN_CONTENT_DURATION_SECONDS
    && seconds <= durationSeconds + 2;
}

export function comparablePlaybackDurations(previous, current) {
  return !(previous >= MIN_CONTENT_DURATION_SECONDS && current >= MIN_CONTENT_DURATION_SECONDS) ||
    Math.abs(previous - current) <= Math.max(30, previous * 0.08);
}

export function getSavedPlaybackSeconds(progressItem, type, season = 1, episode = 1) {
  if (type === 'movie') {
    if (progressItem?.episodes?.movie) progressItem = progressItem.episodes.movie;
    else if (progressItem?.season && progressItem?.episode) return 0;
  }
  if (!progressItem || typeof progressItem !== 'object' || (progressItem.mediaType && progressItem.mediaType !== type)) return 0;
  if (type === 'tv') {
    const episodeEntry = progressItem.episodes?.[episodeProgressKey(season, episode)];
    if (episodeEntry) return Math.max(0, Number(episodeEntry.playbackSeconds ?? episodeEntry.progress_seconds) || 0);
    const sameEpisode = Number(progressItem.season) === Number(season)
      && Number(progressItem.episode) === Number(episode);
    if (!sameEpisode) return 0;
  }
  return Math.max(0, Number(progressItem.playbackSeconds ?? progressItem.progress_seconds ?? (type === 'tv' ? Number(progressItem.elapsedMinutes) * 60 : 0)) || 0);
}

export function getSavedPlaybackDuration(progressItem, type, season = 1, episode = 1) {
  if (type === 'movie') {
    if (progressItem?.episodes?.movie) progressItem = progressItem.episodes.movie;
    else if (progressItem?.season && progressItem?.episode) return 0;
  }
  if (!progressItem || typeof progressItem !== 'object' || (progressItem.mediaType && progressItem.mediaType !== type)) return 0;
  if (type === 'tv') {
    const episodeEntry = progressItem.episodes?.[episodeProgressKey(season, episode)];
    if (episodeEntry) return Math.max(0, Number(episodeEntry.durationSeconds) || 0);
    const sameEpisode = Number(progressItem.season) === Number(season)
      && Number(progressItem.episode) === Number(episode);
    if (!sameEpisode) return 0;
  }
  return Math.max(0, Number(progressItem.durationSeconds ?? (type === 'tv' ? Number(progressItem.episodeRuntime) * 60 : 0)) || 0);
}

export function mergePlaybackCheckpoint(existing = {}, context, sample) {
  const playbackSeconds = Math.max(0, Number(sample.seconds) || 0);
  const durationSeconds = Math.max(0, Number(sample.durationSeconds) || 0);
  const updatedAt = sample.updatedAt || new Date().toISOString();
  const base = {
    ...existing,
    mediaType: context.type,
    playbackSeconds,
    progress_seconds: Math.round(playbackSeconds),
    durationSeconds,
    updated_at: updatedAt
  };

  const key = context.type === 'tv' ? episodeProgressKey(context.season, context.episode) : 'movie';
  const legacy = context.type === 'movie' && existing.mediaType === 'movie' && !existing.season ? existing : {};
  const previous = existing.episodes?.[key] || legacy;
  const sameCut = comparablePlaybackDurations(previous.durationSeconds, durationSeconds);
  const watchedRanges = mergeWatchedRanges(sameCut ? previous.watchedRanges || [] : [], sample.watchedRanges || [])
    .map(([start, end]) => [start, Math.min(end, durationSeconds)])
    .filter(([start, end]) => end > start);
  const creditsStartSeconds = validCreditsStart(sample.creditsStartSeconds, durationSeconds)
    ?? (sameCut ? validCreditsStart(previous.creditsStartSeconds, durationSeconds) : undefined);
  const checkpoint = { playbackSeconds, durationSeconds, watchedRanges, creditsStartSeconds, eventName: sample.eventName, updated_at: updatedAt };
  const wasComplete = context.type === 'tv' ? isEpisodeComplete(previous) : isMovieComplete(previous);
  const completed = wasComplete || (!['seeked', 'checkpoint'].includes(sample.eventName) &&
    (reachedEnd(checkpoint, context.type, Boolean(sample.eventName)) ||
      (context.type === 'tv' && endedAfterPlayback(checkpoint)) ||
      (context.type === 'movie' && sample.eventName === 'ended' &&
        durationSeconds > 60 && playbackSeconds >= durationSeconds - 2)));

  if (context.type !== 'tv') {
    const episodes = { ...existing.episodes, movie: { ...checkpoint, eventName: sample.eventName, completed } };
    if (episodes.hidden?.movie && playbackSeconds > 0) episodes.hidden = { ...episodes.hidden, movie: false, updated_at: updatedAt };
    return existing.season && existing.episode
      ? { ...existing, episodes, updated_at: updatedAt }
      : { ...base, episodes };
  }

  const season = Number(context.season) || 1;
  const episode = Number(context.episode) || 1;
  const previousMovie = existing.mediaType === 'movie' && !existing.episodes?.movie
    ? { movie: { playbackSeconds: existing.playbackSeconds, durationSeconds: existing.durationSeconds,
      updated_at: existing.updated_at } } : {};
  const position = { ...checkpoint, progress_seconds: Math.round(playbackSeconds), completed };
  const chosenAt = sample.explicitEpisode && watchedCoverage(sample.watchedRanges || [], durationSeconds) >= 120
    ? updatedAt : previous.chosenAt;
  if (chosenAt) position.chosenAt = chosenAt;
  const chapters = {
    ...previousMovie,
    ...(existing.episodes || {}),
    [key]: position
  };
  if (chapters.hidden?.tv && playbackSeconds > 0) chapters.hidden = { ...chapters.hidden, tv: false, updated_at: updatedAt };
  const savedResume = selectEpisodeCheckpoint(existing);
  const resume = savedResume || sample.resumeAnchor;
  const isLater = resume && (season > resume.season || (season === resume.season && episode > resume.episode));
  if (isLater && !isEpisodeComplete(resume)) {
    if (savedResume) return { ...existing, episodes: chapters, updated_at: updatedAt };
    return { ...base, season: resume.season, episode: resume.episode, playbackSeconds: 0,
      progress_seconds: 0, durationSeconds: 0, elapsedMinutes: 0, episodeRuntime: null, episodes: chapters };
  }
  if (resume && (season < resume.season || (season === resume.season && episode < resume.episode)) && completed) {
    return { ...existing, episodes: chapters, updated_at: updatedAt };
  }
  return {
    ...base,
    season,
    episode,
    elapsedMinutes: playbackSeconds / 60,
    episodeRuntime: durationSeconds / 60,
    episodes: chapters
  };
}

export function recordEpisodeHandoff(progress, from, to, updatedAt = new Date().toISOString()) {
  const key = episodeProgressKey(from.season, from.episode);
  const previous = progress?.episodes?.[key] ||
    (Number(progress?.season) === from.season && Number(progress?.episode) === from.episode ? progress : null);
  const alreadyComplete = isEpisodeComplete(previous);
  if (!alreadyComplete && !hasWatchedTwoThirds(previous)) return null;

  const resume = selectEpisodeCheckpoint(progress);
  if (resume && (resume.season > to.season || (resume.season === to.season && resume.episode > to.episode))) return null;
  const targetKey = episodeProgressKey(to.season, to.episode);
  const target = progress.episodes?.[targetKey];
  const playbackSeconds = Number(target?.playbackSeconds ?? target?.progress_seconds) || 0;
  const durationSeconds = Number(target?.durationSeconds) || 0;
  const { episodes, season, episode, ...checkpoint } = previous;
  return {
    ...progress,
    mediaType: 'tv',
    season: to.season,
    episode: to.episode,
    playbackSeconds,
    progress_seconds: Math.round(playbackSeconds),
    durationSeconds,
    elapsedMinutes: playbackSeconds / 60,
    episodeRuntime: durationSeconds ? durationSeconds / 60 : null,
    updated_at: updatedAt,
    episodes: {
      ...progress.episodes,
      [key]: { ...checkpoint, completed: true, updated_at: updatedAt },
      nextResume: { season: to.season, episode: to.episode, updated_at: updatedAt }
    }
  };
}

export const MIN_EPISODE_WATCHED_FRACTION = 2 / 3;

export function mergeWatchedRanges(...groups) {
  const ranges = groups.flat()
    .filter(range => Array.isArray(range) && range.length === 2 &&
      range.every(Number.isFinite) && range[0] >= 0 && range[1] > range[0])
    .sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of ranges) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

export function observedPlaybackRanges(previous, current) {
  const { sample, eventName, observedAt } = current;
  if (Array.isArray(sample.playedRanges)) {
    const measured = mergeWatchedRanges(sample.playedRanges).filter(([, end]) => end <= sample.durationSeconds + 0.1);
    if (measured.length) return measured;
  }
  if (!previous || previous.frameId !== current.frameId ||
      previous.sample.paused || ['pause', 'ended', 'seeking'].includes(previous.eventName) ||
      ['seeking', 'seeked', 'checkpoint'].includes(eventName)) return [];
  const start = previous.sample.seconds;
  const advanced = sample.seconds - start;
  const wallSeconds = (observedAt - previous.observedAt) / 1000;
  if (wallSeconds < 0 || advanced <= 0 || sample.durationSeconds !== previous.sample.durationSeconds) return [];
  if (wallSeconds > 20) {
    // Some embeds report just play/pause and some tabs throttle timeupdates.
    // Count sparse intervals only when media time closely matches wall time.
    if (Math.abs(advanced - wallSeconds) > Math.min(4, wallSeconds * 0.04)) return [];
  } else if (advanced > Math.min(30, wallSeconds * 2.5 + 1)) return [];
  return [[start, Math.min(sample.seconds, sample.durationSeconds)]];
}

function validCreditsStart(seconds, duration) {
  return Number.isFinite(seconds) && seconds >= duration * MIN_EPISODE_WATCHED_FRACTION &&
    seconds < duration - 2 ? seconds : undefined;
}

export function watchedCoverage(ranges, duration) {
  return mergeWatchedRanges(ranges).reduce((total, [start, end]) =>
    total + Math.max(0, Math.min(end, duration) - start), 0);
}

export function hasWatchedMovieMinimum(checkpoint) {
  if (!checkpoint) return false;
  if (Array.isArray(checkpoint.watchedRanges)) {
    return watchedCoverage(checkpoint.watchedRanges, Number(checkpoint.durationSeconds) || Infinity) >= 120;
  }
  return !['seeked', 'seeking'].includes(checkpoint.eventName) && Number(checkpoint.playbackSeconds) >= 120;
}

export function hasWatchedTwoThirds(checkpoint) {
  const duration = Number(checkpoint?.durationSeconds);
  return duration >= MIN_CONTENT_DURATION_SECONDS &&
    watchedCoverage(checkpoint.watchedRanges || [], duration) >= duration * MIN_EPISODE_WATCHED_FRACTION;
}

function endedAfterPlayback(checkpoint) {
  const { durationSeconds: duration, playbackSeconds: seconds, eventName, watchedRanges } = checkpoint;
  return eventName === 'ended' && seconds >= duration - 2 && seconds <= duration + 2 &&
    hasWatchedTwoThirds(checkpoint) &&
    mergeWatchedRanges(watchedRanges || []).some(([start, end]) => end > duration - 8 && end - start >= 2);
}

function endCue(sample, ranges, type, { prompt = false, requirePosition = true } = {}) {
  if (!isPlausiblePlaybackSample(sample)) return null;
  const { seconds, durationSeconds } = sample;
  const watched = mergeWatchedRanges(ranges);
  const covered = watchedCoverage(watched, durationSeconds);
  if (covered < durationSeconds * MIN_EPISODE_WATCHED_FRACTION) return null;

  const credits = validCreditsStart(sample.creditsStartSeconds, durationSeconds);
  const lead = type === 'movie' ? Math.min(300, durationSeconds * 0.06)
    : Math.max(18, Math.min(100, durationSeconds * 0.045));
  const end = credits ?? (type === 'tv' && !prompt ? durationSeconds * 0.9 : durationSeconds - lead);
  if (seconds < end) return null;
  // Reaching a credits cue must include nearby playback. A jump to the
  // timestamp alone cannot finish an otherwise unfinished title.
  if ((requirePosition || credits !== undefined || type === 'movie') &&
      !watched.some(([start, stop]) => seconds > start && seconds <= stop + 0.75)) return null;
  return credits !== undefined ? 'credits' : 'near-end';
}

function reachedEnd(checkpoint, type, requirePosition = true) {
  return Boolean(endCue({ ...checkpoint, seconds: checkpoint.playbackSeconds ?? checkpoint.progress_seconds },
    checkpoint.watchedRanges || [], type, { requirePosition }));
}

export function isEpisodeComplete(checkpoint) {
  if (checkpoint?.completed === true) return true;
  if (!checkpoint || ['seeking', 'seeked'].includes(checkpoint.eventName)) return false;
  return reachedEnd(checkpoint, 'tv') || endedAfterPlayback(checkpoint);
}

export function isMovieComplete(checkpoint, catalogDuration = 0) {
  if (!checkpoint) return false;
  if (checkpoint.completed === true || reachedEnd(checkpoint, 'movie')) return true;
  if (checkpoint.watchedRanges?.length || ['seeked', 'checkpoint'].includes(checkpoint.eventName)) return false;
  const recordedDuration = Number(checkpoint.durationSeconds) || 0;
  const duration = recordedDuration || catalogDuration;
  const seconds = Number(checkpoint.playbackSeconds ?? checkpoint.progress_seconds);
  if (duration < 60 || !Number.isFinite(seconds) || seconds > duration + (recordedDuration ? 2 : 15)) return false;
  // Some embedded players only supplied a position. Require a near-final
  // checkpoint when there are no watched ranges or explicit credits.
  if (recordedDuration && checkpoint.completed === undefined) return seconds >= duration * 0.95;
  return seconds >= duration - Math.min(recordedDuration ? 120 : 180, duration * (recordedDuration ? 0.02 : 0.03));
}

export function isRecentMovieCheckpoint(checkpoint, now = Date.now()) {
  if (!checkpoint) return false;
  const watchedAt = Date.parse(checkpoint.updated_at);
  return Number.isFinite(watchedAt) && now - watchedAt <= 14 * 24 * 60 * 60 * 1000;
}

export function isMovieFiledAsWatched(collectionItem, checkpoint, duration = Number(checkpoint?.durationSeconds)) {
  if (collectionItem?.media_type !== 'movie' ||
      collectionItem.folder?.trim().toLowerCase() !== 'watched' || !checkpoint) return false;
  const filedAt = Date.parse(collectionItem.folder_updated_at);
  const positionSavedAt = Date.parse(checkpoint.updated_at);
  if (filedAt >= positionSavedAt) return true;
  // An older Watched label still helps identify credits, while a newer
  // checkpoint in the body of the film can be an intentional rewatch.
  const seconds = Number(checkpoint.playbackSeconds ?? checkpoint.progress_seconds);
  return duration > 0 && seconds <= duration + 15 &&
    seconds >= duration - Math.min(720, duration * 0.1);
}

export function selectEpisodeCheckpoint(progress) {
  if (!progress?.season || !progress?.episode) return null;
  let season = Number(progress.season);
  let episode = Number(progress.episode);
  const correction = progress.episodes?.resumeStart;
  const handoff = progress.episodes?.nextResume;
  const handoffIsNewer = handoff && (!correction ||
    (Date.parse(handoff.updated_at) || 0) > (Date.parse(correction.updated_at) || 0));
  const resumeStart = handoffIsNewer ? handoff : correction;
  const hasResumeStart = Number.isSafeInteger(resumeStart?.season) && resumeStart.season > 0 &&
    Number.isSafeInteger(resumeStart.episode) && resumeStart.episode > 0;
  const beforeResumeStart = (candidateSeason, candidateEpisode) => hasResumeStart &&
    (candidateSeason < resumeStart.season ||
      (candidateSeason === resumeStart.season && candidateEpisode < resumeStart.episode));
  if (handoffIsNewer || beforeResumeStart(season, episode)) {
    season = resumeStart.season;
    episode = resumeStart.episode;
  }
  let selected = progress.episodes?.[episodeProgressKey(season, episode)];
  let laterFinished;
  let meaningful;
  let chosen;
  for (const [key, checkpoint] of Object.entries(progress.episodes || {})) {
    const match = /^s(\d+)e(\d+)$/.exec(key);
    if (!match || !checkpoint) continue;
    const [, candidateSeason, candidateEpisode] = match.map(Number);
    const candidate = { ...checkpoint, season: candidateSeason, episode: candidateEpisode };
    const candidateTime = Date.parse(candidate.updated_at);
    const chosenTime = Date.parse(candidate.chosenAt);
    const correctionTime = Date.parse(resumeStart?.updated_at);
    const beforeCorrection = beforeResumeStart(candidateSeason, candidateEpisode);
    if (Number.isFinite(chosenTime) && (!hasResumeStart ||
        (Number.isFinite(correctionTime) ? chosenTime > correctionTime : !beforeCorrection)) &&
        (!chosen || chosenTime > Date.parse(chosen.chosenAt))) chosen = candidate;
    if (beforeCorrection) continue;
    if (Number.isFinite(candidateTime) && hasMeaningfulEpisodePlayback(candidate) &&
        (!meaningful || candidateTime > Date.parse(meaningful.updated_at))) meaningful = candidate;
    if (isEpisodeComplete(checkpoint)) {
      if (!laterFinished || candidateSeason > laterFinished.season ||
          (candidateSeason === laterFinished.season && candidateEpisode > laterFinished.episode)) {
        laterFinished = candidate;
      }
      continue;
    }
    if (!((checkpoint.playbackSeconds ?? checkpoint.progress_seconds) > 0)) continue;
    if (candidateSeason < season || (candidateSeason === season && candidateEpisode < episode)) {
      season = candidateSeason;
      episode = candidateEpisode;
      selected = checkpoint;
    }
  }
  const finishTime = Date.parse(laterFinished?.updated_at) || 0;
  if (chosen && Date.parse(chosen.chosenAt) >= finishTime) return chosen;
  // Recover a real bookmark when an older episode only has a short visit.
  // An explicitly corrected starting point can be intentionally unwatched.
  if ((!hasResumeStart || handoffIsNewer) && meaningful && !hasMeaningfulEpisodePlayback(selected) &&
      (meaningful.season > season || (meaningful.season === season && meaningful.episode > episode)) &&
      (!laterFinished || Date.parse(meaningful.updated_at) >= finishTime)) return meaningful;
  const recordedIncomplete = selected?.watchedRanges?.length && !hasWatchedTwoThirds(selected);
  if (laterFinished && (laterFinished.season > season ||
      (laterFinished.season === season && laterFinished.episode > episode))) {
    // Finishing a later episode is stronger evidence of the viewing position
    // than an older partial checkpoint. A brief open or seek cannot qualify.
    const finishedAt = Date.parse(laterFinished.updated_at);
    const selectedAt = Date.parse(selected?.updated_at);
    const newerVerifiedCompletion = hasWatchedTwoThirds(laterFinished) &&
      Number.isFinite(finishedAt) && (!Number.isFinite(selectedAt) || finishedAt > selectedAt);
    if (!recordedIncomplete || newerVerifiedCompletion) return laterFinished;
  }
  const atSavedCursor = season === Number(progress.season) && episode === Number(progress.episode);
  const atHandoff = handoffIsNewer && season === handoff.season && episode === handoff.episode;
  return {
    ...(atHandoff ? { updated_at: handoff.updated_at } : atSavedCursor ? progress : {}),
    ...selected, season, episode
  };
}

function hasMeaningfulEpisodePlayback(checkpoint) {
  if (!checkpoint) return false;
  if (isEpisodeComplete(checkpoint)) return true;
  if (Array.isArray(checkpoint.watchedRanges)) {
    return watchedCoverage(checkpoint.watchedRanges, Number(checkpoint.durationSeconds) || Infinity) >= 120;
  }
  return !['seeked', 'seeking', 'checkpoint'].includes(checkpoint.eventName) &&
    Number(checkpoint.playbackSeconds ?? checkpoint.progress_seconds) >= 120;
}

export function formatPlaybackTime(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${minutes}:${String(remainder).padStart(2, '0')}`;
}

export function nextEpisodeCue(detail, previousRanges = []) {
  const sample = detail?.sample;
  if (!isPlausiblePlaybackSample(sample) || sample.paused === true ||
      !['playing', 'timeupdate'].includes(detail.eventName)) return null;
  return endCue(sample, previousRanges, 'tv', { prompt: true });
}

export function playbackCompletionCue(detail, previousRanges, type) {
  if (!['timeupdate', 'playing', 'pause', 'ended', 'pagehide'].includes(detail.eventName)) return null;
  if (type === 'tv' && endedAfterPlayback({ ...detail.sample, playbackSeconds: detail.sample?.seconds,
    watchedRanges: previousRanges, eventName: detail.eventName })) return 'near-end';
  return endCue(detail.sample, previousRanges, type);
}
