// Connects the page (form, buttons, report) to the parser, the rules and the report.

import { parsePage } from './parser.js';
import { checkImages } from './images.js';
import { runRules } from './rules.js';
import { summarize, toCsv } from './report.js';
import { parseTickets, formatGs } from './text.js';
import { SAMPLE_BRIEF, SAMPLE_PAGE, SAMPLE_TICKETS } from './sample.js';

const $ = (selector) => document.querySelector(selector);
const form = $('#check-form');
const rows = $('#distance-rows');

// What the user gave us for step 2. `html` is kept as text and only ever parsed with
// DOMParser: it is never inserted into this page, so pasted scripts cannot run here.
const pageInput = { html: '', source: '', baseUrl: undefined };
let lastResults = null;
let lastBrief = null;

/* ---------------------------------------------------------------- Helpers */

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const child of children) if (child != null) node.append(child);
  return node;
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = el('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function slug(text) {
  return String(text || 'event').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'event';
}

/** Plain text pasted without formatting becomes simple paragraphs. */
function textToHtml(text) {
  const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return text.split(/\r?\n/).filter((l) => l.trim()).map((l) => `<p>${escape(l)}</p>`).join('\n');
}

/* --------------------------------------------------------------- Step 1 */

function addDistanceRow(distance = {}) {
  // Prefixed names, so "d-startTime" never collides with the event's own "startTime" field.
  const input = (name, attrs) => el('input', { name: `d-${name}`, ...attrs });
  const row = el('tr', {},
    el('td', {}, input('label', { value: distance.label ?? '', placeholder: '10 km', ariaLabel: 'Name on the page' })),
    el('td', {}, input('km', { type: 'number', min: '0', step: '0.1', value: distance.km ?? '', ariaLabel: 'Kilometres' })),
    el('td', {}, input('price', { type: 'number', min: '0', step: '1000', value: distance.price ?? '', ariaLabel: 'Price in guaraníes' })),
    el('td', {}, input('startTime', { type: 'time', value: distance.startTime ?? '', ariaLabel: 'Start time' })),
    el('td', {}, el('button', {
      type: 'button', className: 'button-icon', textContent: '×', ariaLabel: 'Remove this distance',
      onclick: () => { row.remove(); if (!rows.children.length) addDistanceRow(); },
    })),
  );
  rows.append(row);
  return row;
}

function readBrief() {
  const data = new FormData(form);
  const value = (name) => String(data.get(name) ?? '').trim();
  const distances = [...rows.children].map((row) => {
    const get = (name) => row.querySelector(`[name="d-${name}"]`).value.trim();
    return {
      label: get('label'),
      km: get('km') === '' ? null : Number(get('km')),
      price: get('price') === '' ? null : Number(get('price')),
      startTime: get('startTime'),
    };
  }).filter((d) => d.label || d.km || d.price || d.startTime);
  return {
    name: value('name'), date: value('date'), startTime: value('startTime'), endTime: value('endTime'),
    venue: value('venue'), registrationClose: value('registrationClose'), kitPickup: value('kitPickup'),
    contact: value('contact'), distances,
  };
}

function fillBrief(brief) {
  for (const name of ['name', 'date', 'startTime', 'endTime', 'venue', 'registrationClose', 'kitPickup', 'contact']) {
    form.elements[name].value = brief[name] ?? '';
  }
  rows.replaceChildren();
  (brief.distances?.length ? brief.distances : [{}]).forEach(addDistanceRow);
}

$('#add-distance').addEventListener('click', () => addDistanceRow().querySelector('input').focus());

$('#save-brief').addEventListener('click', () => {
  const brief = readBrief();
  download(`${slug(brief.name)}-brief.json`, JSON.stringify(brief, null, 2), 'application/json');
});

$('#brief-file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  try {
    fillBrief(JSON.parse(await file.text()));
  } catch {
    showFormError('That file is not a valid brief (.json).');
  }
  event.target.value = '';
});

/* --------------------------------------------------------------- Step 2 */

function setPage(html, source, baseUrl) {
  Object.assign(pageInput, { html, source, baseUrl });
  const status = $('#page-status');
  if (!html.trim()) {
    status.textContent = 'No page content yet.';
    status.classList.remove('is-ready');
    return;
  }
  // Quick preview of what was captured, so the user knows the copy worked.
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const images = doc.querySelectorAll('img').length;
  const links = doc.querySelectorAll('a[href]').length;
  status.textContent = `${source}: ${images} image(s) and ${links} link(s) captured.`;
  status.classList.add('is-ready');
}

$('#page-file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  $('#page-paste').value = '';
  setPage(await file.text(), `Saved page “${file.name}”`);
});

$('#page-paste').addEventListener('paste', (event) => {
  const html = event.clipboardData.getData('text/html');
  if (!html) return; // Plain text: let it paste normally; the input handler takes it.
  event.preventDefault();
  $('#page-paste').value = event.clipboardData.getData('text/plain');
  setPage(html, 'Pasted content');
});

$('#page-paste').addEventListener('input', (event) => {
  const text = event.target.value;
  const looksLikeHtml = /^\s*</.test(text);
  setPage(looksLikeHtml ? text : textToHtml(text), looksLikeHtml ? 'Pasted HTML' : 'Pasted text (no links or images)');
});

/* --------------------------------------------------------------- Step 3 */

$('#tickets').addEventListener('input', (event) => {
  const tickets = parseTickets(event.target.value);
  $('#tickets-status').textContent = tickets.length
    ? `Read ${tickets.length} ticket(s): ${tickets.map((t) => `${t.name} (${formatGs(t.price)})`).join(' · ')}`
    : event.target.value.trim() ? 'No prices found yet. Each ticket needs a price like “Gs. 150.000”.' : '';
});

