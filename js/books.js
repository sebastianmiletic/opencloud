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
  const prev = byId('bookPrev');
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
  const editions = byId('bookEditions');
  const sources = byId('bookSources').querySelectorAll('button');
  const input = search.querySelector('input');
  let source = 'auto';
  let currentSource;
  let page = 1;
  let query = '';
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

  function switchSource(value, text = input.value) {
    source = value;
    for (const button of sources) button.setAttribute('aria-pressed', String(button.dataset.source === source));
    input.value = text.slice(0, 120);
    query = input.value.trim();
    void load(1, source);
  }
  for (const button of sources) button.onclick = () => switchSource(button.dataset.source);

  async function openBook(book, image) {
    selection?.abort();
    selection = new AbortController();
    const { signal } = selection;
    const path = '/api/books/' + book.id;
    byId('bookTitle').textContent = book.title;
    byId('bookAuthor').textContent = [book.author, book.year].filter(Boolean).join(' · ');
    const link = byId('bookSource');
    link.href = book.work ? 'https://openlibrary.org' + book.work : 'https://archive.org/details/' + book.id;
    link.textContent = book.work ? 'View on Open Library ↗' : 'View edition ↗';
    byId('bookCover').src = image.src;
    editions.hidden = !!book.id;
    editions.textContent = 'Find PDF editions';
    editions.onclick = () => {
      details.close();
      switchSource(book.id ? 'library' : 'archive', book.title);
    };
    if (book.listing) {
      link.href = 'https://rary.z-lib.id/book/' + book.listing;
      link.textContent = 'View third-party listing ↗';
    }
    address.disabled = remember.disabled = false;
    delivery.hidden = pdf.hidden = share.hidden = amazon.hidden = true;
    share.onclick = null;
    hint.textContent = 'Checking PDF availability…';
    details.showModal();
    details.scrollTop = 0;
    if (!book.id) {
      hint.textContent = 'Search Internet Archive for downloadable editions of this title.';
      return;
    }
    try {
      const { size, kindle } = await (await request(path, signal)).json();
      if (signal.aborted) return;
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
      hint.textContent = 'No public PDF available for this edition.';
      editions.textContent = 'Search Open Library';
      editions.hidden = false;
    }
  }

  async function load(number, requested = currentSource || source) {
    listing?.abort();
    listing = new AbortController();
    const { signal } = listing;
    grid.replaceChildren();
    page = number;
    shelf.scrollTop = grid.scrollTop = 0;
    prev.disabled = next.disabled = true;
    byId('bookPage').textContent = '';
    status.textContent = 'Searching books…';
    grid.setAttribute('aria-busy', 'true');
    try {
      const params = new URLSearchParams({ q: query, page, source: requested });
      const data = await (await request('/api/books?' + params, signal)).json();
      if (signal.aborted) return;
      currentSource = data.source;
      if (data.fallback) page = 1;
      const library = currentSource === 'library';
      const label = currentSource === 'index' ? 'Z-Library (.id)' : library ? 'Open Library' : 'Internet Archive';
      const reason = data.fallback === 'empty' ? 'No matching PDFs. ' : data.fallback ? 'Catalog unavailable. Showing ' : '';
      const count = data.total === null ? (query ? 'Catalog listings' : 'Classics') : query ? data.total.toLocaleString() + ' results' : library ? 'Fiction' : 'Popular books';
      status.textContent = data.books.length ? reason + label + ' · ' + count : 'No matches in ' + label + '. Try another title or author.';
      for (const book of data.books) {
        const tile = document.createElement('button');
        const cover = new Image();
        cover.alt = '';
        cover.loading = 'lazy';
        cover.onerror = () => {
          cover.onerror = null;
          cover.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 180"><path d="M60 71Q43 61 22 66V117Q43 112 60 122Q77 112 98 117V66Q77 61 60 71V122" stroke="#aaa" stroke-width="3" fill="none"/></svg>');
        };
        if (book.cover) cover.src = 'https://covers.openlibrary.org/b/id/' + book.cover + '-M.jpg?default=false';
        else if (book.isbn) cover.src = 'https://covers.openlibrary.org/b/isbn/' + book.isbn + '-M.jpg?default=false';
        else if (book.id) cover.src = 'https://archive.org/services/img/' + book.id;
        else cover.onerror();
        const title = document.createElement('strong');
        title.textContent = book.title;
        const author = document.createElement('small');
        author.textContent = [book.author, book.year].filter(Boolean).join(' · ');
        tile.append(cover, title, author);
        tile.onclick = () => openBook(book, cover);
        grid.append(tile);
      }
      next.disabled = !data.next;
      byId('bookPage').textContent = 'Page ' + page;
    } catch {
      if (!signal.aborted) status.textContent = 'Search unavailable. Check your search terms and try again.';
    } finally {
      if (!signal.aborted) {
        grid.removeAttribute('aria-busy');
        prev.disabled = page <= 1;
      }
    }
  }

  trigger.classList.remove('hidden');
  trigger.onclick = () => {
    closeMenu();
    shelf.showModal();
    if (!grid.childElementCount) void load(page);
  };
  search.onsubmit = event => {
    event.preventDefault();
    switchSource(source);
  };
  prev.onclick = () => load(page - 1);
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
