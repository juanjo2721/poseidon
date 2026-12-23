import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  findDates, findTimes, findPrices, findDistances, parseTickets, normalize, formatGs,
} from '../js/text.js';

test('reads Spanish long dates, with and without year', () => {
  const [a, b] = findDates('Domingo, 9 de mayo de 2027 · domingo 09 de mayo del 2027');
  assert.equal(a.iso, '2027-05-09');
  assert.equal(a.weekday, 0);
  assert.equal(b.iso, '2027-05-09');
  const [c] = findDates('Viernes 11 de junio', 2027);
  assert.equal(c.iso, '2027-06-11');
  assert.equal(c.hasYear, false);
});

test('reads numeric and ISO dates and flags impossible ones', () => {
  const dates = findDates('09/05/2027 y 2027-05-09 y 31/02/2027');
  assert.deepEqual(dates.map((d) => d.valid), [true, true, false]);
});

test('accepts weekdays with or without accents', () => {
  const [d] = findDates('Sabado 8 de mayo de 2027');
  assert.equal(d.weekday, 6);
});

test('finds 24-hour times', () => {
  assert.deepEqual(findTimes('06:30 hrs, 7:00 hs y 19:45'), ['06:30', '07:00', '19:45']);
  assert.deepEqual(findTimes('Gs. 160.000'), []);
});

test('reads guaraní prices in the usual formats', () => {
  const values = findPrices('Gs160.000 · Gs. 200.000 · ₲ 90.000 · 150.000 Gs').map((p) => p.value);
  assert.deepEqual(values, [160000, 200000, 90000, 150000]);
  const styles = new Set(findPrices('Gs160.000 Gs. 200.000').map((p) => p.style));
  assert.equal(styles.size, 2);
});

test('reads distances and their writing style', () => {
  const found = findDistances('21 km, 10K, 5km y 21,1 km. 1ra preventa. 2027');
  assert.deepEqual(found.map((d) => d.km), [21, 10, 5, 21.1]);
  assert.deepEqual(found.map((d) => d.style), ['N km', 'NK', 'Nkm', 'N km']);
});

test('parses a ticket list copied from the ticket window', () => {
  const tickets = parseTickets(`Ticket\tPrecio\tCantidad
Media Maratón 21 km - 1ra Preventa\tGs. 200.000\tAGREGAR
10 km - 1ra Preventa
Gs. 180.000
AGREGAR
Total: Gs. 0`);
  assert.deepEqual(tickets, [
    { name: 'Media Maratón 21 km - 1ra Preventa', price: 200000, km: 21 },
    { name: '10 km - 1ra Preventa', price: 180000, km: 10 },
  ]);
});

test('normalize and formatGs', () => {
  assert.equal(normalize('  Costanera de  ASUNCIÓN '), 'costanera de asuncion');
  assert.equal(formatGs(1500000), 'Gs. 1.500.000');
});
