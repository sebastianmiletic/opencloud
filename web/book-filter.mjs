// Internet Archive's "texts" category also includes game scans, legal filings,
// sheet music and device manuals. Exclude those before merging by title.
export const excludedCollections = [
  'folkscanomy_games', 'strategyguides', 'magazine_rack', 'computermagazines',
  'manuals', 'manuals_contributions', 'gamemanuals', 'software', 'coverartarchive',
  'gamebooks_manuals', 'usfederalcourts', 'recap', 'opensource_movies', 'sheetmusic'
];

export function bookRecord(record) {
  const title = record.title;
  if (typeof title !== 'string' || !/[\p{L}\p{N}]/u.test(title)) return false;
  const name = title.replace(/[_:–—-]+/g, ' ').replace(/\s+/g, ' ');
  if (/\b(?:ps[1-5]|psp|playstation\s*[1-5]|xbox\s*(?:360|one|series)|nintendo (?:ds|wii|gamecube)|sega dreamcast)\b/i.test(name) &&
      !/\b(?:history of|making of|biography|novel)\b/i.test(name)) return false;
  if (/\b(?:games? (?:archive|auxiliary|manuals?|covers?|guides?|roms?)|strategy guides?|instruction manuals?|box art|disc images?|rom sets?|sheet music collection)\b|\.(?:iso|rom|chd|exe|torrent)$/i.test(name)) return false;
  if (!record.id) return true;
  if (/^(?:gov\.uscourts\.|cia-readingroom-|phonebook|manuals?[_-]|ps[1-5][_-]|ps2game|mame[_-]|nointro[_-]|redump[_-])/i.test(record.id)) return false;
  if (/\b(?:magazine (?:volume|issue)|user manual|service manual|dvd cover|gameplay|walkthrough|firmware update)\b/i.test(name)) return false;
  return Boolean(record.author || record.archiveEpub || /\p{L}/u.test(title));
}
