import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RULES, runRules } from '../js/rules.js';
import { summarize, toCsv } from '../js/report.js';

// A correct brief and page, modelled on a real half-marathon page. Each test breaks one thing.
const brief = () => ({
  name: 'Media Maratón Ciudad de Asunción 2027',
  date: '2027-05-09',
  startTime: '06:30',
  endTime: '10:00',
  venue: 'Costanera de Asunción',
  registrationClose: '',
  kitPickup: '',
  contact: '',
  distances: [
    { label: 'Media Maratón 21 km', km: 21.1, price: 200000, startTime: '06:30' },
    { label: '10 km', km: 10, price: 180000, startTime: '07:00' },
    { label: '5 km', km: 5, price: 160000, startTime: '07:00' },
  ],
});

const TEXT = `Media Maratón Ciudad de Asunción 2027
Domingo, 9 de mayo de 2027 a las 06:30 hrs
Desde
Gs. 160.000
Lugar de largada: Costanera de Asunción
Media Maratón (21 km): 06:30 hs
10 km: 07:00 hs
5 km: 07:00 hs`;

const page = (overrides = {}) => ({
  title: 'Media Maratón Ciudad de Asunción 2027',
  text: TEXT,
  images: [{ src: 'https://cdn.example/banner.png', url: 'https://cdn.example/banner.png', alt: 'Banner', inLink: false, status: 'ok' }],
  links: [
    { href: 'https://cdn.example/reglamento.pdf', text: 'Reglamento', ariaLabel: null, title: null, imageAlts: [] },
    { href: 'https://www.instagram.com/club', text: '@club', ariaLabel: null, title: null, imageAlts: [] },
  ],
  jsonLd: null,
  ...overrides,
});

const tickets = () => [
  { name: 'Media Maratón 21 km - 1ra Preventa', price: 200000, km: 21 },
  { name: '10 km - 1ra Preventa', price: 180000, km: 10 },
  { name: '5 km - 1ra Preventa', price: 160000, km: 5 },
];

const ctx = (changes = {}) => ({ brief: brief(), page: page(), tickets: tickets(), today: '2026-12-20', ...changes });

function issuesOf(ruleId, context) {
  const rule = RULES.find((r) => r.id === ruleId);
  assert.ok(rule, `rule ${ruleId} exists`);
  return rule.run(context);
}

test('a correct page has no errors or warnings', () => {
  const summary = summarize(runRules(ctx()));
  const problems = summary.issues.filter((i) => i.severity !== 'info');
  assert.deepEqual(problems, []);
  assert.equal(summary.score, 100);
  // No schema.org data and no optional dates: nothing wrong, but not everything was checked.
  assert.equal(summary.status.key, 'partial');
});

test('every rule has a unique id, a category and a title', () => {
  const ids = RULES.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const r of RULES) assert.ok(r.category && r.title && typeof r.run === 'function');
});

test('flags a weekday that does not match the date', () => {
  const c = ctx({ page: page({ text: `${TEXT}\nRetiro de kits: sábado 9 de mayo` }) });
  const [issue] = issuesOf('page-date-validity', c);
  assert.equal(issue.severity, 'error');
  assert.match(issue.expected, /Domingo/);
});

test('flags a missing event date and start time', () => {
  const c = ctx({ page: page({ text: TEXT.replace('9 de mayo', '16 de mayo').replace(/06:30/g, '06:45') }) });
  assert.equal(issuesOf('page-event-date', c)[0].severity, 'error');
  assert.equal(issuesOf('page-start-time', c)[0].severity, 'error');
});

test('flags an event that ends too early for its longest distance', () => {
  const b = { ...brief(), endTime: '07:30' };
  const [issue] = issuesOf('end-time-plausible', ctx({ brief: b }));
  assert.equal(issue.severity, 'warning');
  // 21.1 km × 7 min/km ≈ 148 min after the 06:30 start.
  assert.match(issue.expected, /^Ends at 08:58/);
});

test('flags a distance start time that differs from the brief', () => {
  const c = ctx({ page: page({ text: TEXT.replace('10 km: 07:00', '10 km: 07:30') }) });
  const [issue] = issuesOf('page-distance-times', c);
  assert.equal(issue.expected, '07:00');
});

test('flags distances missing from the page and extra distances', () => {
  const c = ctx({ page: page({ text: `${TEXT.replace('5 km: 07:00 hs', '')}\nNuevo: 3 km` }) });
  const issues = issuesOf('page-distances', c);
  assert.deepEqual(issues.map((i) => i.severity), ['error', 'warning']);
});

test('flags wrong ticket prices and distances without a ticket', () => {
  const t = tickets();
  t[1].price = 170000;
  t.pop();
  const issues = issuesOf('ticket-prices', ctx({ tickets: t }));
  assert.equal(issues.length, 2);
  assert.ok(issues.every((i) => i.severity === 'error'));
});

test('flags a "Desde" price that is not the lowest', () => {
  const c = ctx({ page: page({ text: TEXT.replace('Gs. 160.000', 'Gs. 180.000') }) });
  assert.equal(issuesOf('from-price', c)[0].severity, 'error');
});

