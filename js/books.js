import { readerPrefix } from './reading-history.js';
import { authorLabel, bookCoverUrls, groupBooks, rankBooks } from './book-works.js';

async function request(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('Book request failed: ' + response.status);
  return response;
}

// Render a local title page only after all real cover sources fail.
function titlePage(book) {
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 600;
  const ctx = canvas.getContext('2d');
  const palette = ['#253649', '#39443e', '#49333a', '#433f54', '#3c3934'];
  const hash = [...book.title].reduce((sum, ch) => sum + ch.codePointAt(0), 0);
  ctx.fillStyle = palette[hash % palette.length];
  ctx.fillRect(0, 0, 400, 600);
  ctx.fillStyle = '#f5f0df';
  ctx.textAlign = 'center';
  ctx.font = 'bold 38px Georgia, serif';
  const lines = [''];
  for (const word of book.title.split(/\s+/)) {
    const line = (lines.at(-1) + ' ' + word).trim();
    if (lines.at(-1) && ctx.measureText(line).width > 322) lines.push(word);
    else lines[lines.length - 1] = line;
  }
  if (lines.length > 6) lines[5] += '…';
  lines.slice(0, 6).forEach((line, i) => ctx.fillText(line, 200, 270 + 48 * (i - (Math.min(lines.length, 6) - 1) / 2), 326));
  ctx.fillRect(166, 450, 68, 2);
  ctx.font = '24px system-ui';
  ctx.fillText(authorLabel(book.author), 200, 512, 320);
  return canvas.toDataURL();
}

