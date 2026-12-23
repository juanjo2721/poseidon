// The quality checks. Each rule is a small object with a `run(ctx)` function that returns
// a list of issues. To add a check, add one object to RULES: nothing else has to change.
//
// ctx = {
//   brief:   { name, date, startTime, endTime, venue, registrationClose, kitPickup, contact,
//              distances: [{ label, km, price, startTime }] },
//   page:    the object returned by parsePage() (images already checked),
//   tickets: [{ name, price, km }]  (may be empty),
//   today:   "YYYY-MM-DD",
// }

import {
  findDates, findTimes, findPrices, findDistances, normalize, sameKm,
  timeToMinutes, minutesToTime, formatGs, isValidDate, weekdayOf, WEEKDAYS,
} from './text.js';

export const SEVERITY = { ERROR: 'error', WARNING: 'warning', INFO: 'info' };

/** Slowest pace we plan for when checking that the event lasts long enough. */
export const SLOW_PACE_MIN_PER_KM = 7;

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function issue(severity, message, { expected = '', found = '', fix = '' } = {}) {
  return { severity, message, expected, found, fix };
}

const error = (message, details) => issue(SEVERITY.ERROR, message, details);
const warning = (message, details) => issue(SEVERITY.WARNING, message, details);
const info = (message, details) => issue(SEVERITY.INFO, message, details);

const eventYear = (brief) => Number(String(brief.date ?? '').slice(0, 4)) || null;

function excerpt(text, index, length = 60) {
  const start = Math.max(0, index - 20);
  return `${start > 0 ? '…' : ''}${text.slice(start, index + length).replace(/\s+/g, ' ').trim()}…`;
}

/** Prices that are correct: from the ticket list when given, otherwise from the brief. */
function knownPrices(ctx) {
  const prices = ctx.tickets.length ? ctx.tickets.map((t) => t.price) : ctx.brief.distances.map((d) => d.price);
  return prices.filter((p) => Number.isFinite(p) && p > 0);
}

function linkName(link) {
  return link.text || link.ariaLabel || link.title || link.imageAlts.filter(Boolean).join(' ') || '';
}

function isoDateFromDateTime(value) {
  return String(value ?? '').slice(0, 10);
}

function timeFromDateTime(value) {
  return String(value ?? '').match(/T(\d{2}:\d{2})/)?.[1] ?? null;
}

// ---------------------------------------------------------------- Event brief

const briefRequired = {
  id: 'brief-required',
  category: 'Event brief',
  title: 'The brief has every required field',
  run({ brief }) {
    const issues = [];
    const required = { name: 'Event name', date: 'Event date', startTime: 'Start time', venue: 'Venue' };
    for (const [key, label] of Object.entries(required)) {
      if (!String(brief[key] ?? '').trim()) {
        issues.push(error(`${label} is missing from the brief.`, { fix: `Fill in "${label}" in step 1.` }));
      }
    }
    if (!brief.distances.length) {
      issues.push(error('The brief has no distances.', { fix: 'Add at least one distance with its price.' }));
    }
    brief.distances.forEach((d, i) => {
      const name = d.label || `Distance ${i + 1}`;
      if (!(d.km > 0)) issues.push(error(`${name}: the distance in km is missing.`, { fix: 'Enter the distance, e.g. 21.1.' }));
      if (!(d.price > 0)) issues.push(error(`${name}: the price is missing.`, { fix: 'Enter the price in guaraníes.' }));
    });
    const kms = brief.distances.map((d) => d.km).filter((km) => km > 0);
    const repeated = kms.filter((km, i) => kms.findIndex((other) => sameKm(other, km)) !== i);
    for (const km of new Set(repeated)) {
      issues.push(warning(`The brief lists ${km} km more than once.`, { fix: 'Keep one row per distance.' }));
    }
    return issues;
  },
};

