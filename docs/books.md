# Books on OpenCloud web

The profile menu opens a live Internet Archive catalog. OpenCloud checks the selected edition for a public Text PDF before download or delivery.

## Enable Kindle email on Render

1. Verify a sending domain in Resend and create a sending-only API key for that domain.
2. In the opencloud-web service environment, set `RESEND_API_KEY` and `KINDLE_FROM_EMAIL`. Use a plain sender address on the verified domain. Keep the key server-side. The sender address is displayed to readers.
3. Deploy the service with its existing Supabase URL and anonymous key. Local Vite development reads the same names from .env.
4. Open a book under 28 MB. Add the displayed sender to Amazon’s Approved Personal Document Email List under Personal Document Settings. Enter the device’s @kindle.com address and choose Send to Kindle. Remembering the address is optional and scoped to the signed-in account on that browser.

Without both mail settings, readers can still download PDFs and use Amazon’s upload page. The email size allowance accounts for encoding overhead. Resend retrieves the public PDF from Internet Archive and receives the Kindle address and archive identifier. A queued email means Resend accepted the request. Amazon may still require confirmation or reject a document.

Each server process allows up to ten delivery attempts per hour per active user or recipient and sixty total. These counters reset on restart. Identical requests in the same five-minute window use the same provider idempotency key.

Run `node --test tests/books.test.mjs` for mocked provider checks. For a live check use a consenting recipient, confirm email acceptance in Resend and check that the document appears in their Kindle library.

## Catalog selection

Auto searches Internet Archive for PDFs first. If it returns no matches or cannot respond, Auto tries Open Library. Open Library results describe works and may have no downloadable edition. Use Find PDF editions to look for a matching scan. Switching catalogs preserves the search text. If a provider fails during pagination, the alternate catalog starts on its first page. New searches in Auto retry Internet Archive.

The server uses fixed source URLs and validates responses. A mirror status page reporting HTTP success cannot establish that book search or file downloads work.

The final fallback uses the public search listings at rary.z-lib.id. This third-party index supplies metadata only. OpenCloud never forwards user credentials or treats its download buttons as PDF files. The source is marked Z-Library (.id) in results. Searches are sent to each catalog attempted. Select a catalog directly to search it first.
