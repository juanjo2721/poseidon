// Turns rule results into a score, a status and a CSV file. No DOM here either.

export const PENALTY = { error: 10, warning: 3, info: 0 };

export const STATUS = {
  READY: { key: 'ready', label: 'Ready to publish' },
  REVIEW: { key: 'review', label: 'Needs review' },
  BLOCKED: { key: 'blocked', label: 'Not ready' },
};

export function summarize(results) {
  const issues = results.flatMap((r) => r.issues);
  const count = (severity) => issues.filter((i) => i.severity === severity).length;
  const errors = count('error');
  const warnings = count('warning');
  const infos = count('info');
  const score = Math.max(0, 100 - errors * PENALTY.error - warnings * PENALTY.warning);
  // One error is enough to block: a page with the wrong date should never go out,
  // even if everything else is perfect and the score looks high.
  const status = errors ? STATUS.BLOCKED : warnings ? STATUS.REVIEW : STATUS.READY;
  const passed = results.filter((r) => !r.issues.some((i) => i.severity !== 'info')).length;
  return { issues, errors, warnings, infos, score, status, passed, total: results.length };
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV with a UTF-8 marker so Excel shows accents (á, ñ) correctly. */
export function toCsv(results, { eventName = '', checkedAt = '' } = {}) {
  const summary = summarize(results);
  const rows = [
    ['Event', eventName],
    ['Checked at', checkedAt],
    ['Status', summary.status.label],
    ['Score', summary.score],
    [],
    ['Severity', 'Category', 'Check', 'Problem', 'Expected', 'Found', 'How to fix'],
    ...results.flatMap((r) => r.issues.map((i) => [i.severity, i.category, r.title, i.message, i.expected, i.found, i.fix])),
  ];
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