const briefDates = {
  id: 'brief-dates',
  category: 'Event brief',
  title: 'Brief dates are valid and in order',
  run({ brief, today }) {
    const issues = [];
    if (!brief.date) return issues;
    if (brief.date < today) {
      issues.push(error('The event date has already passed.', { found: brief.date, fix: 'Check the year of the event.' }));
    }
    if (brief.registrationClose && brief.registrationClose > brief.date) {
      issues.push(error('Registration closes after the event.', {
        expected: `On or before ${brief.date}`, found: brief.registrationClose,
      }));
    }
    if (brief.kitPickup && brief.kitPickup > brief.date) {
      issues.push(error('Kit pickup is after the event.', { expected: `On or before ${brief.date}`, found: brief.kitPickup }));
    }
    return issues;
  },
};

const scheduleOrder = {
  id: 'schedule-order',
  category: 'Dates & times',
  title: 'Distance start times fit the event schedule',
  run({ brief }) {
    const issues = [];
    const start = timeToMinutes(brief.startTime);
    const end = timeToMinutes(brief.endTime);
    if (start !== null && end !== null && end <= start) {
      issues.push(error('The event ends before it starts.', { found: `${brief.startTime} – ${brief.endTime}` }));
    }
    for (const d of brief.distances) {
      const t = timeToMinutes(d.startTime);
      if (t === null) continue;
      if (start !== null && t < start) {
        issues.push(warning(`${d.km} km starts before the event start time.`, { expected: `${brief.startTime} or later`, found: d.startTime }));
      }
      if (end !== null && t >= end) {
        issues.push(warning(`${d.km} km starts after the event ends.`, { expected: `Before ${brief.endTime}`, found: d.startTime }));
      }
    }
    return issues;
  },
};

const endTimePlausible = {
  id: 'end-time-plausible',
  category: 'Dates & times',
  title: 'The event lasts long enough for its longest distance',
  run({ brief, page }) {
    const endTime = brief.endTime || timeFromDateTime(page.jsonLd?.endDate);
    const end = timeToMinutes(endTime);
    const longest = [...brief.distances].filter((d) => d.km > 0).sort((a, b) => b.km - a.km)[0];
    if (end === null || !longest) return [];
    const start = timeToMinutes(longest.startTime || brief.startTime);
    if (start === null) return [];
    const needed = Math.round(longest.km * SLOW_PACE_MIN_PER_KM);
    if (end - start >= needed) return [];
    return [warning(`The event ends at ${endTime}, ${end - start} minutes after the ${longest.km} km start.`, {
      expected: `Ends at ${minutesToTime(start + needed)} or later (${SLOW_PACE_MIN_PER_KM} min/km pace)`,
      found: endTime,
      fix: 'Set the end time to when the last runners finish, or when the course closes.',
    })];
  },
};

// ------------------------------------------------------------ Required content

const pageName = {
  id: 'page-name',
  category: 'Required content',
  title: 'The page shows the event name',
  run({ brief, page }) {
    if (!brief.name) return [];
    const name = normalize(brief.name);
    if (normalize(page.title).includes(name)) return [];
    if (normalize(page.text).includes(name)) {
      return [warning('The event name is in the text but not in the main title.', { expected: brief.name, found: page.title || '(no title)' })];
    }
    return [error('The event name does not appear on the page.', { expected: brief.name, found: page.title || '(no title)' })];
  },
};

const pageVenue = {
  id: 'page-venue',
  category: 'Required content',
  title: 'The page shows the venue',
  run({ brief, page }) {
    if (!brief.venue || normalize(page.text).includes(normalize(brief.venue))) return [];
    return [error('The venue does not appear on the page.', { expected: brief.venue, fix: 'Add the start location, with the same wording as the brief.' })];
  },
};