/* ------------------------------------------------------------- Running */

function showFormError(message) {
  $('#form-error').textContent = message;
}

function validate(brief) {
  for (const input of form.querySelectorAll('[required]')) {
    input.setAttribute('aria-invalid', String(!input.value.trim()));
  }
  if (!pageInput.html.trim()) return 'Add the page content in step 2.';
  if (!brief.name || !brief.date || !brief.startTime || !brief.venue) return 'Fill in the required fields of the brief (marked *).';
  if (!brief.distances.length) return 'Add at least one distance to the brief.';
  return '';
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const brief = readBrief();
  const problem = validate(brief);
  showFormError(problem);
  if (problem) return;

  const button = $('#run');
  button.disabled = true;
  button.textContent = 'Checking images…';
  try {
    const page = parsePage(pageInput.html, { baseUrl: pageInput.baseUrl });
    await checkImages(page.images);
    const ctx = { brief, page, tickets: parseTickets($('#tickets').value), today: todayIso() };
    lastResults = runRules(ctx);
    lastBrief = brief;
    renderReport(lastResults, brief, page);
  } catch (err) {
    showFormError(`Something went wrong while reading the page: ${err.message}`);
  } finally {
    button.disabled = false;
    button.textContent = 'Run check';
  }
});

/* ------------------------------------------------------------- Report */

const SEVERITY_LABEL = { error: 'Error', warning: 'Warning', info: 'Note' };
const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };

function renderIssue(issue) {
  const details = el('dl');
  for (const [label, value] of [['Expected', issue.expected], ['Found', issue.found], ['How to fix', issue.fix]]) {
    if (value) details.append(el('dt', { textContent: label }), el('dd', { textContent: value }));
  }
  const item = el('li', { className: `issue issue-${issue.severity}` },
    el('p', { className: 'issue-title' },
      el('span', { className: `badge badge-${issue.severity}`, textContent: SEVERITY_LABEL[issue.severity] }),
      el('span', { textContent: issue.message })),
    details.children.length ? details : null);
  item.dataset.severity = issue.severity;
  return item;
}

function renderReport(results, brief, page) {
  const summary = summarize(results);
  const report = $('#report');

  const score = $('#score');
  score.dataset.score = summary.score;
  score.style.setProperty('--value', summary.score);
  score.style.setProperty('--color', `var(--${summary.errors ? 'error' : summary.warnings ? 'warning' : 'ok'})`);
  score.setAttribute('aria-label', `Quality score: ${summary.score} out of 100`);

  const status = $('#status');
  status.textContent = summary.status.label;
  status.className = `status status-${summary.status.key}`;

  $('#counts').replaceChildren(
    el('li', { textContent: `${summary.errors} error(s)` }),
    el('li', { textContent: `${summary.warnings} warning(s)` }),
    el('li', { textContent: `${summary.infos} note(s)` }),
    el('li', { textContent: `${summary.passed} of ${summary.total} checks passed` }),
  );

  const scope = page.scope === 'main' ? 'main content only' : 'all pasted content';
  $('#report-meta').textContent = `${brief.name} · checked ${new Date().toLocaleString('en-GB')} · ${pageInput.source} (${scope})`;

  const byCategory = new Map();
  for (const issue of summary.issues) {
    if (!byCategory.has(issue.category)) byCategory.set(issue.category, []);
    byCategory.get(issue.category).push(issue);
  }
  const container = $('#issues');
  container.replaceChildren();
  if (!summary.issues.length) {
    container.append(el('p', { className: 'empty', textContent: 'No problems found. The page is ready to publish.' }));
  }
  for (const [category, issues] of byCategory) {
    issues.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
    container.append(el('section', { className: 'category' },
      el('h3', { textContent: `${category} (${issues.length})` }),
      el('ul', { className: 'issue-list' }, ...issues.map(renderIssue))));
  }

  const passed = results.filter((r) => !r.issues.some((i) => i.severity !== 'info'));
  $('#passed-summary').textContent = `Passed checks (${passed.length})`;
  $('#passed-list').replaceChildren(...passed.map((r) => el('li', { textContent: r.title })));

  applyFilters();
  report.hidden = false;
  report.scrollIntoView({ behavior: 'smooth', block: 'start' });
  report.focus({ preventScroll: true });
}

function applyFilters() {
  const shown = new Set([...document.querySelectorAll('.filters input:checked')].map((i) => i.value));
  for (const item of document.querySelectorAll('.issue')) item.hidden = !shown.has(item.dataset.severity);
  for (const section of document.querySelectorAll('.category')) {
    section.hidden = ![...section.querySelectorAll('.issue')].some((i) => !i.hidden);
  }
}

document.querySelector('.filters').addEventListener('change', applyFilters);

$('#export-csv').addEventListener('click', () => {
  if (!lastResults) return;
  const csv = toCsv(lastResults, { eventName: lastBrief.name, checkedAt: new Date().toISOString() });
  download(`poseidon-${slug(lastBrief.name)}-${todayIso()}.csv`, csv, 'text/csv;charset=utf-8');
});

$('#print').addEventListener('click', () => window.print());
window.addEventListener('beforeprint', () => { $('.passed').open = true; });

/* ------------------------------------------------------------- Sample */

$('#load-sample').addEventListener('click', () => {
  fillBrief(SAMPLE_BRIEF);
  $('#page-paste').value = '';
  $('#tickets').value = SAMPLE_TICKETS;
  $('#tickets').dispatchEvent(new Event('input'));
  // The sample's images live next to this app, so relative paths resolve from here.
  setPage(SAMPLE_PAGE, 'Sample page', new URL('./', location.href).href);
  showFormError('');
  form.requestSubmit();
});

fillBrief({});
