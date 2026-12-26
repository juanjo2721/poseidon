// Two languages, one codebase. The page chooses with <html lang="en"> or <html lang="es">,
// and every message is written as t('English', 'Español') right where it is used, so a
// text and its translation can't drift apart. Outside a browser (tests) it is English.

export const LANG = globalThis.document?.documentElement.lang === 'es' ? 'es' : 'en';

export const t = (en, es) => (LANG === 'es' ? es : en);