const pageContact = {
  id: 'page-contact',
  category: 'Required content',
  title: 'Runners can contact the organizer',
  run({ brief, page }) {
    if (brief.contact) {
      if (normalize(page.text).includes(normalize(brief.contact))
        || page.links.some((l) => normalize(l.href).includes(normalize(brief.contact)))) return [];
      return [warning('The contact from the brief is not on the page.', { expected: brief.contact })];
    }
    const hasLink = page.links.some((l) => /^(mailto:|tel:)|wa\.me|whatsapp|facebook\.com|instagram\.com/i.test(l.href ?? ''));
    const hasText = /[\w.+-]+@[\w-]+\.[\w.]+|(\+595|09\d{2})[\s\d-]{6,}/.test(page.text);
    if (hasLink || hasText) return [];
    return [warning('No contact found (email, phone, WhatsApp or social media).', { fix: 'Add a way to reach the organizer.' })];
  },
};

const pageRulesDocument = {
  id: 'page-rules-document',
  category: 'Required content',
  title: 'The page links to the race rules',
  run({ page }) {
    const words = /reglamento|bases y condiciones|rules/i;
    if (page.links.some((l) => words.test(linkName(l)) || words.test(l.href ?? ''))) return [];
    const hint = page.links.some((l) => !linkName(l) && l.imageAlts.length)
      ? ' If the rules button is an image, give it alt text such as "Reglamento".'
      : '';
    return [warning('No link to the race rules (reglamento) found.', { fix: `Add a link named "Reglamento".${hint}` })];
  },
};

// ------------------------------------------------------------- Dates & times

const pageEventDate = {
  id: 'page-event-date',
  category: 'Dates & times',
  title: 'The page shows the event date',
  run({ brief, page }) {
    if (!brief.date) return [];
    const [y, m, d] = brief.date.split('-').map(Number);
    const dates = findDates(page.text, y);
    if (dates.some((x) => x.day === d && x.month === m && x.year === y)) return [];
    const weekday = DAY_NAMES[weekdayOf(brief.date)];
    return [error('The event date does not appear on the page.', {
      expected: `${weekday}, ${brief.date}`,
      found: dates.map((x) => x.raw).slice(0, 3).join(' · ') || '(no dates found)',
    })];
  },
};

const pageDateValidity = {
  id: 'page-date-validity',
  category: 'Dates & times',
  title: 'Every date on the page exists and has the right weekday',
  run({ brief, page }) {
    const issues = [];
    const seen = new Set();
    for (const date of findDates(page.text, eventYear(brief))) {
      if (seen.has(date.raw)) continue;
      seen.add(date.raw);
      if (!date.valid) {
        issues.push(error('This date does not exist.', { found: date.raw }));
      } else if (date.weekday !== null && date.year && date.weekday !== weekdayOf(date.iso)) {
        const right = WEEKDAYS[weekdayOf(date.iso)];
        issues.push(error('The weekday does not match the date.', {
          expected: `${right.charAt(0).toUpperCase()}${right.slice(1)} (${date.iso})`,
          found: date.raw,
          fix: 'Fix the weekday, or the day number if the weekday is right.',
        }));
      }
    }
    return issues;
  },
};

const pageKeyDates = {
  id: 'page-key-dates',
  category: 'Dates & times',
  title: 'Registration close and kit pickup dates are on the page',
  run({ brief, page }) {
    const issues = [];
    const dates = findDates(page.text, eventYear(brief));
    const checks = [
      ['registrationClose', 'registration close date'],
      ['kitPickup', 'kit pickup date'],
    ];
    for (const [key, label] of checks) {
      if (!brief[key] || !isValidDate(...brief[key].split('-').map(Number))) continue;
      const [y, m, d] = brief[key].split('-').map(Number);
      if (!dates.some((x) => x.day === d && x.month === m && x.year === y)) {
        issues.push(warning(`The ${label} is not on the page.`, { expected: brief[key], fix: `Mention the ${label}.` }));
      }
    }
    return issues;
  },
};

const pageStartTime = {
  id: 'page-start-time',
  category: 'Dates & times',
  title: 'The page shows the start time',
  run({ brief, page }) {
    if (!brief.startTime) return [];
    const times = findTimes(page.text);
    if (times.includes(brief.startTime)) return [];
    return [error('The start time does not appear on the page.', { expected: brief.startTime, found: [...new Set(times)].join(', ') || '(no times found)' })];
  },
};

