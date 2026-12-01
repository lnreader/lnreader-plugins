# AO3 fixtures

Real pages saved from `archiveofourown.org` on 2026-12-02, used by
`scripts/test-ao3.js`. They are captured **as a guest** (no AO3 session) with
the same request shape the plugin sends, so the parsers are tested against the
page a normal install actually receives.

`<style>` and `<script>` blocks are removed after capture: they are ~80% of the
bytes (mostly workskin CSS) and no parser selector reads them. Everything the
plugin queries — byline, `dl.stats`, `.summary`, `#chapters`, `ol.index`, the
login page and the adult interstitial — is untouched.

| File | Request | Covers |
|---|---|---|
| `chapter-10057010.html` | `/works/10057010/chapters/22409387?view_adult=true` | 58 `a[rel="author"]` links (byline + translations), stats, summary plus a note blockquote |
| `navigate-10057010.html` | `/works/10057010/navigate?view_adult=true` | 188 chapter rows |
| `work-97039671.html` | `/works/97039671/chapters/259407686?view_adult=true` | co-written, two creators |
| `work-97088591.html` | `/works/97088591/chapters/259545856?view_adult=true` | anonymous (`Anonymous`, zero author links) |
| `work-97099316.html` | `/works/97099316?view_adult=true` | one-shot: no `dt.status`, no chapter index |
| `restricted-29870862.html` | `/works/29870862?view_adult=true` | guest login page, `restricted=true`, no `#chapters` |
| `adult-gate-10057010.html` | `/works/10057010` | adult interstitial, `HTTP 200`, no `#chapters` |

The chapter pages are used where a work page would be: AO3 redirects
`/works/{id}?view_adult=true` to `/works/{id}/chapters/{first}` **without the
query string**, which drops the gate bypass and serves the interstitial. The
plugin only avoids this because it also sends `Cookie: view_adult=true`.
Capturing the chapter URL keeps the fixture on the content page.

Regenerate with a guest browser: `fetch(url, { credentials: 'omit' })`, then
save the response body as the file name above.
