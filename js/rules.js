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
//
// An empty list means "checked, and it is fine". When a rule lacks the data it needs, it
// returns notRun('reason') instead, so "not checked" is never shown as "passed".

import {
  findDates, findTimes, findPrices, findDistances, normalize, sameKm,
  timeToMinutes, minutesToTime, formatGs, weekdayOf, WEEKDAYS,
} from './text.js';
import { t } from './i18n.js';

export const SEVERITY = { ERROR: 'error', WARNING: 'warning', INFO: 'info' };

/** Slowest pace we plan for when checking that the event lasts long enough. */
export const SLOW_PACE_MIN_PER_KM = 7;

const DAY_NAMES = t(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']);

function issue(severity, message, { expected = '', found = '', fix = '' } = {}) {
  return { severity, message, expected, found, fix };
}

const error = (message, details) => issue(SEVERITY.ERROR, message, details);
const warning = (message, details) => issue(SEVERITY.WARNING, message, details);
const info = (message, details) => issue(SEVERITY.INFO, message, details);

/** Result of a rule that could not do its job. */
const notRun = (reason) => ({ notRun: reason });

const eventYear = (brief) => Number(String(brief.date ?? '').slice(0, 4)) || null;

function excerpt(text, index, length = 60) {
  const start = Math.max(0, index - 20);
  return `${start > 0 ? '…' : ''}${text.slice(start, index + length).replace(/\s+/g, ' ').trim()}…`;
}

/** Prices that are correct: from the ticket list when given, otherwise from the brief. */
function knownPrices(ctx) {
  const prices = ctx.tickets.length ? ctx.tickets.map((x) => x.price) : ctx.brief.distances.map((d) => d.price);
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
  category: t('Event brief', 'Ficha del evento'),
  title: t('The brief has every required field', 'La ficha tiene todos los campos obligatorios'),
  run({ brief }) {
    const issues = [];
    const required = { name: t('Event name', 'Nombre del evento'), date: t('Event date', 'Fecha del evento'), startTime: t('Start time', 'Hora de inicio'), venue: t('Venue', 'Lugar') };
    for (const [key, label] of Object.entries(required)) {
      if (!String(brief[key] ?? '').trim()) {
        issues.push(error(t(`${label} is missing from the brief.`, `Falta un dato en la ficha: ${label}.`), { fix: t(`Fill in "${label}" in step 1.`, `Completá "${label}" en el paso 1.`) }));
      }
    }
    if (!brief.distances.length) {
      issues.push(error(t('The brief has no distances.', 'La ficha no tiene distancias.'), { fix: t('Add at least one distance with its price.', 'Agregá al menos una distancia con su precio.') }));
    }
    brief.distances.forEach((d, i) => {
      const name = d.label || t(`Distance ${i + 1}`, `Distancia ${i + 1}`);
      if (!(d.km > 0)) issues.push(error(t(`${name}: the distance in km is missing.`, `${name}: falta la distancia en km.`), { fix: t('Enter the distance, e.g. 21.1.', 'Ingresá la distancia, por ejemplo 21,1.') }));
      if (!(d.price > 0)) issues.push(error(t(`${name}: the price is missing.`, `${name}: falta el precio.`), { fix: t('Enter the price in guaraníes.', 'Ingresá el precio en guaraníes.') }));
    });
    const kms = brief.distances.map((d) => d.km).filter((km) => km > 0);
    const repeated = kms.filter((km, i) => kms.findIndex((other) => sameKm(other, km)) !== i);
    for (const km of new Set(repeated)) {
      issues.push(warning(t(`The brief lists ${km} km more than once.`, `La ficha repite la distancia de ${km} km.`), { fix: t('Keep one row per distance.', 'Dejá una sola fila por distancia.') }));
    }
    return issues;
  },
};

const briefDates = {
  id: 'brief-dates',
  category: t('Event brief', 'Ficha del evento'),
  title: t('Brief dates are valid and in order', 'Las fechas de la ficha son válidas y están en orden'),
  run({ brief, today }) {
    const issues = [];
    if (!brief.date) return issues;
    if (brief.date < today) {
      issues.push(error(t('The event date has already passed.', 'La fecha del evento ya pasó.'), { found: brief.date, fix: t('Check the year of the event.', 'Revisá el año del evento.') }));
    }
    if (brief.registrationClose && brief.registrationClose > brief.date) {
      issues.push(error(t('Registration closes after the event.', 'Las inscripciones cierran después del evento.'), {
        expected: t(`On or before ${brief.date}`, `Hasta el ${brief.date}`), found: brief.registrationClose,
      }));
    }
    if (brief.kitPickup && brief.kitPickup > brief.date) {
      issues.push(error(t('Kit pickup is after the event.', 'El retiro de kits es después del evento.'), { expected: t(`On or before ${brief.date}`, `Hasta el ${brief.date}`), found: brief.kitPickup }));
    }
    return issues;
  },
};

const scheduleOrder = {
  id: 'schedule-order',
  category: t('Dates & times', 'Fechas y horarios'),
  title: t('Distance start times fit the event schedule', 'Las largadas coinciden con el horario del evento'),
  run({ brief }) {
    const issues = [];
    const start = timeToMinutes(brief.startTime);
    const end = timeToMinutes(brief.endTime);
    if (end === null && !brief.distances.some((d) => d.startTime)) {
      return notRun(t('The brief has no end time and no start time per distance.', 'La ficha no tiene hora de fin ni hora de largada por distancia.'));
    }
    if (start !== null && end !== null && end <= start) {
      issues.push(error(t('The event ends before it starts.', 'El evento termina antes de empezar.'), { found: `${brief.startTime} – ${brief.endTime}` }));
    }
    for (const d of brief.distances) {
      const at = timeToMinutes(d.startTime);
      if (at === null) continue;
      if (start !== null && at < start) {
        issues.push(warning(t(`${d.km} km starts before the event start time.`, `Los ${d.km} km largan antes de la hora de inicio del evento.`), { expected: t(`${brief.startTime} or later`, `${brief.startTime} o más tarde`), found: d.startTime }));
      }
      if (end !== null && at >= end) {
        issues.push(warning(t(`${d.km} km starts after the event ends.`, `Los ${d.km} km largan después de que termina el evento.`), { expected: t(`Before ${brief.endTime}`, `Antes de las ${brief.endTime}`), found: d.startTime }));
      }
    }
    return issues;
  },
};

const endTimePlausible = {
  id: 'end-time-plausible',
  category: t('Dates & times', 'Fechas y horarios'),
  title: t('The event lasts long enough for its longest distance', 'El evento dura lo suficiente para su distancia más larga'),
  run({ brief, page }) {
    const endTime = brief.endTime || timeFromDateTime(page.jsonLd?.endDate);
    const end = timeToMinutes(endTime);
    const longest = [...brief.distances].filter((d) => d.km > 0).sort((a, b) => b.km - a.km)[0];
    const start = timeToMinutes(longest?.startTime || brief.startTime);
    if (end === null || start === null || !longest) {
      return notRun(t('The end time, start time or distances are missing.', 'Falta la hora de fin, la hora de inicio o las distancias.'));
    }
    const needed = Math.round(longest.km * SLOW_PACE_MIN_PER_KM);
    if (end - start >= needed) return [];
    return [warning(t(`The event ends at ${endTime}, ${end - start} minutes after the ${longest.km} km start.`, `El evento termina a las ${endTime}, ${end - start} minutos después de la largada de ${longest.km} km.`), {
      expected: t(`Ends at ${minutesToTime(start + needed)} or later (${SLOW_PACE_MIN_PER_KM} min/km pace)`, `Termina a las ${minutesToTime(start + needed)} o más tarde (ritmo de ${SLOW_PACE_MIN_PER_KM} min/km)`),
      found: endTime,
      fix: t('Set the end time to when the last runners finish, or when the course closes.', 'Poné la hora en que llegan los últimos corredores o en que cierra el circuito.'),
    })];
  },
};

// ------------------------------------------------------------ Required content

const pageName = {
  id: 'page-name',
  category: t('Required content', 'Contenido obligatorio'),
  title: t('The page shows the event name', 'La página muestra el nombre del evento'),
  run({ brief, page }) {
    if (!brief.name) return [];
    const name = normalize(brief.name);
    if (normalize(page.title).includes(name)) return [];
    if (normalize(page.text).includes(name)) {
      return [warning(t('The event name is in the text but not in the main title.', 'El nombre del evento está en el texto, pero no en el título principal.'), { expected: brief.name, found: page.title || t('(no title)', '(sin título)') })];
    }
    return [error(t('The event name does not appear on the page.', 'El nombre del evento no aparece en la página.'), { expected: brief.name, found: page.title || t('(no title)', '(sin título)') })];
  },
};

const pageVenue = {
  id: 'page-venue',
  category: t('Required content', 'Contenido obligatorio'),
  title: t('The page shows the venue', 'La página muestra el lugar'),
  run({ brief, page }) {
    if (!brief.venue || normalize(page.text).includes(normalize(brief.venue))) return [];
    return [error(t('The venue does not appear on the page.', 'El lugar no aparece en la página.'), { expected: brief.venue, fix: t('Add the start location, with the same wording as the brief.', 'Agregá el lugar de largada, escrito igual que en la ficha.') })];
  },
};

const pageContact = {
  id: 'page-contact',
  category: t('Required content', 'Contenido obligatorio'),
  title: t('Runners can contact the organizer', 'Los corredores pueden contactar al organizador'),
  run({ brief, page }) {
    if (brief.contact) {
      if (normalize(page.text).includes(normalize(brief.contact))
        || page.links.some((l) => normalize(l.href).includes(normalize(brief.contact)))) return [];
      return [warning(t('The contact from the brief is not on the page.', 'El contacto de la ficha no está en la página.'), { expected: brief.contact })];
    }
    const hasLink = page.links.some((l) => /^(mailto:|tel:)|wa\.me|whatsapp|facebook\.com|instagram\.com/i.test(l.href ?? ''));
    const hasText = /[\w.+-]+@[\w-]+\.[\w.]+|(\+595|09\d{2})[\s\d-]{6,}/.test(page.text);
    if (hasLink || hasText) return [];
    return [warning(t('No contact found (email, phone, WhatsApp or social media).', 'No se encontró ningún contacto (email, teléfono, WhatsApp o redes sociales).'), { fix: t('Add a way to reach the organizer.', 'Agregá una forma de contactar al organizador.') })];
  },
};

const pageRulesDocument = {
  id: 'page-rules-document',
  category: t('Required content', 'Contenido obligatorio'),
  title: t('The page links to the race rules', 'La página enlaza al reglamento'),
  run({ page }) {
    const words = /reglamento|bases y condiciones|rules/i;
    if (page.links.some((l) => words.test(linkName(l)) || words.test(l.href ?? ''))) return [];
    const hint = page.links.some((l) => !linkName(l) && l.imageAlts.length)
      ? t(' If the rules button is an image, give it alt text such as "Reglamento".', ' Si el botón del reglamento es una imagen, ponele un texto alternativo como "Reglamento".')
      : '';
    return [warning(t('No link to the race rules (reglamento) found.', 'No se encontró un enlace al reglamento.'), { fix: t(`Add a link named "Reglamento".${hint}`, `Agregá un enlace llamado "Reglamento".${hint}`) })];
  },
};

// ------------------------------------------------------------- Dates & times

const pageEventDate = {
  id: 'page-event-date',
  category: t('Dates & times', 'Fechas y horarios'),
  title: t('The page shows the event date', 'La página muestra la fecha del evento'),
  run({ brief, page }) {
    if (!brief.date) return [];
    const [y, m, d] = brief.date.split('-').map(Number);
    const dates = findDates(page.text, y);
    if (dates.some((x) => x.day === d && x.month === m && x.year === y)) return [];
    const weekday = DAY_NAMES[weekdayOf(brief.date)];
    return [error(t('The event date does not appear on the page.', 'La fecha del evento no aparece en la página.'), {
      expected: `${weekday}, ${brief.date}`,
      found: dates.map((x) => x.raw).slice(0, 3).join(' · ') || t('(no dates found)', '(no se encontraron fechas)'),
    })];
  },
};

const pageDateValidity = {
  id: 'page-date-validity',
  category: t('Dates & times', 'Fechas y horarios'),
  title: t('Every date on the page exists and has the right weekday', 'Todas las fechas de la página existen y tienen el día de la semana correcto'),
  run({ brief, page }) {
    const issues = [];
    const seen = new Set();
    const dates = findDates(page.text, eventYear(brief));
    if (!dates.length) return notRun(t('No dates were found on the page.', 'No se encontraron fechas en la página.'));
    for (const date of dates) {
      if (seen.has(date.raw)) continue;
      seen.add(date.raw);
      if (!date.valid) {
        issues.push(error(t('This date does not exist.', 'Esta fecha no existe.'), { found: date.raw }));
      } else if (date.weekday !== null && date.year && date.weekday !== weekdayOf(date.iso)) {
        const right = WEEKDAYS[weekdayOf(date.iso)];
        issues.push(error(t('The weekday does not match the date.', 'El día de la semana no corresponde a la fecha.'), {
          expected: `${right.charAt(0).toUpperCase()}${right.slice(1)} (${date.iso})`,
          found: date.raw,
          fix: t('Fix the weekday, or the day number if the weekday is right.', 'Corregí el día de la semana, o el número si el día de la semana está bien.'),
        }));
      }
    }
    return issues;
  },
};

/** Same check for two optional dates of the brief, reported separately. */
function keyDateRule(id, key, title, label) {
  return {
    id,
    category: t('Dates & times', 'Fechas y horarios'),
    title,
    run({ brief, page }) {
      if (!brief[key]) {
        return notRun(t(`The brief has no ${label}. Add it in step 1.`, `La ficha no tiene ${label}. Agregala en el paso 1.`));
      }
      const [y, m, d] = brief[key].split('-').map(Number);
      const dates = findDates(page.text, eventYear(brief));
      if (dates.some((x) => x.day === d && x.month === m && x.year === y)) return [];
      return [warning(t(`The ${label} is not on the page.`, `La ${label} no está en la página.`), { expected: brief[key], fix: t(`Mention the ${label}.`, `Mencioná la ${label}.`) })];
    },
  };
}

const pageRegistrationClose = keyDateRule(
  'page-registration-close', 'registrationClose',
  t('The page shows when registration closes', 'La página muestra el cierre de inscripciones'),
  t('registration close date', 'fecha de cierre de inscripciones'),
);

const pageKitPickup = keyDateRule(
  'page-kit-pickup', 'kitPickup',
  t('The page shows the kit pickup date', 'La página muestra la fecha de retiro de kits'),
  t('kit pickup date', 'fecha de retiro de kits'),
);

const pageStartTime = {
  id: 'page-start-time',
  category: t('Dates & times', 'Fechas y horarios'),
  title: t('The page shows the start time', 'La página muestra la hora de inicio'),
  run({ brief, page }) {
    if (!brief.startTime) return [];
    const times = findTimes(page.text);
    if (times.includes(brief.startTime)) return [];
    return [error(t('The start time does not appear on the page.', 'La hora de inicio no aparece en la página.'), { expected: brief.startTime, found: [...new Set(times)].join(', ') || t('(no times found)', '(no se encontraron horarios)') })];
  },
};

const pageDistanceTimes = {
  id: 'page-distance-times',
  category: t('Dates & times', 'Fechas y horarios'),
  title: t('Start times per distance match the brief', 'La largada de cada distancia coincide con la ficha'),
  run({ brief, page }) {
    const issues = [];
    const lines = page.text.split('\n');
    const timed = brief.distances.filter((d) => d.startTime && d.km > 0);
    if (!timed.length) {
      return notRun(t('The brief has no start time per distance.', 'La ficha no tiene la hora de largada de cada distancia.'));
    }
    for (const d of timed) {
      const line = lines.find((l) => findTimes(l).length && findDistances(l).some((x) => sameKm(x.km, d.km)));
      if (!line) {
        issues.push(info(t(`The page has no start time next to ${d.km} km, so it was not compared.`, `La página no tiene una hora junto a ${d.km} km, así que no se comparó.`), { expected: d.startTime }));
        continue;
      }
      const times = findTimes(line);
      if (!times.includes(d.startTime)) {
        issues.push(error(t(`The ${d.km} km start time on the page is different from the brief.`, `La hora de largada de ${d.km} km en la página es distinta a la de la ficha.`), {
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
  category: t('Distances & prices', 'Distancias y precios'),
  title: t('The page lists the same distances as the brief', 'La página tiene las mismas distancias que la ficha'),
  run({ brief, page }) {
    const issues = [];
    const onPage = findDistances(page.text);
    for (const d of brief.distances) {
      if (d.km > 0 && !onPage.some((x) => sameKm(x.km, d.km))) {
        issues.push(error(t(`${d.km} km is in the brief but not on the page.`, `La distancia de ${d.km} km está en la ficha, pero no en la página.`), { expected: d.label || `${d.km} km` }));
      }
    }
    const extra = new Set(onPage.filter((x) => !brief.distances.some((d) => sameKm(d.km, x.km))).map((x) => x.km));
    for (const km of extra) {
      issues.push(warning(t(`The page mentions ${km} km, which is not in the brief.`, `La página menciona ${km} km, que no está en la ficha.`), { found: `${km} km`, fix: t('Remove it, or add it to the brief.', 'Quitala de la página o agregala a la ficha.') }));
    }
    return issues;
  },
};

const ticketPrices = {
  id: 'ticket-prices',
  category: t('Distances & prices', 'Distancias y precios'),
  title: t('Every distance has a ticket with the right price', 'Cada distancia tiene una entrada con el precio correcto'),
  run({ brief, tickets }) {
    if (!tickets.length) {
      return notRun(t('No ticket list was provided. Paste it from the "Comprar e-ticket" window in step 3.', 'No se cargó la lista de entradas. Pegala desde la ventana "Comprar e-ticket" en el paso 3.'));
    }
    const issues = [];
    for (const d of brief.distances) {
      if (!(d.km > 0)) continue;
      const matches = tickets.filter((x) => x.km !== null && sameKm(x.km, d.km));
      if (!matches.length) {
        issues.push(error(t(`No ticket found for ${d.km} km.`, `No hay ninguna entrada para ${d.km} km.`), { expected: t(`${d.label || `${d.km} km`} at ${formatGs(d.price)}`, `${d.label || `${d.km} km`} a ${formatGs(d.price)}`) }));
        continue;
      }
      for (const ticket of matches) {
        if (d.price > 0 && ticket.price !== d.price) {
          issues.push(error(t(`Ticket price for ${d.km} km is different from the brief.`, `El precio de la entrada de ${d.km} km es distinto al de la ficha.`), {
            expected: formatGs(d.price), found: `${ticket.name}: ${formatGs(ticket.price)}`,
          }));
        }
      }
    }
    for (const ticket of tickets) {
      if (ticket.km === null) {
        issues.push(info(t(`Ticket "${ticket.name}" has no distance in its name.`, `La entrada "${ticket.name}" no tiene la distancia en el nombre.`), { fix: t('Fine for extras (t-shirt, kids run); otherwise add the distance.', 'Está bien para extras (remera, corrida infantil); si no, agregá la distancia.') }));
      } else if (!brief.distances.some((d) => sameKm(d.km, ticket.km))) {
        issues.push(warning(t(`Ticket "${ticket.name}" is for a distance that is not in the brief.`, `La entrada "${ticket.name}" es para una distancia que no está en la ficha.`), { found: `${ticket.km} km` }));
      }
    }
    return issues;
  },
};

const fromPrice = {
  id: 'from-price',
  category: t('Distances & prices', 'Distancias y precios'),
  title: t('The "Desde" price is the lowest price', 'El precio "Desde" es el más bajo'),
  run(ctx) {
    const match = ctx.page.text.match(/desde\s*\n?\s*((?:Gs\.?|₲)\s?[\d.]+)/i);
    const prices = knownPrices(ctx);
    if (!match || !prices.length) {
      return notRun(t('The page has no "Desde" price, or there are no prices to compare it with.', 'La página no tiene un precio "Desde", o no hay precios para compararlo.'));
    }
    const shown = findPrices(match[1])[0]?.value;
    const lowest = Math.min(...prices);
    if (shown === lowest) return [];
    return [error(t('The "Desde" (from) price is not the lowest ticket price.', 'El precio "Desde" no es el de la entrada más barata.'), { expected: formatGs(lowest), found: match[0].replace(/\s+/g, ' ') })];
  },
};

const unknownPrices = {
  id: 'unknown-prices',
  category: t('Distances & prices', 'Distancias y precios'),
  title: t('Every price on the page is a known price', 'Todos los precios de la página son conocidos'),
  run(ctx) {
    const known = knownPrices(ctx);
    const onPage = findPrices(ctx.page.text);
    if (!known.length || !onPage.length) {
      return notRun(t('There are no prices to compare.', 'No hay precios para comparar.'));
    }
    const seen = new Set();
    return onPage
      .filter((p) => !known.includes(p.value) && !seen.has(p.value) && seen.add(p.value))
      .map((p) => warning(t(`The page shows ${formatGs(p.value)}, which is not a price in the brief or tickets.`, `La página muestra ${formatGs(p.value)}, que no figura en la ficha ni en las entradas.`), {
        found: excerpt(ctx.page.text, p.index), fix: t('Check whether it is an old price.', 'Fijate si es un precio viejo.'),
      }));
  },
};

// ---------------------------------------------------------------- Consistency

const formatConsistency = {
  id: 'format-consistency',
  category: t('Consistency', 'Consistencia'),
  title: t('Distances and prices are written the same way', 'Las distancias y los precios tienen un formato uniforme'),
  run({ page }) {
    const issues = [];
    const groups = [
      [t('distances', 'distancias'), findDistances(page.text)],
      [t('prices', 'precios'), findPrices(page.text)],
    ];
    for (const [label, items] of groups) {
      const styles = [...new Set(items.map((x) => x.style))];
      if (styles.length > 1) {
        const examples = styles.map((s) => items.find((x) => x.style === s).raw);
        issues.push(info(t(`The page writes ${label} in ${styles.length} different ways.`, `La página escribe ${label} de ${styles.length} formas distintas.`), {
          found: examples.join(' · '), fix: t('Pick one format and use it everywhere.', 'Elegí un formato y usalo en toda la página.'),
        }));
      }
    }
    return issues;
  },
};

const ticketCapitalization = {
  id: 'ticket-capitalization',
  category: t('Consistency', 'Consistencia'),
  title: t('Ticket names use the same capitalization', 'Los nombres de las entradas usan las mismas mayúsculas'),
  run({ tickets }) {
    if (tickets.length < 2) {
      return notRun(t('It needs a list of at least two tickets (step 3).', 'Necesita una lista de al menos dos entradas (paso 3).'));
    }
    const variants = new Map();
    for (const ticket of tickets) {
      for (const word of ticket.name.match(/\p{L}{3,}/gu) ?? []) {
        const key = word.toLowerCase();
        if (!variants.has(key)) variants.set(key, new Set());
        variants.get(key).add(word);
      }
    }
    return [...variants.values()]
      .filter((forms) => forms.size > 1)
      .map((forms) => warning(t('Ticket names mix capitalization.', 'Los nombres de las entradas mezclan mayúsculas y minúsculas.'), {
        found: [...forms].map((f) => `"${f}"`).join(' / '),
        fix: t('Use the same capitalization in every ticket name.', 'Usá las mismas mayúsculas en todas las entradas.'),
      }));
  },
};

// ------------------------------------------------------------ Structured data

const structuredData = {
  id: 'structured-data',
  category: t('Structured data', 'Datos estructurados'),
  title: t('Search engine data (schema.org) matches the brief', 'Los datos para buscadores (schema.org) coinciden con la ficha'),
  run(ctx) {
    const { brief, page, tickets } = ctx;
    const ld = page.jsonLd;
    if (!ld) {
      return notRun(t('No schema.org Event data found. This is expected for pasted content: upload the saved page (step 2) to include it.', 'No se encontraron datos schema.org del evento. Es normal si pegaste el contenido: subí la página guardada (paso 2) para incluirlos.'));
    }
    const issues = [];
    if (brief.name && normalize(ld.name) !== normalize(brief.name)) {
      issues.push(warning(t('The name for search engines is different from the brief.', 'El nombre para buscadores es distinto al de la ficha.'), { expected: brief.name, found: ld.name ?? t('(none)', '(ninguno)') }));
    }
    if (brief.date && isoDateFromDateTime(ld.startDate) !== brief.date) {
      issues.push(error(t('The start date for search engines is different from the brief.', 'La fecha de inicio para buscadores es distinta a la de la ficha.'), { expected: brief.date, found: ld.startDate ?? t('(none)', '(ninguno)') }));
    }
    const ldStart = timeFromDateTime(ld.startDate);
    if (brief.startTime && ldStart && ldStart !== brief.startTime) {
      issues.push(error(t('The start time for search engines is different from the brief.', 'La hora de inicio para buscadores es distinta a la de la ficha.'), { expected: brief.startTime, found: ldStart }));
    }
    const ldEnd = timeFromDateTime(ld.endDate);
    if (brief.endTime && ldEnd && ldEnd !== brief.endTime) {
      issues.push(warning(t('The end time for search engines is different from the brief.', 'La hora de fin para buscadores es distinta a la de la ficha.'), { expected: brief.endTime, found: ldEnd }));
    }
    const offers = [].concat(ld.offers ?? [])[0];
    const prices = knownPrices(ctx);
    if (offers && prices.length) {
      const low = Number(offers.lowPrice ?? offers.price);
      const high = Number(offers.highPrice ?? offers.price);
      if (Number.isFinite(low) && low !== Math.min(...prices)) {
        issues.push(error(t('The lowest price for search engines is wrong.', 'El precio más bajo para buscadores es incorrecto.'), { expected: formatGs(Math.min(...prices)), found: formatGs(low) }));
      }
      if (Number.isFinite(high) && high !== Math.max(...prices)) {
        issues.push(error(t('The highest price for search engines is wrong.', 'El precio más alto para buscadores es incorrecto.'), { expected: formatGs(Math.max(...prices)), found: formatGs(high) }));
      }
      if (tickets.length && offers.offerCount && Number(offers.offerCount) !== tickets.length) {
        issues.push(warning(t('The number of tickets for search engines is different from the ticket list.', 'La cantidad de entradas para buscadores es distinta a la de la lista.'), { expected: String(tickets.length), found: String(offers.offerCount) }));
      }
    }
    const place = ld.location?.name ?? '';
    if (brief.venue && place && !normalize(brief.venue).split(',')[0].split(' ').every((w) => normalize(place).includes(w))) {
      issues.push(warning(t('The venue for search engines is different from the brief.', 'El lugar para buscadores es distinto al de la ficha.'), { expected: brief.venue, found: place }));
    }
    return issues;
  },
};

// --------------------------------------------------------------------- Images

const images = {
  id: 'images',
  category: t('Images', 'Imágenes'),
  title: t('Images load and have alternative text', 'Las imágenes cargan y tienen texto alternativo'),
  run({ page }) {
    const issues = [];
    if (!page.images.length) {
      return [warning(t('The page has no images.', 'La página no tiene imágenes.'), { fix: t('Add at least the event banner.', 'Agregá al menos el banner del evento.') })];
    }
    const short = (src) => (src.startsWith('data:') ? t('(embedded image)', '(imagen incrustada)') : src.split('/').pop().slice(0, 60));
    for (const img of page.images) {
      if (img.status === 'broken') {
        issues.push(error(t('An image does not load.', 'Una imagen no carga.'), { found: short(img.src), fix: t('Upload the image again or fix its address.', 'Volvé a subir la imagen o corregí su dirección.') }));
      } else if (img.status === 'timeout') {
        issues.push(warning(t('An image took more than 8 seconds to load.', 'Una imagen tardó más de 8 segundos en cargar.'), { found: short(img.src), fix: t('Check its size: compress it if it is very heavy.', 'Revisá su tamaño y comprimila si es muy pesada.') }));
      }
      // Images inside links are covered by the link-name check, to avoid reporting twice.
      if (img.alt === null && !img.inLink) {
        issues.push(warning(t('An image has no alternative text (alt).', 'Una imagen no tiene texto alternativo (alt).'), {
          found: short(img.src), fix: t('Describe the image, e.g. "Mapa del circuito de 10 km". Screen readers read it aloud.', 'Describí la imagen, por ejemplo "Mapa del circuito de 10 km". Los lectores de pantalla lo leen en voz alta.'),
        }));
      }
    }
    const unchecked = page.images.filter((img) => img.status === 'unchecked').length;
    if (unchecked) {
      issues.push(info(t(`${unchecked} image(s) could not be tested because their address is local or relative.`, `No se pudieron probar ${unchecked} imagen(es) porque su dirección es local o relativa.`), {
        fix: t('Paste the content instead, or check them by eye.', 'Pegá el contenido en su lugar, o revisalas a ojo.'),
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
  category: t('Links', 'Enlaces'),
  title: t('Links are complete, safe and descriptive', 'Los enlaces son completos, seguros y descriptivos'),
  run({ page }) {
    if (!page.links.length) return notRun(t('The page has no links.', 'La página no tiene enlaces.'));
    const issues = [];
    for (const link of page.links) {
      const href = (link.href ?? '').trim();
      const name = linkName(link);
      const where = name ? `"${name.slice(0, 50)}"` : href.slice(0, 80) || t('(link with no address)', '(enlace sin dirección)');
      if (!href || href === '#' || /^javascript:/i.test(href)) {
        issues.push(error(t('A link goes nowhere.', 'Un enlace no lleva a ningún lado.'), { found: `${where} → ${href || t('(empty)', '(vacío)')}`, fix: t('Add the real address or remove the link.', 'Poné la dirección real o quitá el enlace.') }));
        continue;
      }
      if (/\s/.test(href) || (/^https?:/i.test(href) && !URL.canParse(href))) {
        issues.push(error(t('A link address is malformed.', 'La dirección de un enlace está mal escrita.'), { found: href.slice(0, 80), fix: t('Copy the address again from the browser.', 'Volvé a copiar la dirección desde el navegador.') }));
        continue;
      }
      if (/^mailto:/i.test(href) && !/^mailto:[^@\s]+@[^@\s]+\.[^@\s]+/i.test(href)) {
        issues.push(error(t('An email link has an invalid address.', 'Un enlace de email tiene una dirección inválida.'), { found: href }));
      }
      if (PRIVATE_URL.test(href)) {
        issues.push(error(t('A link points to a private or editing page.', 'Un enlace apunta a una página privada o de edición.'), { found: href.slice(0, 80), fix: t('Use the public address.', 'Usá la dirección pública.') }));
      }
      if (/^http:\/\//i.test(href)) {
        issues.push(warning(t('A link uses http instead of https.', 'Un enlace usa http en vez de https.'), { found: href.slice(0, 80), fix: t('Use the https:// address if the site supports it.', 'Usá la dirección https:// si el sitio la admite.') }));
      }
      if (!name) {
        issues.push(warning(t('A link has no text or description, so screen readers cannot name it.', 'Un enlace no tiene texto ni descripción, y los lectores de pantalla no pueden nombrarlo.'), {
          found: href.slice(0, 80),
          fix: link.imageAlts.length ? t('Add alt text to the image inside the link.', 'Agregá texto alternativo a la imagen del enlace.') : t('Remove the empty link, or add text to it.', 'Quitá el enlace vacío o agregale texto.'),
        }));
      } else if (GENERIC_TEXT.test(name)) {
        issues.push(warning(t(`A link says only "${name}".`, `Un enlace dice solo "${name}".`), { found: href.slice(0, 80), fix: t('Say where it goes, e.g. "Descargar el reglamento".', 'Decí a dónde lleva, por ejemplo "Descargar el reglamento".') }));
      }
      if (/(drive|docs)\.google\.com/i.test(href)) {
        issues.push(info(t('A link opens a Google Drive file.', 'Un enlace abre un archivo de Google Drive.'), { found: where, fix: t('Check that sharing is set to "Anyone with the link".', 'Revisá que esté compartido con "Cualquier persona con el enlace".') }));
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
  category: t('Text', 'Texto'),
  title: t('No placeholder text, repeated words or common misspellings', 'No hay textos provisorios, palabras repetidas ni errores comunes'),
  run({ page }) {
    const issues = [];
    const { text } = page;
    for (const m of text.matchAll(PLACEHOLDER_ERRORS)) {
      issues.push(error(t('Placeholder text was left on the page.', 'Quedó un texto provisorio en la página.'), { found: excerpt(text, m.index), fix: t('Replace it with the real information.', 'Reemplazalo por la información real.') }));
    }
    for (const m of text.matchAll(PLACEHOLDER_WARNINGS)) {
      issues.push(warning(t('Some information is still marked as pending.', 'Hay información que sigue marcada como pendiente.'), { found: excerpt(text, m.index), fix: t('Confirm it before publishing, if possible.', 'Confirmala antes de publicar, si es posible.') }));
    }
    for (const m of text.matchAll(/(?<!\p{L})(\p{L}+)\s+\1(?!\p{L})/giu)) {
      issues.push(warning(t(`Repeated word: "${m[1]} ${m[1]}".`, `Palabra repetida: "${m[1]} ${m[1]}".`), { found: excerpt(text, m.index) }));
    }
    const reported = new Set();
    for (const m of text.matchAll(/\p{L}+/gu)) {
      const word = m[0].toLowerCase();
      const right = GLOSSARY[word];
      if (right && !reported.has(word)) {
        reported.add(word);
        issues.push(warning(t(`Possible misspelling: "${m[0]}".`, `Posible error de ortografía: "${m[0]}".`), { expected: right, found: excerpt(text, m.index) }));
      }
    }
    return issues;
  },
};

export const RULES = [
  briefRequired, briefDates, scheduleOrder, endTimePlausible,
  pageName, pageVenue, pageContact, pageRulesDocument,
  pageEventDate, pageDateValidity, pageRegistrationClose, pageKitPickup, pageStartTime, pageDistanceTimes,
  pageDistances, ticketPrices, fromPrice, unknownPrices,
  formatConsistency, ticketCapitalization,
  structuredData, images, links, textQuality,
];

/**
 * Run every rule. Each result is "passed" (nothing to report), "issues" or "not-run"
 * (with a reason). A rule that crashes counts as not run and doesn't stop the others.
 */
export function runRules(ctx, rules = RULES) {
  const results = [];
  for (const rule of rules) {
    let outcome;
    try {
      outcome = rule.run(ctx);
    } catch (err) {
      outcome = notRun(t(`Unexpected error: ${err.message}`, `Error inesperado: ${err.message}`));
    }
    const issues = outcome.notRun ? [] : outcome;
    results.push({
      id: rule.id, category: rule.category, title: rule.title,
      status: outcome.notRun ? 'not-run' : issues.length ? 'issues' : 'passed',
      reason: outcome.notRun ?? '',
      issues: issues.map((i) => ({ ...i, rule: rule.id, category: rule.category })),
    });
  }
  return results;
}