test('flags mixed capitalization in ticket names', () => {
  const t = tickets();
  t[2].name = '5 km - 1ra preventa';
  const [issue] = issuesOf('ticket-capitalization', ctx({ tickets: t }));
  assert.match(issue.found, /Preventa.*preventa/);
});

test('checks schema.org data against the brief', () => {
  const jsonLd = {
    name: 'Media Maratón Ciudad de Asunción 2027',
    startDate: '2027-05-09T06:30:00', endDate: '2027-05-09T07:30:00',
    location: { name: 'Costanera de Asunción, Paraguay.' },
    offers: { lowPrice: 160000, highPrice: 190000, offerCount: 3 },
  };
  const issues = issuesOf('structured-data', ctx({ page: page({ jsonLd }) }));
  assert.deepEqual(issues.map((i) => i.message), [
    'The end time for search engines is different from the brief.',
    'The highest price for search engines is wrong.',
  ]);
});

test('flags broken images and missing alt text, but not images inside links twice', () => {
  const images = [
    { src: 'a.png', url: 'https://x/a.png', alt: 'A', inLink: false, status: 'broken' },
    { src: 'b.png', url: 'https://x/b.png', alt: null, inLink: false, status: 'ok' },
    { src: 'c.png', url: 'https://x/c.png', alt: null, inLink: true, status: 'ok' },
  ];
  const issues = issuesOf('images', ctx({ page: page({ images }) }));
  assert.deepEqual(issues.map((i) => i.severity), ['error', 'warning']);
});

test('flags empty, insecure, unnamed and vague links', () => {
  const link = (href, text = '', imageAlts = []) => ({ href, text, ariaLabel: null, title: null, imageAlts });
  const links = [
    link('#', 'Inscribite'),
    link('http://club.example', 'Club'),
    link('https://drive.google.com/file/d/1/view', '', ['']),
    link('https://club.example/info', 'clic aquí'),
    link('https://club.example/admin/evento', 'Evento'),
  ];
  const issues = issuesOf('links', ctx({ page: page({ links }) }));
  const summary = issues.map((i) => `${i.severity}: ${i.message}`);
  assert.deepEqual(summary, [
    'error: A link goes nowhere.',
    'warning: A link uses http instead of https.',
    'warning: A link has no text or description, so screen readers cannot name it.',
    'info: A link opens a Google Drive file.',
    'warning: A link says only "clic aquí".',
    'error: A link points to a private or editing page.',
  ]);
});

test('flags placeholders, repeated words and common misspellings', () => {
  const c = ctx({ page: page({ text: `${TEXT}\nPremiación: TBD\nMás información de de la carrera\nInscripcion abierta` }) });
  const issues = issuesOf('text-quality', c);
  assert.deepEqual(issues.map((i) => i.severity), ['error', 'warning', 'warning']);
});

test('brief rules catch impossible schedules', () => {
  const b = { ...brief(), date: '2026-01-10', registrationClose: '2026-02-01' };
  const issues = issuesOf('brief-dates', ctx({ brief: b }));
  assert.equal(issues.length, 2);
});

test('it is ready to publish only when every check was done', () => {
  const b = { ...brief(), registrationClose: '2027-05-01', kitPickup: '2027-05-07' };
  const text = `${TEXT}\nCierre: 1 de mayo\nKits: viernes 7 de mayo`;
  const jsonLd = { name: b.name, startDate: '2027-05-09T06:30:00' };
  const summary = summarize(runRules(ctx({ brief: b, page: page({ text, jsonLd }) })));
  assert.equal(summary.skipped, 0);
  assert.equal(summary.passed, summary.total);
  assert.equal(summary.status.key, 'ready');
});

test('checks without the data they need are not counted as passed', () => {
  const results = runRules(ctx({ tickets: [] }));
  const notRun = results.filter((r) => r.status === 'not-run');
  assert.deepEqual(notRun.map((r) => r.id), [
    'page-registration-close', 'page-kit-pickup', 'ticket-prices', 'ticket-capitalization', 'structured-data',
  ]);
  assert.ok(notRun.every((r) => r.reason && !r.issues.length));
  assert.equal(summarize(results).passed, results.length - notRun.length);
  assert.match(toCsv(results), /Not checked,Distances & prices/);
});

test('a check with a note is not listed as passed', () => {
  const results = runRules(ctx({ page: page({ text: `${TEXT}\nCircuito de 21km` }) }));
  assert.equal(results.find((r) => r.id === 'format-consistency').status, 'issues');
});

test('a rule that crashes is reported, not fatal', () => {
  const broken = { id: 'broken', category: 'Test', title: 'Broken', run: () => { throw new Error('boom'); } };
  const [result] = runRules(ctx(), [broken]);
  assert.equal(result.status, 'not-run');
  assert.match(result.reason, /boom/);
});

test('score, status and CSV', () => {
  const results = [{ id: 'x', title: 'X', category: 'C', issues: [
    { severity: 'error', category: 'C', message: 'Bad, "quoted"', expected: '', found: '', fix: '' },
    { severity: 'warning', category: 'C', message: 'Meh', expected: '', found: '', fix: '' },
  ] }];
  const s = summarize(results);
  assert.equal(s.score, 87);
  assert.equal(s.status.key, 'blocked');
  const csv = toCsv(results, { eventName: 'Test' });
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /"Bad, ""quoted"""/);
});