const pageDistanceTimes = {
  id: 'page-distance-times',
  category: 'Dates & times',
  title: 'Start times per distance match the brief',
  run({ brief, page }) {
    const issues = [];
    const lines = page.text.split('\n');
    for (const d of brief.distances) {
      if (!d.startTime || !(d.km > 0)) continue;
      const line = lines.find((l) => findTimes(l).length && findDistances(l).some((x) => sameKm(x.km, d.km)));
      if (!line) continue;
      const times = findTimes(line);
      if (!times.includes(d.startTime)) {
        issues.push(error(`The ${d.km} km start time on the page is different from the brief.`, {
          expected: d.startTime, found: line.trim(),
        }));
      }
    }
    return issues;
  },
};

// --------------------------------------------------------- Distances & prices

const pageDistances = {
  id: 'page-distances',
  category: 'Distances & prices',
  title: 'The page lists the same distances as the brief',
  run({ brief, page }) {
    const issues = [];
    const onPage = findDistances(page.text);
    for (const d of brief.distances) {
      if (d.km > 0 && !onPage.some((x) => sameKm(x.km, d.km))) {
        issues.push(error(`${d.km} km is in the brief but not on the page.`, { expected: d.label || `${d.km} km` }));
      }
    }
    const extra = new Set(onPage.filter((x) => !brief.distances.some((d) => sameKm(d.km, x.km))).map((x) => x.km));
    for (const km of extra) {
      issues.push(warning(`The page mentions ${km} km, which is not in the brief.`, { found: `${km} km`, fix: 'Remove it, or add it to the brief.' }));
    }
    return issues;
  },
};

const ticketPrices = {
  id: 'ticket-prices',
  category: 'Distances & prices',
  title: 'Every distance has a ticket with the right price',
  run({ brief, tickets }) {
    if (!tickets.length) {
      return [info('No ticket list was provided, so prices per distance were not checked.', {
        fix: 'Paste the list from the "Comprar e-ticket" window in step 3.',
      })];
    }
    const issues = [];
    for (const d of brief.distances) {
      if (!(d.km > 0)) continue;
      const matches = tickets.filter((t) => t.km !== null && sameKm(t.km, d.km));
      if (!matches.length) {
        issues.push(error(`No ticket found for ${d.km} km.`, { expected: `${d.label || `${d.km} km`} at ${formatGs(d.price)}` }));
        continue;
      }
      for (const t of matches) {
        if (d.price > 0 && t.price !== d.price) {
          issues.push(error(`Ticket price for ${d.km} km is different from the brief.`, {
            expected: formatGs(d.price), found: `${t.name}: ${formatGs(t.price)}`,
          }));
        }
      }
    }
    for (const t of tickets) {
      if (t.km === null) {
        issues.push(info(`Ticket "${t.name}" has no distance in its name.`, { fix: 'Fine for extras (t-shirt, kids run); otherwise add the distance.' }));
      } else if (!brief.distances.some((d) => sameKm(d.km, t.km))) {
        issues.push(warning(`Ticket "${t.name}" is for a distance that is not in the brief.`, { found: `${t.km} km` }));
      }
    }
    return issues;
  },
};

const fromPrice = {
  id: 'from-price',
  category: 'Distances & prices',
  title: 'The "Desde" price is the lowest price',
  run(ctx) {
    const match = ctx.page.text.match(/desde\s*\n?\s*((?:Gs\.?|₲)\s?[\d.]+)/i);
    const prices = knownPrices(ctx);
    if (!match || !prices.length) return [];
    const shown = findPrices(match[1])[0]?.value;
    const lowest = Math.min(...prices);
    if (shown === lowest) return [];
    return [error('The "Desde" (from) price is not the lowest ticket price.', { expected: formatGs(lowest), found: match[0].replace(/\s+/g, ' ') })];
  },
};

