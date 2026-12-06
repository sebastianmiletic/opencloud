import { formatPlaybackTime } from './playback-progress.js';

export function liveSeekWindow(video) {
  const ranges = video.seekable;
  if (!ranges?.length) return null;
  const index = ranges.length - 1;
  const start = ranges.start(index);
  const end = ranges.end(index) - 1;
  return Number.isFinite(start) && Number.isFinite(end) && end - start > 2 ? { start, end } : null;
}

export function bindSportsTimeline(video, seek, live, visible = () => true) {
  function update() {
    if (!visible()) return;
    const range = liveSeekWindow(video);
    seek.disabled = !range;
    const behind = range ? Math.max(0, range.end - video.currentTime) : 0;
    const atLive = behind < 4;
    live.disabled = !range || atLive;
    live.textContent = atLive ? 'Live' : 'Go live';
    seek.setAttribute('aria-valuetext', !range ? 'Rewind unavailable' :
      atLive ? 'Live edge' : `${formatPlaybackTime(behind)} behind live`);
    seek.title = !range ? 'Rewind is unavailable on this feed' : 'Rewind within the available stream window';
    seek.value = range ? String(Math.max(0, Math.min(1000, (video.currentTime - range.start) / (range.end - range.start) * 1000))) : '1000';
    seek.style.setProperty('--played', `${Number(seek.value) / 10}%`);
  }

  seek.max = '1000';
  seek.step = '1';
  seek.addEventListener('input', () => {
    const range = liveSeekWindow(video);
    if (range) video.currentTime = range.start + Number(seek.value) / 1000 * (range.end - range.start);
    update();
  });
  seek.addEventListener('keydown', event => {
    const range = liveSeekWindow(video);
    if (!range || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const target = event.key === 'Home' ? range.start : event.key === 'End' ? range.end :
      video.currentTime + (event.key === 'ArrowLeft' ? -5 : 5);
    video.currentTime = Math.max(range.start, Math.min(range.end, target));
    update();
  });
  live.addEventListener('click', () => {
    const range = liveSeekWindow(video);
    if (range) video.currentTime = range.end;
    update();
  });
  for (const event of ['timeupdate', 'seeking', 'progress', 'durationchange', 'loadedmetadata', 'emptied']) {
    video.addEventListener(event, update);
  }
  update();
  return update;
}
