// The language is read once, when the modules load, so this file pretends to be the
// Spanish page before importing them. Node runs each test file in its own process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.document = { documentElement: { lang: 'es' } };
const { RULES, runRules } = await import('../js/rules.js');
const { summarize, toCsv } = await import('../js/report.js');

const context = {
  brief: { name: 'Carrera', date: '2027-05-09', startTime: '07:00', venue: 'Costanera', distances: [{ label: '10 km', km: 10, price: 150000 }] },
  page: { title: 'Carrera', text: 'Carrera\nsábado 9 de mayo de 2027', images: [], links: [], jsonLd: null },
  tickets: [], today: '2026-12-20',
};

test('issues, status and categories are in Spanish', () => {
  const results = runRules(context);
  const { issues, status } = summarize(results);
  assert.equal(status.label, 'No publicar todavía');
  assert.ok(issues.some((i) => i.message === 'El día de la semana no corresponde a la fecha.'));
  assert.ok(RULES.some((r) => r.category === 'Fechas y horarios'));
});

test('the Spanish CSV uses semicolons, as Excel in Spanish expects', () => {
  assert.match(toCsv(runRules(context)), /Gravedad;Categoría;Control;Problema/);
});

test('both pages have the same form fields and ids', () => {
  const hooks = (file) => readFileSync(new URL(file, import.meta.url), 'utf8').match(/\b(id|name|for|value)="[^"]*"/g);
  assert.deepEqual(hooks('../es/index.html'), hooks('../index.html'));
});