const unknownPrices = {
  id: 'unknown-prices',
  category: 'Distances & prices',
  title: 'Every price on the page is a known price',
  run(ctx) {
    const known = knownPrices(ctx);
    if (!known.length) return [];
    const seen = new Set();
    return findPrices(ctx.page.text)
      .filter((p) => !known.includes(p.value) && !seen.has(p.value) && seen.add(p.value))
      .map((p) => warning(`The page shows ${formatGs(p.value)}, which is not a price in the brief or tickets.`, {
        found: excerpt(ctx.page.text, p.index), fix: 'Check whether it is an old price.',
      }));
  },
};

// ---------------------------------------------------------------- Consistency

const formatConsistency = {
  id: 'format-consistency',
  category: 'Consistency',
  title: 'Distances and prices are written the same way',
  run({ page }) {
    const issues = [];
    const groups = [
      ['distances', findDistances(page.text)],
      ['prices', findPrices(page.text)],
    ];
    for (const [label, items] of groups) {
      const styles = [...new Set(items.map((x) => x.style))];
      if (styles.length > 1) {
        const examples = styles.map((s) => items.find((x) => x.style === s).raw);
        issues.push(info(`The page writes ${label} in ${styles.length} different ways.`, {
          found: examples.join(' · '), fix: 'Pick one format and use it everywhere.',
        }));
      }
    }
    return issues;
  },
};

const ticketCapitalization = {
  id: 'ticket-capitalization',
  category: 'Consistency',
  title: 'Ticket names use the same capitalization',
  run({ tickets }) {
    const variants = new Map();
    for (const t of tickets) {
      for (const word of t.name.match(/\p{L}{3,}/gu) ?? []) {
        const key = word.toLowerCase();
        if (!variants.has(key)) variants.set(key, new Set());
        variants.get(key).add(word);
      }
    }
    return [...variants.values()]
      .filter((forms) => forms.size > 1)
      .map((forms) => warning('Ticket names mix capitalization.', {
        found: [...forms].map((f) => `"${f}"`).join(' / '),
        fix: 'Use the same capitalization in every ticket name.',
      }));
  },
};

// ------------------------------------------------------------ Structured data

const structuredData = {
  id: 'structured-data',
  category: 'Structured data',
  title: 'Search engine data (schema.org) matches the brief',
  run(ctx) {
    const { brief, page, tickets } = ctx;
    const ld = page.jsonLd;
    if (!ld) {
      return [info('No schema.org Event data found. This is expected for pasted content.', {
        fix: 'Upload the saved page (step 2) to include it in the check.',
      })];
    }
    const issues = [];
    if (brief.name && normalize(ld.name) !== normalize(brief.name)) {
      issues.push(warning('The name for search engines is different from the brief.', { expected: brief.name, found: ld.name ?? '(none)' }));
    }
    if (brief.date && isoDateFromDateTime(ld.startDate) !== brief.date) {
      issues.push(error('The start date for search engines is different from the brief.', { expected: brief.date, found: ld.startDate ?? '(none)' }));
    }
    const ldStart = timeFromDateTime(ld.startDate);
    if (brief.startTime && ldStart && ldStart !== brief.startTime) {
      issues.push(error('The start time for search engines is different from the brief.', { expected: brief.startTime, found: ldStart }));
    }
    const ldEnd = timeFromDateTime(ld.endDate);
    if (brief.endTime && ldEnd && ldEnd !== brief.endTime) {
      issues.push(warning('The end time for search engines is different from the brief.', { expected: brief.endTime, found: ldEnd }));
    }
    const offers = [].concat(ld.offers ?? [])[0];
    const prices = knownPrices(ctx);
    if (offers && prices.length) {
      const low = Number(offers.lowPrice ?? offers.price);
      const high = Number(offers.highPrice ?? offers.price);
      if (Number.isFinite(low) && low !== Math.min(...prices)) {
        issues.push(error('The lowest price for search engines is wrong.', { expected: formatGs(Math.min(...prices)), found: formatGs(low) }));
      }
      if (Number.isFinite(high) && high !== Math.max(...prices)) {
        issues.push(error('The highest price for search engines is wrong.', { expected: formatGs(Math.max(...prices)), found: formatGs(high) }));
      }
      if (tickets.length && offers.offerCount && Number(offers.offerCount) !== tickets.length) {
        issues.push(warning('The number of tickets for search engines is different from the ticket list.', { expected: String(tickets.length), found: String(offers.offerCount) }));
      }
    }
    const place = ld.location?.name ?? '';
    if (brief.venue && place && !normalize(brief.venue).split(',')[0].split(' ').every((w) => normalize(place).includes(w))) {
      issues.push(warning('The venue for search engines is different from the brief.', { expected: brief.venue, found: place }));
    }
    return issues;
  },
};

