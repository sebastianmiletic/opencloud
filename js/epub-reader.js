import { unzipSync, strFromU8 } from 'fflate';

const allowed = new Set('p h1 h2 h3 h4 h5 h6 b strong i em u s small sub sup blockquote pre code hr br ul ol li dl dt dd div span section aside figure figcaption table thead tbody tr td th'.split(' '));
const skip = new Set('script style link meta object iframe embed form audio video noscript'.split(' '));
const imageTypes = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

function resolve(base, href) {
  const url = new URL(href, 'https://book.invalid/' + base);
  if (url.origin !== 'https://book.invalid') return '';
  return decodeURIComponent(url.pathname.slice(1));
}

function xml(bytes) {
  if (!bytes) throw new Error('Missing book resource');
  const text = strFromU8(bytes).replaceAll('&nbsp;', '&#160;');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Invalid book document');
  return doc;
}

export function parseEpub(bytes) {
  let size = 0;
  const files = unzipSync(bytes, { filter(entry) {
    if (!/\.(xml|opf|x?html?|jpe?g|webp|png|gif|svg)$/i.test(entry.name)) return false;
    size += entry.originalSize;
    if (size > 128 * 1024 * 1024) throw new Error('Book is too large');
    return true;
  } });
  const path = xml(files['META-INF/container.xml']).querySelector('rootfile')?.getAttribute('full-path');
  const pkg = xml(files[path]);
  const manifest = new Map([...pkg.querySelectorAll('manifest item')].map(item =>
    [item.id, resolve(path, item.getAttribute('href'))]));
  const sections = [...pkg.querySelectorAll('spine itemref')].map(ref => manifest.get(ref.getAttribute('idref')))
    .filter(file => file && files[file]);
  if (!sections.length) throw new Error('Empty book');
  // Archive's generated EPUBs contain a page image and a second OCR layer.
  // Require the generator's page and asset pattern before hiding any text.
  const scan = sections.some(name => /(?:^|\/)page_\d+\.x?html$/i.test(name)) &&
    Object.keys(files).some(name => /(?:^|\/)image_\d+_\d+\.(?:jpe?g|png)$/i.test(name));
  const urls = new Set();
  function release() {
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  }
  function section(index, navigate) {
    release();
    const file = sections[index];
    const doc = xml(files[file]);
    const article = document.createElement('article');
    const anchors = new Map();
    // Rebuild only reading content. No publisher markup, scripts, styles or remote resources enter the app.
    function append(parent, node) {
      if (node.nodeType === Node.TEXT_NODE) { parent.append(node.nodeValue); return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.localName.toLowerCase();
      if (skip.has(tag) || node.hasAttribute('hidden') ||
          /(?:^|;)\s*display\s*:\s*none\b/i.test(node.getAttribute('style') || '')) return;
      if (tag === 'img' || tag === 'image') {
        const src = node.getAttribute('src') || node.getAttribute('href') || node.getAttribute('xlink:href');
        if (!src) return;
        const name = resolve(file, src);
        const type = imageTypes[name.split('.').pop().toLowerCase()];
        if (!type || !files[name]) return;
        const img = new Image();
        img.src = URL.createObjectURL(new Blob([files[name]], { type }));
        urls.add(img.src);
        img.alt = node.getAttribute('alt') || '';
        parent.append(img);
        return;
      }
      let el = parent;
      if (allowed.has(tag)) {
        el = document.createElement(tag);
        parent.append(el);
      } else if (tag === 'a') {
        const href = node.getAttribute('href');
        const destination = href ? sections.indexOf(resolve(file, href)) : -1;
        if (destination >= 0) {
          el = document.createElement('a');
          el.href = '#';
          el.onclick = event => {
            event.preventDefault();
            navigate(destination + 1, decodeURIComponent(href.split('#')[1] || ''));
          };
          parent.append(el);
        }
      }
      if (node.id) anchors.set(node.id, el);
      for (const child of node.childNodes) append(el, child);
    }
    for (const node of (doc.querySelector('body') || doc.documentElement).childNodes) append(article, node);
    const scanPage = scan && /(?:^|\/)page_\d+\.x?html$/i.test(file);
    return { article, anchors, scanPage };
  }
  return { count: sections.length, section, release, scan };
}
