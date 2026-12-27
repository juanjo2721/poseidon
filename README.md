# Poseidon · Event page checker

[![Tests](https://github.com/juanjo2721/poseidon/actions/workflows/test.yml/badge.svg)](https://github.com/juanjo2721/poseidon/actions/workflows/test.yml)

**Live demo:** [English](https://juanjo2721.github.io/poseidon/) · [Español](https://juanjo2721.github.io/poseidon/es/)

Poseidon checks a race event page **before it is published**. You enter the correct event
details (the *brief*), add the page content, and it lists every problem it finds: wrong
dates and weekdays, distances that are missing, prices that don't match, broken images,
missing alt text, empty or vague links and leftover placeholder text. Each problem says what
was expected, what was found and how to fix it, and the report can be exported as CSV or PDF.

It is the content-QA step I do by hand when I publish race pages, turned into a repeatable
checklist. Poseidon is part of **Cronos**, a set of tools that digitise race operations:

| Tool | What it does | Stack |
|---|---|---|
| [Zeus](https://github.com/juanjo2721/Zeus_compilacion_Windows--3-) | Bib and timing-chip inventory | Python, CustomTkinter, SQLite |
| Hades | Web app | Google Apps Script |
| **Poseidon** | Event page quality checker | HTML, CSS, JavaScript |

## Try it

Click **Try the sample event**. It loads a fictional race with 15 planted mistakes and runs
the check. Tested on the content of a real published half-marathon page, Poseidon gave 9
warnings (among them the event end time, missing alt text, an unnamed rules link, an empty
link and inconsistent ticket names) and no false errors.

## How to use it

1. **Event brief**: the correct details. Name, date, start/end time, venue, and each
   distance with its price and start time. Save it as JSON to reuse it later.
2. **Page content**, in one of two ways:
   - **Upload the saved page**: in the browser, <kbd>Ctrl</kbd>+<kbd>S</kbd> → “Webpage,
     Complete”. This keeps the schema.org data that search engines read.
   - **Paste the content**: select the event content, copy, and paste. The browser
     copies the HTML, so links and images are kept.
3. **Ticket list** (optional): copy the list from the “buy ticket” window and paste it. On
   many platforms prices per distance only appear there.
4. **Run check**: you get a status, a 0–100 score and the list of issues.

## Run it locally

No build step and no dependencies. ES modules need a local server (they don't load from
`file://`):

```bash
python -m http.server 8000     # then open http://localhost:8000
npm test                       # runs the tests (Node 20+)
```

## How it works

```
 brief (form) ─┐
 page HTML ────┼─► parser.js ─► page object ─► rules.js ─► results ─► report.js ─► score, CSV
 tickets ──────┘   (DOMParser)   + images.js    (24 checks)                └► app.js renders the report
```

| File | Role |
|---|---|
| `js/text.js` | Pure helpers that read Spanish text: dates, times, guaraní prices, distances, ticket lists |
| `js/parser.js` | Turns HTML into a plain object: text, title, images, links, schema.org data |
| `js/images.js` | Loads each image to see whether it works |
| `js/rules.js` | The checks. Each rule is `{ id, category, title, run(ctx) → issues[] }` |
| `js/report.js` | Score, status and CSV export |
| `js/app.js` | Form, file upload, paste handling and the report UI |
| `js/i18n.js` | Picks English or Spanish from the page's `lang` attribute |
| `js/sample.js` | The fictional demo event |

### Design decisions

- **Compare against a brief, not just look for blanks.** A page can be complete and still be
  wrong. Comparing it against the correct data catches “the page says Gs. 140.000, the brief
  says Gs. 150.000”.
- **Rules are pure functions.** They get plain data and return plain issues, with no DOM.
  That makes them easy to test in Node and easy to extend. Adding a check means adding one
  object to `RULES`.
- **One error blocks publishing.** The score shows overall quality, but the status depends
  on errors. A page with the wrong date is “Not ready” even if it scores 90.
- **Pasted HTML is never rendered.** Content is parsed with `DOMParser`, which doesn't run
  scripts, and the report is built with `textContent`. That way a pasted page can't inject
  code into Poseidon (XSS).
- **Only the event content is checked.** If the page has a `<main>` element, the platform's
  menu and footer are ignored.
- **Two languages, one codebase.** `index.html` (English) and `es/index.html` (Spanish) load
  the same JavaScript. Each message is written once as `t('English', 'Español')`, so a fix or
  a new rule reaches both versions.
- **Everything runs in the browser.** Nothing is uploaded. The only requests are image loads.

## Checks

| Category | Errors (must fix) | Warnings (review) | Notes |
|---|---|---|---|
| Event brief | Required field or price missing, event in the past, registration closes after the event | Duplicate distance | |
| Required content | Event name or venue missing | No contact, no rules (reglamento) link | |
| Dates & times | Event date or start time missing, impossible date, wrong weekday, distance start time differs | Event ends too early for its longest distance (7 min/km), registration close or kit pickup date missing | Start time not found next to a distance |
| Distances & prices | Distance missing from the page, no ticket for a distance, ticket price differs, “Desde” price is not the lowest | Extra distance or unknown price on the page | |
| Consistency | | Mixed capitalization in ticket names | Mixed formats (`21 km` / `21km`, `Gs.` / `Gs`) |
| Structured data | Date, time or prices in schema.org differ from the brief | Name, end time, venue or ticket count differ | |
| Images | Image does not load | No alt text, slow to load | Image could not be tested |
| Links | Empty or `#` link, malformed URL, invalid email, private/admin URL | `http://`, no accessible name, vague text (“clic aquí”) | Google Drive link: check sharing |
| Text | Placeholder text (Lorem ipsum, TBD, XXX) | “Por confirmar”, repeated words, common missing accents | |

**Score:** 100 − 10 per error − 3 per warning (notes don't count).
**Status:** any error → *Not ready*; only warnings → *Needs review*; none → *Ready to publish*,
unless some checks could not be done, which the status says.

**Not checked is not passed.** When a check lacks the data it needs (no ticket list, no kit
pickup date in the brief…), the report lists it under *Checks not done* with the reason.
Early versions counted those as passed; testing with a real saved page exposed it.

## Limitations

- **Pasting a link doesn't work yet.** Browsers block a page from reading another site's
  HTML (CORS), so Poseidon can't fetch a URL on its own. Many event platforms also build the
  page with JavaScript after it loads, so a simple server-side fetch wouldn't see the
  content either.
- **Links are checked for format, not for 404s,** for the same CORS reason. Images can be
  tested because browsers allow loading images from other sites.
- **Spelling** covers a short glossary of common missing accents, not full spell checking.
- A page saved with Ctrl+S points images to local copies. Poseidon tests them when the
  original address is kept in another attribute; otherwise they are reported as not tested.

## Roadmap

- [ ] Check by URL through a small headless-browser service that renders the page
- [ ] Link status (404) checks through the same service
- [ ] Full spell checking (LanguageTool API)
- [ ] Import the brief from Zeus (event, distances and bib ranges as JSON)
- [ ] History of checks per event, to show improvement before publishing
- [ ] Rule presets per platform (Eventrid, WordPress, Drupal)

## License

[MIT](LICENSE)
