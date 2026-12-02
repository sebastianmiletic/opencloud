const shapes = {
  soccer: 'M12 8.2 15.6 11l-1.4 4.2H9.8L8.4 11 12 8.2Z M12 8V3m3.6 8 4.9-1.7m-6.3 5.9 3 4.1m-7.4-4.1-3 4.1M8.4 11 3.5 9.3 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  basketball: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM5.8 5.8l12.4 12.4M5.8 18.2 18.2 5.8M3.1 11A8 8 0 0 0 11 3.1M13 20.9a8 8 0 0 1 7.9-7.9',
  football: 'M20.8 3.2c1.2 4.8-.3 9.3-3.4 12.4S9.8 20.2 5 19c-1.2-4.8.3-9.3 3.4-12.4s7.6-4.6 12.4-3.4ZM9.6 14.4l5.8-5.8m-4.5 2 2.5 2.5m-.6-4.4 2.5 2.5M5.3 14.7l4 4m5.9-15.4 4 4',
  hockey: 'M4 15v3c0 1.7 3.6 3 8 3s8-1.3 8-3v-3M20 15c0 1.7-3.6 3-8 3s-8-1.3-8-3 3.6-3 8-3 8 1.3 8 3ZM11.5 12l5.7-9',
  baseball: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM5.6 5.6c4.2 1.9 5.5 4.6 5 8.3m2.8-3.8c-.5 3.7.8 6.4 5 8.3M7.3 8l1.8-.8M9 11l1.9-.3m3.8 2.4-1.8.5m3.1 2.5-1.6 1.1',
  play: 'm9 5 11 7-11 7V5Z',
  standings: 'M4 6h16M4 12h16M4 18h16M9 6v12M15 6v12',
  calendar: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3-2v4m8-4v4M4 10h16m-12 4h1m4 0h1',
  details: 'M12 11v5m0-8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  refresh: 'M20 10a8 8 0 0 0-13.7-3.6L3 9m0-5v5h5m-4 5a8 8 0 0 0 13.7 3.6L21 15m0 5v-5h-5',
  fullscreen: 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4',
  minimize: 'M4 18h16',
  sound: 'M3 9v6h4l4 4V5L7 9H3Zm12 0a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10',
  muted: 'M3 9v6h4l4 4V5L7 9H3Zm12 1 5 5m0-5-5 5',
  close: 'm6 6 12 12M18 6 6 18'
};

export function sportsIcon(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('class', 'sports-icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', shapes[name] || shapes.details);
  svg.append(path);
  return svg;
}