export function initBooks(closeMenu, getClient, getUser) {
  const byId = id => document.getElementById(id);
  const trigger = byId('booksBtn');
  const shelf = byId('booksDialog');
  const details = byId('bookDetails');
  const search = byId('bookSearch');
  const grid = byId('bookGrid');
  const status = byId('bookStatus');
  const next = byId('bookNext');
  const pdf = byId('bookPdf');
  const share = byId('bookShare');
  const hint = byId('bookHint');
  const amazon = byId('bookAmazon');
  const delivery = byId('kindleDelivery');
  const address = byId('kindleAddress');
  const remember = byId('rememberKindle');
  const submit = delivery.querySelector('button');
  const feedback = byId('kindleStatus');
  const filters = byId('bookFilters');
  const clear = byId('bookClear');
  const input = search.querySelector('input');
  const year = filters.querySelector('[name=year]');
  let page = 1;
  let books = [];
  let criteria = {};
  let listing;
  let selection;
  const toggle = byId('bookFilterToggle');
  toggle.onclick = () => toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
  const fallback = 'Download the PDF, then upload it on Amazon’s Send to Kindle page.';

  function setupDelivery(path, sender, signal) {
    const user = getUser()?.id;
    if (!user) return;
    const key = 'oc_user_' + user + '_kindle';
    byId('kindleSender').textContent = sender;
    delivery.hidden = submit.disabled = false;
    feedback.textContent = '';
    address.value = '';
    try { address.value = localStorage.getItem(key) || ''; } catch { /* storage disabled */ }
    remember.checked = !!address.value;
    remember.onchange = () => {
      if (!remember.checked) {
        try { localStorage.removeItem(key); } catch { /* storage disabled */ }
      }
    };
    delivery.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const to = address.value.trim().toLowerCase();
      if (!to.endsWith('@kindle.com')) {
        feedback.textContent = 'Enter your @kindle.com address.';
        return;
      }
      submit.disabled = address.disabled = remember.disabled = true;
      feedback.textContent = 'Sending PDF…';
      try {
        const session = (await getClient().auth.getSession()).data.session;
        if (signal.aborted) return;
        if (!session?.access_token || session.user.id !== user) {
          feedback.textContent = 'Sign in again to send books.';
          return;
        }
        const response = await fetch(path + '/kindle', {
          method: 'POST', signal, body: JSON.stringify({ to }),
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token }
        });
        if (signal.aborted) return;
        if (response.status !== 202) {
          feedback.textContent = ({
            400: 'Check your @kindle.com address.',
            401: 'Sign in again to send books.',
            403: 'An active, verified account is required.',
            413: 'This PDF is too large for email. Use Amazon’s upload page.',
            429: 'Sending limit reached. Try again later.'
          })[response.status] || 'Unable to send. Try Amazon’s upload page below.';
          return;
        }
        feedback.textContent = 'Email queued for ' + to + '. Amazon may ask you to confirm delivery.';
        if (remember.checked) {
          try { localStorage.setItem(key, to); }
          catch { feedback.textContent += ' This browser could not save your address.'; }
        }
      } catch {
        if (!signal.aborted) feedback.textContent = 'Delivery status unknown. Check your Kindle before retrying.';
      } finally {
        if (!signal.aborted) submit.disabled = address.disabled = remember.disabled = false;
      }
    };
  }

  async function openBook(book, image) {
    selection?.abort();
    selection = new AbortController();
    const { signal } = selection;
    let path;
    byId('bookTitle').textContent = displayTitle(book);
    byId('bookAuthor').textContent = authorLabel(book.author);
    byId('bookFacts').textContent = [
      book.seriesLabel,
      book.year && !book.seriesLabel && (book.work ? 'First published ' : '') + book.year,
      !book.seriesLabel && book.editions > 1 && book.editions.toLocaleString() + ' editions'
    ].filter(Boolean).join(' · ');
    function showCover() {
      const src = image.classList.contains('ready') ? image.currentSrc : titlePage(book);
      byId('bookCover').src = src;
      byId('bookBackdrop').src = src;
    }
    showCover();
    image.addEventListener('coverready', showCover, { signal });
    image.loading = 'eager';
    const links = byId('bookLinks');
    links.replaceChildren();
    function addLink(label, url) {
      const link = document.createElement('a');
      link.href = url;
      link.textContent = label + ' ↗';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      links.append(link);
    }
    if (book.overdrive) {
      addLink('Borrow · Pan Macmillan', 'https://www.overdrive.com/media/' + book.overdrive[0] + '/homeland');
      addLink('Borrow · Knopf', 'https://www.overdrive.com/media/' + book.overdrive[1] + '/homeland');
    }
    if (book.work) addLink('Book details', 'https://openlibrary.org' + book.work);
    if (book.gutenberg) addLink('Project Gutenberg', 'https://www.gutenberg.org/ebooks/' + book.gutenberg);
    if (book.apple) addLink('Apple Books', 'https://books.apple.com/us/book/id' + book.apple);
    if (book.doi) {
      addLink('Publisher', 'https://doi.org/' + book.doi);
      request('/api/books/open-access?doi=' + encodeURIComponent(book.doi), signal)
        .then(response => response.json()).then(({ links }) => {
          if (signal.aborted) return;
          for (const url of links) addLink('Open access · ' + new URL(url).hostname, url);
        }).catch(() => { /* Optional publisher links should never interrupt downloads. */ });
    }
    if (!links.childElementCount && book.listing) addLink('Book listing', 'https://rary.z-lib.id/book/' + book.listing);
    const epub = byId('bookEpub');
    const standard = book.standard && '/api/books/standard/' + book.standard + '/epub';
    if (standard && book.epub) addLink('Alternate EPUB', standard);
    epub.hidden = !book.epub && !standard;
    if (standard) epub.href = standard;
    if (book.epub) epub.href = '/api/books/gutenberg/' + book.epub + '/epub' +
      (standard ? '?alternate=' + encodeURIComponent(book.standard) : '');
    address.disabled = remember.disabled = false;
    delivery.hidden = pdf.hidden = share.hidden = amazon.hidden = true;
    share.onclick = null;
    const read = byId('bookRead');
    const format = byId('bookReadFormat');
    const notice = byId('bookAvailability');
    const kindlePanel = byId('bookKindle');
    const extras = byId('bookExtras');
    const label = read.querySelector('span');
    kindlePanel.open = extras.open = false;
    read.disabled = false;
    format.replaceChildren();
    const userKey = readerPrefix(getUser());
    const preferredKey = userKey + 'format_' + (book.work || book.id || book.gutenberg || book.standard || book.title + '_' + book.author);
    let preferred = '', epubDownloadOnly = false;
    try { preferred = localStorage.getItem(preferredKey); } catch { /* Storage is optional. */ }
    if (!preferred && (book.graphic || /\bgraphic novels?\b/i.test(book.title))) preferred = 'pdf';
    const positionKey = () => {
      const url = format.value === 'pdf' ? pdf.href : epub.href;
      return userKey + new URL(url).pathname;
    };
    function updateReadLabel() {
      label.textContent = 'Read now';
      try {
        if (localStorage.getItem(positionKey())) label.textContent = 'Continue reading';
      } catch { /* Private browsing can disable storage. */ }
    }
    function updateActions() {
      const active = format.value;
      format.replaceChildren();
      if (!epub.hidden && (pdf.hidden || !epubDownloadOnly)) format.add(new Option('EPUB', 'epub'));
      if (!pdf.hidden) format.add(new Option('PDF', 'pdf'));
      if ([...format.options].some(option => option.value === active)) format.value = active;
      if ([...format.options].some(option => option.value === preferred)) format.value = preferred;
      const empty = !format.options.length;
      format.hidden = format.options.length < 2;
      byId('bookReadActions').hidden = kindlePanel.hidden = details.querySelector('.book-actions').hidden = empty;
      extras.hidden = !links.childElementCount;
      if (!empty) {
        notice.textContent = book.omnibus && path === '/api/books/' + book.omnibus
          ? 'The PDF contains all three volumes of The Lord of the Rings.' : '';
        updateReadLabel();
      }
    }
    format.onchange = () => {
      preferred = format.value;
      updateReadLabel();
    };
    read.onclick = async () => {
      read.disabled = true;
      notice.textContent = '';
      try {
        const { openReader } = await import('./book-reader.js');
        if (signal.aborted) return;
        preferred = format.value;
        try { localStorage.setItem(preferredKey, preferred); } catch { /* Storage is optional. */ }
        read.disabled = false;
        read.focus({ preventScroll: true });
        await openReader({ title: book.title, type: format.value, key: positionKey(),
          work: book.work || book.isbn || book.gutenberg || book.id || book.standard,
          cover: image.classList.contains('ready') && !image.src.startsWith('data:') ? image.currentSrc : bookCoverUrls(book)[0],
          url: format.value === 'pdf' ? pdf.href : epub.href });
        if (!signal.aborted) updateReadLabel();
      } catch {
        if (!signal.aborted) notice.textContent = 'Couldn’t open the reader. Try again or download the book.';
      } finally { if (!signal.aborted) read.disabled = false; }
    };
    notice.textContent = 'Checking available editions…';
    hint.textContent = 'Download the EPUB, then upload it on Amazon’s Send to Kindle page.';
    updateActions();
    details.showModal();
    details.scrollTop = 0;
    amazon.hidden = epub.hidden;
    let lookupFailed = false;
    const checked = new Set();
    let metadata;
    function showPdf() {
      const { size, kindle } = metadata;
      addLink('PDF edition', 'https://archive.org/details/' + (book.archive || path.split('/').pop()));
      pdf.href = path + '/pdf';
      const omnibus = book.omnibus && path === '/api/books/' + book.omnibus;
      pdf.textContent = (omnibus ? 'Trilogy PDF · ' : 'PDF · ') + (size / 1e6).toFixed(1) + ' MB';
      pdf.hidden = amazon.hidden = false;
      updateActions();
      hint.textContent = fallback;
      if (kindle && size <= kindle.maxBytes) setupDelivery(path, kindle.sender, signal);
      if (kindle && size > kindle.maxBytes) hint.textContent = 'Over the email limit. ' + fallback;
      if (size > 50000000 || !navigator.canShare?.({ files: [new File(['%PDF'], 'book.pdf', { type: 'application/pdf' })] })) return;
      share.hidden = share.disabled = false;
      share.textContent = 'Prepare for sharing';
      if (!kindle) hint.textContent = 'Prepare the PDF, then choose Kindle from the share menu.';
      share.onclick = async () => {
        share.disabled = true;
        hint.textContent = 'Preparing PDF…';
        try {
          const blob = await (await request(pdf.href, signal)).blob();
          if (signal.aborted) return;
          const files = [new File([blob], path.split('/').pop() + '.pdf', { type: 'application/pdf' })];
          if (!navigator.canShare({ files })) throw new Error('File sharing unavailable');
          share.textContent = 'Share PDF';
          share.disabled = false;
          hint.textContent = 'Select Share PDF, then choose Kindle. If Kindle is missing, use Amazon’s upload page below.';
          // A fresh click gives the browser the user activation required by Web Share.
          share.onclick = async () => {
            try { await navigator.share({ files, title: book.title }); }
            catch (error) {
              if (!signal.aborted && error.name !== 'AbortError') hint.textContent = fallback;
            }
          };
        } catch {
          if (!signal.aborted) {
            share.disabled = false;
            hint.textContent = 'Couldn’t prepare this file. ' + fallback;
          }
        }
      };
    }
    function showEpub(candidate, size) {
      epub.href = candidate + '/epub';
      epub.textContent = 'EPUB · ' + (size / 1e6).toFixed(1) + ' MB';
      epub.hidden = amazon.hidden = false;
      updateActions();
    }
    async function checkEditions(ids) {
      // Image-heavy scans can be hundreds of MB. Check for a text edition
      // before presenting one, without changing an active reader's URL.
      let large;
      for (const id of ids) {
        if (signal.aborted || checked.has(id)) continue;
        checked.add(id);
        const candidate = '/api/books/' + id;
        try {
          const response = await fetch(candidate, { signal });
          if (response.status === 404) continue;
          if (!response.ok) throw new Error('Edition unavailable');
          const files = await response.json();
          if (signal.aborted) return;
          if (!preferred && files.preferPdf) preferred = 'pdf';
          if (files.epubSize && epub.hidden && id !== book.omnibus) {
            if (files.epubSize <= 20000000) showEpub(candidate, files.epubSize);
            else if (!large || files.epubSize < large.size) large = { candidate, size: files.epubSize };
          }
          if (files.size && !metadata) {
            path = candidate;
            metadata = files;
            showPdf();
          }
          if (metadata && !epub.hidden) return;
          if (metadata && large && checked.size >= 4) break;
        } catch {
          if (signal.aborted) return;
          lookupFailed = true;
        }
      }
      if (!signal.aborted && epub.hidden && large) {
        const { epubReaderLimit } = await import('./book-reader.js');
        if (signal.aborted) return;
        epubDownloadOnly = large.size > epubReaderLimit;
        showEpub(large.candidate, large.size);
      }
    }
    epub.textContent = 'EPUB';
    try {
      await checkEditions([book.archiveEpub, ...book.pdfs, ...(book.alternates || [])].filter(Boolean));
      if ((!metadata || epub.hidden) && !signal.aborted && book.author && !book.seriesLabel) {
        const params = new URLSearchParams({ title: book.title.slice(0, 120), author: book.author.slice(0, 200) });
        try {
          const { ids } = await (await request('/api/books/editions?' + params, signal)).json();
          await checkEditions(ids);
        } catch { lookupFailed = true; }
      }
      if (signal.aborted) return;
      if (!metadata) {
        if (!links.childElementCount && book.id) addLink('View edition', 'https://archive.org/details/' + (book.archive || book.id));
        if (epub.hidden && !book.overdrive) {
          const term = [book.title, book.author?.split(/[;&]/)[0]].filter(Boolean).join(' ');
          addLink('Find at a library', 'https://www.overdrive.com/search?q=' + encodeURIComponent(term));
        }
        notice.textContent = !epub.hidden ? ''
          : book.overdrive ? 'English ebook · Borrow with a participating library card. Availability varies by library.'
          : lookupFailed ? 'Couldn’t check every edition. Reopen this book to retry.'
          : 'No public PDF or EPUB found for this title.';
        updateActions();
        extras.open = epub.hidden;
        return;
      }
    } catch {
      if (signal.aborted) return;
      hint.textContent = pdf.hidden ? 'Couldn’t load this edition. Please try again.' : fallback;
    }
  }

  function displayTitle(book) {
    return book.graphic && book.seriesLabel ? book.title.replace(/ \(Graphic Novel\)$/, '') : book.title;
  }

  function draw() {
    const top = grid.scrollTop;
    grid.replaceChildren();
    for (const book of books) {
      const tile = document.createElement('button');
      const cover = new Image();
      cover.alt = '';
      cover.loading = grid.childElementCount < 6 ? 'eager' : 'lazy';
      cover.decoding = 'async';
      cover.referrerPolicy = 'no-referrer';
      const candidates = bookCoverUrls(book);
      let small;
      const ready = () => {
        cover.onload = cover.onerror = null;
        cover.classList.add('ready');
        cover.dispatchEvent(new Event('coverready'));
      };
      const tryCover = () => {
        const url = candidates.shift();
        if (url) {
          cover.src = url;
          return;
        }
        cover.onload = ready;
        cover.onerror = null;
        cover.src = small || titlePage(book);
      };
      cover.onerror = tryCover;
      cover.onload = () => {
        const { naturalWidth: width, naturalHeight: height } = cover;
        if (width >= 140 && height >= 190) return ready();
        if (width >= 60 && height >= 85 && !small) small = cover.currentSrc;
        tryCover();
      };
      tryCover();
      const title = document.createElement('strong');
      title.textContent = displayTitle(book);
      const author = document.createElement('small');
      if (book.seriesLabel) {
        const credit = document.createElement('span');
        credit.textContent = authorLabel(book.author);
        author.replaceChildren((book.graphic ? 'Graphic novel ' : 'Book ') + book.volume, credit);
      } else author.textContent = authorLabel(book.author) || 'Unknown author';
      tile.title = [book.title, book.seriesLabel, authorLabel(book.author)].filter(Boolean).join(' — ');
      tile.setAttribute('aria-label', tile.title);
      tile.append(cover, title, author);
      tile.onclick = () => openBook(book, cover);
      grid.append(tile);
    }
    grid.scrollTop = top;
  }

  // Cross-check scan candidates against public file metadata in small batches.
  // Direct EPUB catalogs have no Archive metadata to check.
  async function checkDownloads(records, signal) {
    const queue = records.filter(book => !book.epub && !book.standard);
    const ready = new Set(records.filter(book => book.epub || book.standard));
    let failed = false;
    async function worker() {
      while (queue.length && !signal.aborted) {
        const book = queue.shift();
        const ids = new Set([book.archiveEpub, ...book.pdfs, ...(book.alternates || [])].filter(Boolean));
        for (const id of ids) {
          if (signal.aborted) return;
          try {
            const result = await fetch('/api/books/' + id, { signal });
            if (result.status === 404) continue;
            if (!result.ok) throw new Error('Unavailable');
            const files = await result.json();
            if (!files.size && (!files.epubSize || id === book.omnibus)) continue;
            book.pdfs = files.size ? [id, ...book.pdfs.filter(other => other !== id)] : [];
            book.archiveEpub = files.epubSize && id !== book.omnibus ? id : undefined;
            book.alternates = [...ids];
            ready.add(book);
            break;
          } catch { failed = true; }
        }
      }
    }
    await Promise.all(Array.from({ length: 3 }, worker));
    return { books: records.filter(book => ready.has(book)), failed };
  }

  async function load(number) {
    listing?.abort();
    listing = new AbortController();
    const { signal } = listing;
    if (number === 1) {
      books = [];
      grid.replaceChildren();
      shelf.scrollTop = grid.scrollTop = 0;
      for (let n = 0; n < 12; n++) {
        const skeleton = document.createElement('div');
        skeleton.className = 'book-skeleton';
        skeleton.setAttribute('aria-hidden', 'true');
        grid.append(skeleton);
      }
    }
    next.disabled = true;
    next.hidden = number === 1;
    next.textContent = 'Loading…';
    status.textContent = 'Searching books…';
    grid.setAttribute('aria-busy', 'true');
    try {
      const params = new URLSearchParams({ ...criteria, page: number });
      const data = await (await request('/api/books?' + params, signal)).json();
      if (signal.aborted) return;
      const previous = books.length;
      if (criteria.format === 'download') {
        const immediate = data.books.filter(book => book.epub || book.standard);
        if (immediate.length) {
          books = rankBooks(groupBooks([...books, ...immediate]), criteria.q, criteria.field);
          draw();
        }
        status.textContent = 'Checking downloadable editions…';
        const checked = await checkDownloads(data.books, signal);
        if (signal.aborted) return;
        data.books = checked.books;
        data.partial ||= checked.failed;
      }
      page = number;
      books = rankBooks(groupBooks([...books, ...data.books]), criteria.q, criteria.field);
      draw();
      const count = books.length.toLocaleString() + (books.length === 1 ? ' book' : ' books');
      status.textContent = books.length
        ? count + (criteria.age ? ' · Based on audience tags' : '') + (previous === books.length ? ' · No new titles on this page' : '')
        : 'No matches found. Try a different search or fewer filters.';
      if (data.partial && !books.length) status.textContent += ' Some catalogs are unavailable.';
      next.hidden = !data.next;
      next.textContent = 'Load more';
    } catch {
      if (signal.aborted) return;
      if (number === 1) grid.replaceChildren();
      status.textContent = 'Couldn’t load books. Try again.';
      next.hidden = false;
      next.textContent = 'Retry';
      page = number - 1;
    } finally {
      if (!signal.aborted) {
        grid.removeAttribute('aria-busy');
        next.disabled = false;
      }
    }
  }

  function runSearch() {
    criteria = { q: input.value.trim() };
    for (const control of filters.querySelectorAll('[name]')) criteria[control.name] = control.value;
    const activeFilters = [...filters.querySelectorAll('[name]')].filter(control => control.value && control.value !== 'all').length;
    toggle.textContent = activeFilters ? 'Filters (' + activeFilters + ')' : 'Filters';
    clear.hidden = !(criteria.q || criteria.field !== 'all' || criteria.genre || criteria.age || criteria.year || criteria.format);
    input.setCustomValidity('');
    if (criteria.field === 'isbn' && criteria.q && !/^(?:\d{9}[0-9X]|\d{13})$/i.test(criteria.q.replace(/[- ]/g, ''))) {
      input.setCustomValidity('Enter a 10 or 13 digit ISBN.');
      input.reportValidity();
      return;
    }
    if (year.value && !/^[12]\d{3}$/.test(year.value)) {
      year.setCustomValidity('Enter a four-digit publication year.');
      year.reportValidity();
      return;
    }
    year.setCustomValidity('');
    void load(1);
  }

  trigger.classList.remove('hidden');
  trigger.onclick = () => {
    closeMenu();
    shelf.showModal();
    if (!books.length) runSearch();
  };
  search.onsubmit = event => {
    event.preventDefault();
    toggle.setAttribute('aria-expanded', 'false');
    runSearch();
  };
  const placeholders = { all: 'Search books or authors', title: 'Search book titles', author: 'Search authors', isbn: 'Enter ISBN' };
  filters.onchange = () => {
    const field = filters.querySelector('[name=field]').value;
    input.placeholder = placeholders[field];
    if (field === 'isbn' && !/^(?:\d{9}[0-9X]|\d{13})$/i.test(input.value.replace(/[- ]/g, ''))) {
      input.select();
      clear.hidden = false;
      return;
    }
    runSearch();
  };
  input.oninput = () => input.setCustomValidity('');
  year.oninput = () => year.setCustomValidity('');
  year.onkeydown = event => { if (event.key === 'Enter') year.blur(); };
  clear.onclick = () => {
    filters.querySelectorAll('select').forEach(select => { select.selectedIndex = 0; });
    year.value = input.value = '';
    input.placeholder = placeholders.all;
    input.focus();
    runSearch();
  };
  next.onclick = () => load(page + 1);
  shelf.onclose = () => listing?.abort();
  details.onclose = () => {
    selection?.abort();
    delivery.onsubmit = null;
    address.value = '';
    feedback.textContent = '';
    share.onclick = null;
  };
}
