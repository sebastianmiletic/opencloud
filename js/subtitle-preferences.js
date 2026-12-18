const languages = [
  ['ar', 'ara', 'Arabic'], ['bg', 'bul', 'Bulgarian'], ['bn', 'ben', 'Bengali'],
  ['ca', 'cat', 'Catalan'], ['cs', 'ces cze', 'Czech'], ['da', 'dan', 'Danish'],
  ['de', 'deu ger', 'German'], ['el', 'ell gre', 'Greek'], ['en', 'eng', 'English'],
  ['es', 'spa', 'Spanish'], ['es-419', 'spl', 'Spanish (Latin America)'],
  ['et', 'est', 'Estonian'], ['fa', 'fas per', 'Persian'], ['fi', 'fin', 'Finnish'],
  ['fil', 'tgl tl', 'Filipino'], ['fr', 'fra fre', 'French'], ['he', 'heb iw', 'Hebrew'],
  ['hi', 'hin', 'Hindi'], ['hr', 'hrv', 'Croatian'], ['hu', 'hun', 'Hungarian'],
  ['id', 'ind in', 'Indonesian'], ['is', 'isl ice', 'Icelandic'], ['it', 'ita', 'Italian'],
  ['ja', 'jpn', 'Japanese'], ['ko', 'kor', 'Korean'], ['lt', 'lit', 'Lithuanian'],
  ['lv', 'lav', 'Latvian'], ['ms', 'msa may', 'Malay'], ['nl', 'nld dut', 'Dutch'],
  ['no', 'nor nb nn nob nno', 'Norwegian'], ['pl', 'pol', 'Polish'],
  ['pt', 'por', 'Portuguese'], ['pt-BR', 'pob pb', 'Portuguese (Brazil)'],
  ['ro', 'ron rum', 'Romanian'], ['ru', 'rus', 'Russian'], ['sk', 'slk slo', 'Slovak'],
  ['sl', 'slv', 'Slovenian'], ['sr', 'srp', 'Serbian'], ['sv', 'swe', 'Swedish'],
  ['ta', 'tam', 'Tamil'], ['te', 'tel', 'Telugu'], ['th', 'tha', 'Thai'],
  ['tr', 'tur', 'Turkish'], ['uk', 'ukr', 'Ukrainian'], ['ur', 'urd', 'Urdu'],
  ['vi', 'vie', 'Vietnamese'], ['zh', 'zho chi', 'Chinese'],
  ['zh-Hans', 'chs zh-cn zh-sg', 'Chinese (Simplified)'],
  ['zh-Hant', 'cht zh-tw zh-hk', 'Chinese (Traditional)']
];

const aliases = new Map(languages.flatMap(([tag, codes, name]) =>
  [tag, ...codes.split(' ')].map(code => [code.toLowerCase(), [tag, name]])));
export const SUBTITLE_LANGUAGES = languages.map(([code, , name]) => [code, name])
  .sort((a, b) => a[1].localeCompare(b[1]));

export function subtitleLanguage(code, label = '') {
  const value = String(code || '').trim().toLowerCase().replaceAll('_', '-');
  const cleaned = String(label || '').toLowerCase().replace(/\s*\[(?:sdh|cc|forced)\]|\s*\((?:sdh|cc|forced)\)|\s+(?:sdh|cc|forced)\b/g, '').trim();
  const named = languages.find(([, , name]) => name.toLowerCase() === cleaned);
  return aliases.get(value)?.[0] ||
    (named?.[0] && value.startsWith(named[0].split('-')[0] + '-') ? named[0] : undefined) ||
    aliases.get(value.split('-')[0])?.[0] || named?.[0] || '';
}

export function subtitleLanguageName(code) {
  return aliases.get(String(code).toLowerCase())?.[1] || 'Other language';
}

export function subtitlePreference(value) {
  return value === 'off' ? 'off' : subtitleLanguage(value) || 'source';
}

export function subtitleTrackScore(track, preferred, preferSDH = false) {
  const language = subtitleLanguage(track.language, track.label);
  if (!language || language.split('-')[0] !== preferred?.split('-')[0]) return 0;
  // Distinguish Brazilian Portuguese and Chinese scripts, while allowing
  // a generic track when the catalog does not identify a region or script.
  if (language.includes('-') && preferred.includes('-') && language !== preferred) return 0;
  if (track.forced || /\bforced\b/i.test(track.label || '')) return 0;
  const sdh = track.sdh || track.kind === 'captions' || /\b(?:sdh|cc|hi)\b|hearing impaired/i.test(track.label || '');
  return (language === preferred ? 4 : 2) + Number(Boolean(sdh) === preferSDH);
}

export function preferredSubtitleTrack(tracks, preferred, preferSDH) {
  let best = null;
  let score = 0;
  for (const track of tracks) {
    const candidate = subtitleTrackScore(track, preferred, preferSDH);
    if (candidate > score) {
      best = track;
      score = candidate;
    }
  }
  return best;
}