// --------------------------------------------------------------------- Images

const images = {
  id: 'images',
  category: 'Images',
  title: 'Images load and have alternative text',
  run({ page }) {
    const issues = [];
    if (!page.images.length) {
      return [warning('The page has no images.', { fix: 'Add at least the event banner.' })];
    }
    const short = (src) => (src.startsWith('data:') ? '(embedded image)' : src.split('/').pop().slice(0, 60));
    for (const img of page.images) {
      if (img.status === 'broken') {
        issues.push(error('An image does not load.', { found: short(img.src), fix: 'Upload the image again or fix its address.' }));
      } else if (img.status === 'timeout') {
        issues.push(warning('An image took more than 8 seconds to load.', { found: short(img.src), fix: 'Check its size: compress it if it is very heavy.' }));
      }
      // Images inside links are covered by the link-name check, to avoid reporting twice.
      if (img.alt === null && !img.inLink) {
        issues.push(warning('An image has no alternative text (alt).', {
          found: short(img.src), fix: 'Describe the image, e.g. "Mapa del circuito de 10 km". Screen readers read it aloud.',
        }));
      }
    }
    const unchecked = page.images.filter((img) => img.status === 'unchecked').length;
    if (unchecked) {
      issues.push(info(`${unchecked} image(s) could not be tested because their address is local or relative.`, {
        fix: 'Paste the content instead, or check them by eye.',
      }));
    }
    return issues;
  },
};

// ---------------------------------------------------------------------- Links

const GENERIC_TEXT = /^(click aqu[ií]|clic aqu[ií]|haz clic aqu[ií]|aqu[ií]|ac[aá]|ver m[aá]s|m[aá]s|link|enlace|click here|here|read more)$/iu;
const PRIVATE_URL = /\/\/(localhost|127\.0\.0\.1|192\.168\.)|\/(admin|wp-admin|editar|edit|preview)(\/|\?|$)/i;

const links = {
  id: 'links',
  category: 'Links',
  title: 'Links are complete, safe and descriptive',
  run({ page }) {
    const issues = [];
    for (const link of page.links) {
      const href = (link.href ?? '').trim();
      const name = linkName(link);
      const where = name ? `"${name.slice(0, 50)}"` : href.slice(0, 80) || '(link with no address)';
      if (!href || href === '#' || /^javascript:/i.test(href)) {
        issues.push(error('A link goes nowhere.', { found: `${where} → ${href || '(empty)'}`, fix: 'Add the real address or remove the link.' }));
        continue;
      }
      if (/\s/.test(href) || (/^https?:/i.test(href) && !URL.canParse(href))) {
        issues.push(error('A link address is malformed.', { found: href.slice(0, 80), fix: 'Copy the address again from the browser.' }));
        continue;
      }
      if (/^mailto:/i.test(href) && !/^mailto:[^@\s]+@[^@\s]+\.[^@\s]+/i.test(href)) {
        issues.push(error('An email link has an invalid address.', { found: href }));
      }
      if (PRIVATE_URL.test(href)) {
        issues.push(error('A link points to a private or editing page.', { found: href.slice(0, 80), fix: 'Use the public address.' }));
      }
      if (/^http:\/\//i.test(href)) {
        issues.push(warning('A link uses http instead of https.', { found: href.slice(0, 80), fix: 'Use the https:// address if the site supports it.' }));
      }
      if (!name) {
        issues.push(warning('A link has no text or description, so screen readers cannot name it.', {
          found: href.slice(0, 80),
          fix: link.imageAlts.length ? 'Add alt text to the image inside the link.' : 'Remove the empty link, or add text to it.',
        }));
      } else if (GENERIC_TEXT.test(name)) {
        issues.push(warning(`A link says only "${name}".`, { found: href.slice(0, 80), fix: 'Say where it goes, e.g. "Descargar el reglamento".' }));
      }
      if (/(drive|docs)\.google\.com/i.test(href)) {
        issues.push(info('A link opens a Google Drive file.', { found: where, fix: 'Check that sharing is set to "Anyone with the link".' }));
      }
    }
    return issues;
  },
};

