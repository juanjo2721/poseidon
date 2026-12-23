// Pure text helpers: they read Spanish event text and return plain data.
// They never touch the DOM, so the same code runs in the browser and in Node tests.

const MONTHS = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8,
  septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};

// Index matches JavaScript's Date.getDay(): 0 = Sunday.
export const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];

/** Lowercase, remove accents and collapse spaces, for forgiving comparisons. */
export function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function isValidDate(year, month, day) {
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

export function toIsoDate(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function weekdayOf(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

const LONG_DATE = /(?:(domingo|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado),?\s+)?(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:,?\s+(?:del?\s+)?(\d{4}))?/giu;
const NUMERIC_DATE = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/g;
const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/g;

/**
 * Find dates written in Spanish, e.g. "Domingo, 9 de mayo de 2027", "09/05/2027".
 * A date without a year takes `defaultYear` (usually the event's year).
 */
export function findDates(text, defaultYear = null) {
  const found = [];
  const add = (raw, index, day, month, year, weekdayWord, hasYear) => {
    const weekday = weekdayWord ? WEEKDAYS.indexOf(normalize(weekdayWord)) : null;
    const valid = year ? isValidDate(year, month, day) : day >= 1 && day <= 31;
    found.push({
      raw, index, day, month, year, hasYear, weekday, valid,
      iso: year && valid ? toIsoDate(year, month, day) : null,
    });
  };
  for (const m of text.matchAll(LONG_DATE)) {
    const year = m[4] ? Number(m[4]) : defaultYear;
    add(m[0], m.index, Number(m[2]), MONTHS[m[3].toLowerCase()], year, m[1], Boolean(m[4]));
  }
  for (const m of text.matchAll(NUMERIC_DATE)) {
    add(m[0], m.index, Number(m[1]), Number(m[2]), Number(m[3]), null, true);
  }
  for (const m of text.matchAll(ISO_DATE)) {
    add(m[0], m.index, Number(m[3]), Number(m[2]), Number(m[1]), null, true);
  }
  return found.sort((a, b) => a.index - b.index);
}

/** Find 24-hour times such as "06:30" or "7:00 hs". Returns "HH:MM" strings. */
export function findTimes(text) {
  const times = [];
  for (const m of text.matchAll(/(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/g)) {
    times.push(`${m[1].padStart(2, '0')}:${m[2]}`);
  }
  return times;
}

export function timeToMinutes(hhmm) {
  if (!/^\d{1,2}:\d{2}$/.test(hhmm ?? '')) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToTime(total) {
  const h = Math.floor(total / 60) % 24;
  return `${String(h).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

const PRICE = /(Gs\.?|₲|PYG)\s?(\d{1,3}(?:\.\d{3})+|\d+)|(\d{1,3}(?:\.\d{3})+|\d{4,})\s?(Gs\.?|₲|guaran[ií]es)/giu;

/**
 * Find guaraní prices: "Gs. 150.000", "Gs160.000", "₲ 90.000", "150.000 Gs".
 * `style` describes how the price is written, to detect mixed formats.
 */
export function findPrices(text) {
  const prices = [];
  for (const m of text.matchAll(PRICE)) {
    const digits = m[2] ?? m[3];
    const number = digits.includes('.') ? '1.000' : '1000';
    const space = /\s/.test(m[0]) ? ' ' : '';
    const style = m[1] ? `${m[1]}${space}${number}` : `${number}${space}${m[4]}`;
    prices.push({ raw: m[0], index: m.index, value: Number(digits.replace(/\./g, '')), style });
  }
  return prices;
}

/** Format a number as guaraníes the way Paraguayan pages usually do: "Gs. 150.000". */
export function formatGs(value) {
  return `Gs. ${String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

/** Find distances: "21 km", "10K", "21,1 km". */
export function findDistances(text) {
  const distances = [];
  for (const m of text.matchAll(/(?<![\d.,])(\d{1,3}(?:[.,]\d{1,3})?)\s?(km|k)(?!\p{L})/giu)) {
    const unit = m[2];
    const spaced = /\s/.test(m[0]);
    distances.push({
      raw: m[0], index: m.index, km: Number(m[1].replace(',', '.')),
      style: `N${spaced ? ' ' : ''}${unit}`,
    });
  }
  return distances;
}

/** Two distances are "the same race" if they differ by less than half a kilometre (21 vs 21.1). */
export function sameKm(a, b) {
  return Math.abs(Number(a) - Number(b)) < 0.5;
}

/**
 * Read the ticket list copied from the "Buy ticket" window. Accepts one ticket per line
 * ("10 km - 1ra Preventa  Gs. 180.000  AGREGAR") or name and price on separate lines.
 */
export function parseTickets(text) {
  const tickets = [];
  let pendingName = '';
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.replace(/\b(agregar|add)\b/giu, '').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (/^(ticket|tickets|precio|cantidad|price|quantity|\s)+$/iu.test(line)) continue;
    if (/^total\b/iu.test(line)) continue;
    const [price] = findPrices(line);
    if (price) {
      let name = line.slice(0, price.index).replace(/[\s\-–:|]+$/u, '').trim();
      if (!name) name = pendingName;
      if (name) tickets.push({ name, price: price.value, km: findDistances(name)[0]?.km ?? null });
      pendingName = '';
    } else {
      pendingName = line;
    }
  }
  return tickets;
}
