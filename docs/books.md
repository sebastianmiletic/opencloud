# Books on OpenCloud web

The profile menu opens Books. OpenCloud checks Internet Archive metadata for public PDF and EPUB files, including language-specific collections. Private, restricted and encrypted editions are excluded. Kindle email uses verified PDF editions.

Search for **Wings of Fire** to browse the novels followed by the graphic adaptations, or **Wings of Fire graphic novel 2** for a specific volume. Each volume has its own reading position. For other series, search uses catalog titles, edition subtitles, author credits and readership to identify related volumes.

Illustrated volumes open in PDF when available unless you chose another format. On recognized scanned EPUBs, **Scanned pages** defaults to **Page image** for full-page illustrations. Choose **Include text** in reader settings to restore the machine-read text.

## Enable Kindle email on Render

1. Verify a sending domain in Resend and create a sending-only API key for that domain.
2. In the opencloud-web service environment, set `RESEND_API_KEY` and `KINDLE_FROM_EMAIL`. Use a plain sender address on the verified domain. Keep the key server-side. The sender address is displayed to readers.
3. Deploy the service with its existing Supabase URL and anonymous key. Local Vite development reads the same names from .env.
4. Open a book under 28 MB. Add the displayed sender to Amazon’s Approved Personal Document Email List under Personal Document Settings. Enter the device’s @kindle.com address and choose Send to Kindle. Remembering the address is optional and scoped to the signed-in account on that browser.

Without both mail settings, readers can still download PDFs and use Amazon’s upload page. The email size allowance accounts for encoding overhead. Resend retrieves the public PDF from Internet Archive and receives the Kindle address and archive identifier. A queued email means Resend accepted the request. Amazon may still require confirmation or reject a document.

Each server process allows up to ten delivery attempts per hour per active user or recipient and sixty total. These counters reset on restart. Identical requests in the same five-minute window use the same provider idempotency key.

Run `node --test tests/books.test.mjs` for mocked provider checks. For a live check use a consenting recipient, confirm email acceptance in Resend and check that the document appears in their Kindle library.

## Unified search

Each search combines Internet Archive, Open Library, public .id listings, Project Gutenberg, Apple Books and Crossref. A failed or slow response does not discard results from other catalogs. Search terms are sent to the remote catalogs. The server caches responses for five minutes and refreshes the public Gutenberg catalog at most once a day while running. The first search may finish before that catalog loads.

Matching identifiers and normalized titles with compatible author credits group editions together, including across Load more requests. Different authors may have books with identical titles. Missing metadata can cause imperfect matches. The catalog checks alternate scans and searches by title and author if the first search did not identify a public PDF. Gutenberg offers EPUB downloads. Other records can link to a publisher or catalog without a public download.

Title, author and ISBN constrain the query. Genre and reading age use catalog subjects and audience tags. These are discovery aids and do not constitute verified content ratings. Entries without matching audience tags are excluded when filtering by age. Publication year uses the year supplied by each catalog, which may describe a work or an individual edition.

## In-app reader

Open a book with a public file and choose Read now. When both formats are available, use the format selector beside the reading button. Tap the reading area or press Space to hide or restore the floating controls. Swipe left to advance and right to go back. The arrow keys, Page Up, Page Down and footer buttons also turn pages. Zoomed PDFs can be panned when wider than the screen.

Reading settings include night, paper and sepia themes, size controls and slide, fade or disabled transitions. The reader respects reduced motion. Book mode uses facing pages on wide displays. EPUB also offers full-width pages, vertical scrolling, font and line spacing adjustments. PDF offers Fit page and Fit width. The slider and number field jump between sections in EPUB and pages in PDF. The back button or Escape returns to details.

Reading preferences, progress and the preferred format are stored locally for each account. Clearing browser storage removes them. The reader displays EPUB text and embedded raster images with its own layout. Publisher scripts, remote images and complex fixed layouts are not supported. EPUBs exceeding 128 MiB compressed or expanded can still be downloaded. PDF.js assets and fonts ship with the web build.

## Download coverage

Open Library can supply Project Gutenberg identifiers and links to public scans for matching editions. Archive metadata is checked before exposing each scan. The details view keeps alternate EPUBs across grouped results and continues looking for a missing format while the first available file is usable. Gutenberg downloads try EPUB 3, then older illustrated and plain EPUB versions.

Where neither format is public, the details view offers a library search. The English translation of Fernando Aramburu’s Homeland has direct library links for Pan Macmillan and Knopf. Loan availability depends on the library. The Spanish Patria remains a separate entry.

Choose **Downloadable** in the format filter to see EPUB catalog entries and public Archive files. EPUB catalog results can appear while Archive metadata checks run. This filter checks listings and file metadata. A provider can still withdraw a file or fail during transfer. Standard Ebooks is searched alongside the other catalogs for unfiltered, title and author searches. When Gutenberg also has the book, the extra EPUB is linked under book details.

For books with a DOI, OpenCloud checks DOAJ and CORE for exact DOI matches. Set CORE_API_KEY for authenticated requests and UNPAYWALL_EMAIL to enable Unpaywall with a service contact address. These server-only settings are optional. HTTPS publisher links open separately and do not count as downloadable books.

Search ranks exact titles and title-plus-author matches first. The same ranking runs after each new page. File availability, catalog coverage and edition counts help order similar matches. The default Gutenberg shelf starts with a selection of complete classics. Archive collection and title filters remove common game scans, manuals, magazines and court filings. Classification depends on catalog metadata.

If a public Archive download fails before streaming starts, OpenCloud tries up to three eligible files of that format from the same record. Where a matching Standard Ebooks edition is present it can also serve as a fallback for Gutenberg.

Popular searches use Open Library reading logs, edition counts and author matches. On the first page, matching series can include volumes whose own titles omit the series name. OpenCloud checks up to ten missing volume titles together in a second Archive request. The original Percy Jackson series, Tolkien’s trilogy and Sarah J. Maas series have explicit ordering for searches such as PJO, LOTR and ACOTAR. These records alone do not confer download availability. Individual Tolkien volumes may link to the complete trilogy PDF, labelled in the details view.

When an Archive EPUB is larger than 20 MB, the details view looks for a smaller alternative before presenting it. Large files can still take longer to load or exceed the reader’s memory limit.

## Catalog and covers

The shelf uses Open Library work metadata and the Covers API, with Apple Books and other ebook catalogs filling gaps. Browse starts with popular fiction. A work can have multiple editions, and the first publication year and edition count describe the work. A particular downloaded edition may have a different cover or publication year. Catalog title, author and edition identifiers connect the display record to available files.

When four or more catalog entries match, the default shelf omits unlinked scan listings. Format filters such as Downloadable still include those listings. Searches with sparse catalog coverage retain additional results. Select a book to see available file formats, sizes and borrowing options.

## Continue and reading controls

On web, the home Continue row includes books after ten distinct pages have been displayed in the same edition and format. PDF pages count individually, including both sides of a spread. EPUB uses the pages within each section, or viewport-sized intervals in scroll mode. Changing the layout or text size can move page boundaries. The threshold starts with the new reader because older checkpoints stored only the last position. Selecting a book reopens the saved format and position. Progress stays on this browser for the current account.

In Reading settings, Turn folds a page over the next one and respects reduced motion. The text slider adjusts EPUB type from 14 to 40 pixels. PDF uses 70 to 300 percent zoom for the complete fixed page.