// ----------------------------------------------------------------------- Text

const PLACEHOLDER_ERRORS = /lorem ipsum|\b(tbd|tbc|xxx+|placeholder)\b/giu;
const PLACEHOLDER_WARNINGS = /\b(a confirmar|por confirmar|pr[oó]ximamente)\b/giu;
const GLOSSARY = {
  maraton: 'maratón', inscripcion: 'inscripción', kilometros: 'kilómetros', kilometro: 'kilómetro',
  categoria: 'categoría', categorias: 'categorías', informacion: 'información', ubicacion: 'ubicación',
  medicion: 'medición', tambien: 'también', numero: 'número', telefono: 'teléfono', premiacion: 'premiación',
  hidratacion: 'hidratación', organizacion: 'organización',
};

const textQuality = {
  id: 'text-quality',
  category: 'Text',
  title: 'No placeholder text, repeated words or common misspellings',
  run({ page }) {
    const issues = [];
    const { text } = page;
    for (const m of text.matchAll(PLACEHOLDER_ERRORS)) {
      issues.push(error('Placeholder text was left on the page.', { found: excerpt(text, m.index), fix: 'Replace it with the real information.' }));
    }
    for (const m of text.matchAll(PLACEHOLDER_WARNINGS)) {
      issues.push(warning('Some information is still marked as pending.', { found: excerpt(text, m.index), fix: 'Confirm it before publishing, if possible.' }));
    }
    for (const m of text.matchAll(/(?<!\p{L})(\p{L}+)\s+\1(?!\p{L})/giu)) {
      issues.push(warning(`Repeated word: "${m[1]} ${m[1]}".`, { found: excerpt(text, m.index) }));
    }
    const reported = new Set();
    for (const m of text.matchAll(/\p{L}+/gu)) {
      const word = m[0].toLowerCase();
      const right = GLOSSARY[word];
      if (right && !reported.has(word)) {
        reported.add(word);
        issues.push(warning(`Possible misspelling: "${m[0]}".`, { expected: right, found: excerpt(text, m.index) }));
      }
    }
    return issues;
  },
};

export const RULES = [
  briefRequired, briefDates, scheduleOrder, endTimePlausible,
  pageName, pageVenue, pageContact, pageRulesDocument,
  pageEventDate, pageDateValidity, pageKeyDates, pageStartTime, pageDistanceTimes,
  pageDistances, ticketPrices, fromPrice, unknownPrices,
  formatConsistency, ticketCapitalization,
  structuredData, images, links, textQuality,
];

/** Run every rule. A rule that crashes is reported instead of stopping the whole check. */
export function runRules(ctx, rules = RULES) {
  const results = [];
  for (const rule of rules) {
    let issues;
    try {
      issues = rule.run(ctx);
    } catch (err) {
      issues = [info(`This check could not run: ${err.message}`)];
    }
    results.push({
      id: rule.id, category: rule.category, title: rule.title,
      issues: issues.map((i) => ({ ...i, rule: rule.id, category: rule.category })),
    });
  }
  return results;
}
