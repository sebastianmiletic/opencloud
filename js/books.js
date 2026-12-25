import { groupBooks } from './book-works.js';

async function request(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('Book request failed: ' + response.status);
  return response;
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
    byId('bookTitle').textContent = book.title;
    byId('bookAuthor').textContent = [book.author, book.year].filter(Boolean).join(' · ');
    byId('bookCover').src = image.src;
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
    if (book.work) addLink('Book details', 'https://openlibrary.org' + book.work);
    if (book.gutenberg) addLink('Read online', 'https://www.gutenberg.org/ebooks/' + book.gutenberg);
    if (book.apple) addLink('Apple Books', 'https://books.apple.com/us/book/id' + book.apple);
    if (book.doi) addLink('Publisher', 'https://doi.org/' + book.doi);
    if (!links.childElementCount && book.listing) addLink('Book listing', 'https://rary.z-lib.id/book/' + book.listing);
    const epub = byId('bookEpub');
    epub.hidden = !book.epub;
    if (book.epub) epub.href = 'https://www.gutenberg.org/ebooks/' + book.epub + '.epub3.images';
    address.disabled = remember.disabled = false;
    delivery.hidden = pdf.hidden = share.hidden = amazon.hidden = true;
    share.onclick = null;
    details.showModal();
    details.scrollTop = 0;
    hint.textContent = book.epub ? 'Download the EPUB, then upload it on Amazon’s Send to Kindle page.' : 'No public download found for this book.';
    amazon.hidden = !book.epub;
    if (!book.id) return;
    hint.textContent = 'Checking PDF availability…';
    try {
      let metadata;
      for (const id of book.pdfs.slice(0, 4)) {
        path = '/api/books/' + id;
        try {
          metadata = await (await request(path, signal)).json();
          break;
        } catch {
          if (signal.aborted) return;
        }
      }
      if (!metadata || signal.aborted) throw new Error('No PDF');
      const { size, kindle } = metadata;
      addLink('PDF edition', 'https://archive.org/details/' + path.split('/').pop());
      pdf.href = path + '/pdf';
      pdf.textContent = 'Download PDF · ' + (size / 1e6).toFixed(1) + ' MB';
      pdf.hidden = amazon.hidden = false;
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
          const files = [new File([blob], book.id + '.pdf', { type: 'application/pdf' })];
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
    } catch {
      if (signal.aborted) return;
      hint.textContent = book.epub ? 'The PDF is unavailable. You can download the EPUB.' : 'No public PDF available for these editions.';
      if (!links.childElementCount) addLink('View edition', 'https://archive.org/details/' + book.id);
    }
  }

  function draw() {
    const top = grid.scrollTop;
    grid.replaceChildren();
    for (const book of books) {
      const tile = document.createElement('button');
      const cover = new Image();
      cover.alt = '';
      cover.loading = 'lazy';
      cover.onerror = () => {
        cover.onerror = null;
        cover.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 180"><path d="M60 71Q43 61 22 66V117Q43 112 60 122Q77 112 98 117V66Q77 61 60 71V122" stroke="#aaa" stroke-width="3" fill="none"/></svg>');
      };
      if (book.cover) cover.src = 'https://covers.openlibrary.org/b/id/' + book.cover + '-M.jpg?default=false';
      else if (book.gutenberg) cover.src = 'https://www.gutenberg.org/cache/epub/' + book.gutenberg + '/pg' + book.gutenberg + '.cover.medium.jpg';
      else if (book.art) cover.src = book.art;
      else if (book.isbn) cover.src = 'https://covers.openlibrary.org/b/isbn/' + book.isbn + '-M.jpg?default=false';
      else if (book.id) cover.src = 'https://archive.org/services/img/' + book.id;
      else cover.onerror();
      const title = document.createElement('strong');
      title.textContent = book.title;
      const author = document.createElement('small');
      author.textContent = [book.author, book.year].filter(Boolean).join(' · ');
      tile.append(cover, title, author);
      if (book.id || book.epub) {
        const formats = document.createElement('span');
        formats.textContent = [book.id && 'PDF', book.epub && 'EPUB'].filter(Boolean).join(' · ');
        tile.append(formats);
      }
      tile.onclick = () => openBook(book, cover);
      grid.append(tile);
    }
    grid.scrollTop = top;
  }

  async function load(number) {
    listing?.abort();
    listing = new AbortController();
    const { signal } = listing;
    if (number === 1) {
      books = [];
      grid.replaceChildren();
      shelf.scrollTop = grid.scrollTop = 0;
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
      page = number;
      const previous = books.length;
      books = groupBooks([...books, ...data.books]);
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
    if (!grid.childElementCount) runSearch();
  };
  search.onsubmit = event => { event.preventDefault(); runSearch(); };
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
