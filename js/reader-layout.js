export function swipeDirection(dx, dy, width, elapsed) {
  if (elapsed > 800 || Math.abs(dx) < Math.min(72, Math.max(36, width * .1)) ||
      Math.abs(dx) < 1.6 * Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

export function pageMetrics(width, scrollWidth, gap) {
  const stride = width + gap;
  return { stride, pages: Math.max(1, Math.ceil((scrollWidth + gap - 1) / stride)) };
}

export function pdfPageWidth(width, height, aspect, layout, zoom) {
  const fit = Math.min(width, height * aspect);
  const base = layout === 'book' ? Math.min(840, fit) : layout === 'fit' ? fit : width;
  return Math.max(1, base * zoom);
}

// Keep the cover alone and pair even-numbered left pages with their facing pages.
export function pdfSpread(page, count, facing) {
  const start = facing && page > 1 ? page - page % 2 : page;
  const end = facing && start > 1 ? Math.min(count, start + 1) : start;
  return { start, end, previous: facing && start > 1 ? Math.max(1, start - 2) : start - 1, next: end + 1 };
}

export function recordPages(previous, positions) {
  const seen = new Set(Array.isArray(previous) ? previous.slice(0, 10) : []);
  for (const position of positions) {
    if (seen.size >= 10) break;
    seen.add(position);
  }
  return [...seen];
}
