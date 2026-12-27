// Turns rule results into a score, a status and a CSV file. No DOM here either.

import { t } from './i18n.js';

export const PENALTY = { error: 10, warning: 3, info: 0 };

export const STATUS = {
  READY: { key: 'ready', label: t('Ready to publish', 'Lista para publicar') },
  PARTIAL: { key: 'partial', label: t('No problems found, but some checks were not done', 'Sin problemas, pero con controles sin hacer') },
  REVIEW: { key: 'review', label: t('Needs review', 'Para revisar') },
  BLOCKED: { key: 'blocked', label: t('Not ready', 'No publicar todavía') },
};

export function summarize(results) {
  const issues = results.flatMap((r) => r.issues);
  const count = (severity) => issues.filter((i) => i.severity === severity).length;
  const errors = count('error');
  const warnings = count('warning');
  const infos = count('info');
  const score = Math.max(0, 100 - errors * PENALTY.error - warnings * PENALTY.warning);
  const passed = results.filter((r) => r.status === 'passed').length;
  const skipped = results.filter((r) => r.status === 'not-run').length;
  // One error is enough to block: a page with the wrong date should never go out,
  // even if everything else is perfect and the score looks high.
  const status = errors ? STATUS.BLOCKED : warnings ? STATUS.REVIEW : skipped ? STATUS.PARTIAL : STATUS.READY;
  return { issues, errors, warnings, infos, score, status, passed, skipped, total: results.length };
}

// Excel in Spanish expects semicolons between columns; in English, commas.
const SEPARATOR = t(',', ';');

export const SEVERITY_LABEL = {
  error: t('Error', 'Error'), warning: t('Warning', 'Advertencia'), info: t('Note', 'Nota'),
};

function csvCell(value) {
  const text = String(value ?? '');
  return /[",;\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV with a UTF-8 marker so Excel shows accents (á, ñ) correctly. */
export function toCsv(results, { eventName = '', checkedAt = '' } = {}) {
  const summary = summarize(results);
  const rows = [
    t(['Event', eventName], ['Evento', eventName]),
    t(['Checked at', checkedAt], ['Revisado', checkedAt]),
    t(['Status', summary.status.label], ['Estado', summary.status.label]),
    t(['Score', summary.score], ['Puntaje', summary.score]),
    [],
    t(['Severity', 'Category', 'Check', 'Problem', 'Expected', 'Found', 'How to fix'], ['Gravedad', 'Categoría', 'Control', 'Problema', 'Esperado', 'Encontrado', 'Cómo corregirlo']),
    ...results.flatMap((r) => r.issues.map((i) => [SEVERITY_LABEL[i.severity], i.category, r.title, i.message, i.expected, i.found, i.fix])),
    ...results.filter((r) => r.status === 'not-run')
      .map((r) => [t('Not checked', 'No realizado'), r.category, r.title, r.reason, '', '', '']),
  ];
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(SEPARATOR)).join('\r\n')}\r\n`;
}
