// Turns the HTML of an event page into a plain "page" object that the rules can read.
// This is the only file (with images.js) that needs a browser: DOMParser parses the HTML
// without running its scripts or showing it, which keeps pasted content from doing harm.

const BLOCK_TAGS = new Set([
  'P', 'DIV', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BR', 'TR', 'TABLE',
  'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'FIGURE', 'FIGCAPTION', 'BLOCKQUOTE', 'MAIN',
  'NAV', 'ASIDE', 'DT', 'DD', 'HR', 'BUTTON',
]);
const CELL_TAGS = new Set(['TD', 'TH']);
const ABSOLUTE = /^(https?:|data:)/i;
const IMAGE_FILE = /^https?:\/\/\S+\.(png|jpe?g|gif|webp|svg|avif)(\?\S*)?$/i;

/** Text of a node with line breaks between blocks, like the page shows it. */
export function textOf(node) {
  let out = '';
  const walk = (parent) => {
    for (const child of parent.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        out += child.nodeValue;
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const block = BLOCK_TAGS.has(child.tagName);
        if (block) out += '\n';
        walk(child);
        if (block) out += '\n';
        if (CELL_TAGS.has(child.tagName)) out += '\t';
      }
    }
  };
  walk(node);
  return out
    .split('\n')
    .map((line) => line.replace(/[^\S\t]+/g, ' ').replace(/[ \t]+$/g, '').replace(/^ +/, ''))
    .filter((line) => line.trim())
    .join('\n');
}

function resolve(href, base) {
  if (!href) return null;
  if (ABSOLUTE.test(href)) return href;
  if (!base) return null;
  try { return new URL(href, base).href; } catch { return null; }
}

/** Find the schema.org Event block that sites add for search engines, if the HTML kept it. */
function findEventJsonLd(doc) {
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(script.textContent);
      const items = Array.isArray(data) ? data : data['@graph'] ?? [data];
      const event = items.find((item) => /Event$/.test([].concat(item['@type'] ?? []).join(' ')));
      if (event) return event;
    } catch {
      // A broken JSON-LD block is simply ignored here.
    }
  }
  return null;
}

function imageSource(img, base) {
  const src = img.getAttribute('src') ?? '';
  if (ABSOLUTE.test(src)) return { url: src, raw: src };
  // "Save page as" rewrites images to local copies (./Page_files/x.png).
  // Some sites keep the original address in another attribute; use it when present.
  for (const attr of img.attributes) {
    if (IMAGE_FILE.test(attr.value)) return { url: attr.value, raw: src };
  }
  if (/_files\//.test(src)) return { url: null, raw: src };
  return { url: resolve(src, base), raw: src };
}

/**
 * @param {string} html   Full HTML (saved page) or a fragment (pasted content).
 * @param {object} [options]
 * @param {string} [options.baseUrl] Address used to resolve relative links and images.
 */
export function parsePage(html, { baseUrl } = {}) {
  const doc = new DOMParser().parseFromString(html, 'text/html');

  // Chrome writes "<!-- saved from url=(0084)https://... -->" at the top of saved pages.
  const savedFrom = html.match(/<!--\s*saved from url=\(\d+\)(\S+?)\s*-->/i)?.[1];
  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href')
    ?? doc.querySelector('meta[property="og:url"]')?.getAttribute('content');
  const base = baseUrl ?? savedFrom ?? (canonical && ABSOLUTE.test(canonical) ? canonical : null);

  const jsonLd = findEventJsonLd(doc);
  const metaTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute('content')
    ?? doc.title ?? '';

  doc.querySelectorAll('script, style, noscript, template, svg, iframe').forEach((n) => n.remove());

  // Only check the event content, not the platform's menu and footer.
  const root = doc.querySelector('main') ?? doc.body;

  const headings = [...root.querySelectorAll('h1, h2, h3')].map((h) => textOf(h)).filter(Boolean);

  const images = [...root.querySelectorAll('img')].map((img) => {
    const { url, raw } = imageSource(img, base);
    const link = img.closest('a');
    return { src: raw, url, alt: img.getAttribute('alt'), inLink: Boolean(link), status: url ? 'pending' : 'unchecked' };
  });

  const links = [...root.querySelectorAll('a')].map((a) => {
    const href = a.getAttribute('href');
    return {
      href,
      url: resolve(href, base),
      text: textOf(a).replace(/\s+/g, ' ').trim(),
      ariaLabel: a.getAttribute('aria-label')?.trim() || null,
      title: a.getAttribute('title')?.trim() || null,
      imageAlts: [...a.querySelectorAll('img')].map((img) => img.getAttribute('alt')?.trim() || ''),
    };
  });

  return {
    base,
    title: root.querySelector('h1') ? textOf(root.querySelector('h1')) : metaTitle.trim(),
    metaTitle: metaTitle.trim(),
    headings,
    text: textOf(root),
    images,
    links,
    jsonLd,
    scope: root.tagName === 'MAIN' ? 'main' : 'whole',
  };
}
