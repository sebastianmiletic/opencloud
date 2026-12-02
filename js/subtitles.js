export const SUBTITLE_FILE_LIMIT = 2 * 1024 * 1024;
const MAX_CUES = 5000;

function parseTimestamp(timestamp) {
  const parts = timestamp.trim().match(/^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{3})$/);
  if (!parts) return NaN;
  const [, h, m, s, ms] = parts;
  if (Number(m) > 59 || Number(s) > 59) return NaN;
  return Number(h || 0) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;
}

const entities = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: "'" };

function plainText(text) {
  return text.replace(/<[^\n>]*>/g, '').replace(/\{\\[^}]*}/g, '')
    .replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (entity, decimal, hex, named) => {
      if (named) return entities[named.toLowerCase()] ?? entity;
      const number = decimal ? Number(decimal) : parseInt(hex, 16);
      return number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : entity;
    }).trim();
}

export function parseSubtitles(raw) {
  const content = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const cues = [];
  for (const block of content.split(/\n[ \t]*\n/)) {
    if (/^(?:NOTE(?:[ \t]|\n|$)|STYLE(?:\n|$)|REGION(?:\n|$))/.test(block)) continue;
    const lines = block.split('\n');
    const at = lines.findIndex(line => line.includes('-->'));
    if (at < 0) continue;
    const timing = lines[at].match(/^\s*(\S+)\s+-->\s+(\S+)/);
    if (!timing) continue;
    const start = parseTimestamp(timing[1]);
    const end = parseTimestamp(timing[2]);
    const text = plainText(lines.slice(at + 1).join('\n')).slice(0, 500);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && text) cues.push({ start, end, text });
    if (cues.length > MAX_CUES) throw new Error('This subtitle file has too many cues.');
  }
  if (!cues.length) throw new Error('No readable cues found. Choose an SRT or WebVTT file.');
  return cues.sort((a, b) => a.start - b.start);
}

export function createCueIndex(cues) {
  let lastEnd = 0;
  const maxEnd = cues.map(cue => (lastEnd = Math.max(lastEnd, cue.end)));
  return time => {
    let low = 0;
    let high = cues.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (cues[middle].start <= time) low = middle + 1;
      else high = middle;
    }
    const lines = [];
    for (let index = low - 1; index >= 0 && maxEnd[index] > time; index--) {
      if (cues[index].end > time) lines.push(cues[index].text);
    }
    return lines.reverse().join('\n');
  };
}

const normalizeLine = text => plainText(String(text ?? '')).toLowerCase().normalize('NFKD')
  .replace(/\p{Diacritic}/gu, '').replace(/\[[^\]]*\]|\([^)]*\)/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function uniqueLines(cues) {
  const occurrences = new Map();
  for (const cue of cues) {
    if (!Number.isFinite(cue.start)) continue;
    const key = normalizeLine(cue.text);
    if (key.length < 12) continue;
    occurrences.set(key, occurrences.has(key) ? null : cue.start);
  }
  return occurrences;
}

const residual = ({ offset, scale }, [file, video]) => video - (file * scale + offset);

export function estimateSubtitleTiming(cues, reference) {
  const fileLines = uniqueLines(cues);
  const referenceLines = uniqueLines(reference);
  const pairs = [];
  for (const [key, time] of fileLines) {
    const video = referenceLines.get(key);
    if (time != null && video != null) pairs.push([time, video]);
  }
  pairs.sort((a, b) => a[0] - b[0]);
  if (pairs.length < 6) return null;
  const span = pairs.at(-1)[0] - pairs[0][0];
  const fileSpan = cues.at(-1).start - cues[0].start;
  if (span < Math.max(25, fileSpan * 0.48)) return null;
  const seedCount = Math.min(22, pairs.length);
  const seeds = Array.from({ length: seedCount }, (_, i) => pairs[Math.round(i * (pairs.length - 1) / (seedCount - 1))]);
  let best = null;
  function compare(candidate) {
    if (candidate.scale < 0.92 || candidate.scale > 1.09 || Math.abs(candidate.offset) > 1200) return;
    const inliers = pairs.filter(pair => Math.abs(residual(candidate, pair)) <= 0.55);
    if (inliers.length < 6) return;
    const error = inliers.reduce((total, pair) => total + Math.abs(residual(candidate, pair)), 0);
    if (!best || inliers.length > best.inliers.length || (inliers.length === best.inliers.length && error < best.error)) {
      best = { inliers, error };
    }
  }

  for (const [file, video] of seeds) compare({ offset: video - file, scale: 1 });
  for (let i = 0; i < seeds.length; i++) {
    for (let j = i + 1; j < seeds.length; j++) {
      const [a, b] = seeds[i];
      const [c, d] = seeds[j];
      if (c - a < 20) continue;
      const scale = (d - b) / (c - a);
      compare({ offset: b - scale * a, scale });
    }
  }
  if (!best || best.inliers.length / pairs.length < 0.87) return null;
  if ((best.inliers.at(-1)[0] - best.inliers[0][0]) < span * 0.85) return null;
  const center = pairs[0][0] + span / 2;
  if (!best.inliers.some(([start]) => Math.abs(start - center) <= span / 4)) return null;
  const count = best.inliers.length;
  const meanX = best.inliers.reduce((sum, [x]) => sum + x, 0) / count;
  const meanY = best.inliers.reduce((sum, [, y]) => sum + y, 0) / count;
  let covariance = 0;
  let variance = 0;
  for (const [x, y] of best.inliers) {
    covariance += (x - meanX) * (y - meanY);
    variance += (x - meanX) ** 2;
  }
  if (!variance) return null;
  const scale = covariance / variance;
  const offset = meanY - scale * meanX;
  if (scale < 0.92 || scale > 1.09 || Math.abs(offset) > 1200) return null;
  const errors = best.inliers.map(pair => Math.abs(residual({ offset, scale }, pair))).sort((a, b) => a - b);
  const p95 = errors[Math.floor((errors.length - 1) * 0.95)];
  if (p95 > 0.4) return null;
  return { offset, scale, matched: count, p95 };
}
