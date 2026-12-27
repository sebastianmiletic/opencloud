import { getCurrentAuthUser, getSupabaseClient } from './auth.js';
import { openExternal } from './desktop.js';

export function readFolder(xml, directory) {
  if (/<!DOCTYPE/i.test(xml)) throw new Error();
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.documentElement.localName !== 'multistatus') throw new Error();
  const items = [];
  for (const node of doc.getElementsByTagNameNS('*', 'response')) {
    const href = node.getElementsByTagNameNS('*', 'href')[0]?.textContent;
    if (!href) continue;
    let path;
    try { path = decodeURIComponent(new URL(href, 'https://webdav.febbox.com').pathname); }
    catch { continue; }
    const folder = Boolean(node.getElementsByTagNameNS('*', 'collection').length);
    if (folder && !path.endsWith('/')) path += '/';
    if (!path.startsWith(directory)) continue;
    const name = path.slice(directory.length).replace(/\/$/, '');
    if (!name || name.includes('/') || name.startsWith('.')) continue;
    if (folder || /\.(mp4|m4v|mov|webm|mkv)$/i.test(name)) items.push({ path, name, folder });
  }
  return items.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, 'en', { numeric: true }));
}

export function episodeNumber(name) {
  const match = /(?:^|[^a-z0-9])s(\d{1,3})[ ._-]*e(\d{1,4})(?!\d)/i.exec(name);
  return match && [Number(match[1]), Number(match[2])];
}

async function enableVideoRequests() {
  const worker = navigator.serviceWorker;
  if (!worker) throw new Error();
  const registration = await worker.register('/offline-worker.js');
  if (worker.controller && !registration.installing && !registration.waiting) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { worker.removeEventListener('controllerchange', ready); reject(new Error()); }, 15000);
    function ready() { clearTimeout(timer); resolve(); }
    worker.addEventListener('controllerchange', ready, { once: true });
    if (worker.controller && !registration.installing && !registration.waiting) ready();
  });
}

export function createFebBox({ observe, progress, status, chooseProvider }) {
  const el = id => document.getElementById('feb' + id);
  const panel = el('Panel'), video = el('Video'), files = el('Files');
  const web = window.ENV?.TMDB_API_BASE === '/api/tmdb' && Boolean(navigator.serviceWorker);
  let connection, current, media, pending, lastChoice;
  let directory = '/', entries = [];
  const message = text => { el('Message').textContent = text; };
  const connected = () => connection && connection.user === getCurrentAuthUser()?.id;

  async function headers(path) {
    const saved = connection;
    const session = (await getSupabaseClient()?.auth.getSession())?.data?.session;
    if (!session?.access_token || saved !== connection || !connected() || session.user.id !== saved.user) throw new Error();
    return { Authorization: 'Bearer ' + session.access_token, 'X-FebBox-Dav': saved.dav,
      'X-FebBox-Path': encodeURIComponent(path) };
  }

  navigator.serviceWorker?.addEventListener('message', async event => {
    if (event.source !== navigator.serviceWorker.controller || event.data?.type !== 'febbox-range' ||
        !media?.url || event.data.path !== media.url || !event.ports[0]) return;
    const selected = media;
    let result;
    try { result = await headers(selected.path); } catch { /* expired account */ }
    event.ports[0].postMessage(selected === media ? result : null);
  });

  function clearMedia() {
    const old = media;
    media = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.hidden = true;
    if (old?.url.startsWith('blob:')) URL.revokeObjectURL(old.url);
    el('Audio').replaceChildren();
    el('Audio').hidden = true;
  }

  function stop() {
    pending?.abort();
    if (el('Connect').disabled && !el('Setup').hidden) connection = null;
    current = null;
    panel.hidden = true;
    el('Browse').hidden = true;
    el('Password').value = el('Username').value = el('Local').value = '';
    files.replaceChildren();
    clearMedia();
  }

  function forget() {
    connection = lastChoice = null;
    directory = '/';
    entries = [];
    el('Folder').textContent = '';
    el('Username').value = el('Password').value = el('Search').value = '';
    pending?.abort();
    files.replaceChildren();
    clearMedia();
  }

  function setup(note = '') {
    panel.hidden = false;
    el('Setup').hidden = false;
    el('Account').hidden = !web;
    el('Mount').hidden = web;
    el('Library').hidden = true;
    el('Resume').hidden = !media;
    el('Title').textContent = 'Connect FebBox';
    message(note);
    status('Setup');
  }

  function draw() {
    if (!current) return;
    panel.hidden = false;
    el('Setup').hidden = true;
    el('Library').hidden = false;
    el('Resume').hidden = !media;
    el('Title').textContent = 'Choose a video';
    el('Folder').textContent = directory === '/' ? 'Your FebBox' : directory;
    el('Up').disabled = directory === '/';
    const query = el('Search').value.toLowerCase();
    const visible = entries.filter(item => item.name.toLowerCase().includes(query));
    files.replaceChildren(...visible.slice(0, 250).map(item => {
      const button = document.createElement('button');
      button.type = 'button';
      const icon = document.createElement('i');
      icon.className = item.folder ? 'fas fa-folder' : 'fas fa-play';
      button.append(icon, item.name);
      button.onclick = () => item.folder ? list(item.path) : play(item);
      return button;
    }));
    message(visible.length > 250 ? 'Showing 250 results. Search to narrow the list.' :
      visible.length ? '' : 'No videos found. Try another folder or search.');
  }

  async function list(path) {
    pending?.abort();
    const request = pending = new AbortController();
    el('Connect').disabled = true;
    message('Opening folder…');
    try {
      const response = await fetch('/api/febbox/list', { method: 'POST', headers: await headers(path),
        signal: request.signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
      if (request.signal.aborted) return;
      if ([401,403].includes(response.status)) {
        forget();
        setup('Check your WebDAV username, password and folder permissions, then try again.');
        return;
      }
      if (!response.ok) throw new Error();
      const xml = await response.text();
      if (request.signal.aborted) return;
      entries = readFolder(xml, path);
      directory = path;
      el('Search').value = '';
      draw();
      status('Connected');
    } catch {
      if (!request.signal.aborted) {
        if (!el('Setup').hidden) connection = null;
        message('Could not open this folder. Check your connection or use a smaller shared folder.');
      }
    } finally { if (pending === request) el('Connect').disabled = false; }
  }

  function update() {
    if (!media || !Number.isFinite(video.duration)) return;
    observe({ paused: video.paused, position: video.currentTime, duration: video.duration,
      volume: video.volume, muted: video.muted });
  }

  function command(name, [value] = []) {
    if (!media) return;
    if (name === 'play') video.play().catch(() => {});
    if (name === 'pause') video.pause();
    if (name === 'seek' && Number.isFinite(value) && Number.isFinite(video.duration))
      video.currentTime = Math.max(0, Math.min(value, video.duration));
    if (name === 'setMuted') video.muted = Boolean(value);
    if (name === 'setVolume') video.volume = Math.min(1, Math.max(0, value));
    update();
  }

  function play(item) {
    if (!current) return;
    const episode = episodeNumber(item.name);
    if (current.type === 'tv' && episode && (episode[0] !== +current.season || episode[1] !== +current.episode)) {
      message('This filename points to another episode. Choose the matching episode in OpenCloud first.');
      return;
    }
    pending?.abort();
    clearMedia();
    lastChoice = item.file ? null : { ...current, directory, name: item.name };
    media = { path: item.path, url: item.file ? URL.createObjectURL(item.file) : '/api/febbox/media/' + crypto.randomUUID() };
    panel.hidden = true;
    el('Browse').hidden = false;
    video.hidden = false;
    status('Loading');
    video.src = media.url;
    video.play().catch(() => {});
  }

  function tracks(preferEnglish = false) {
    const audio = Array.from(video.audioTracks || []);
    const english = audio.findIndex(track => /^(en|eng)(-|$)/i.test(track.language) || /english/i.test(track.label));
    if (preferEnglish && english >= 0) audio[english].enabled = true;
    el('Audio').replaceChildren(...audio.map((track, i) =>
      new Option(track.label || track.language || 'Audio ' + (i + 1), i, false, track.enabled)));
    el('Audio').hidden = audio.length < 2;
  }
  el('Audio').onchange = event => { video.audioTracks[+event.target.value].enabled = true; };
  video.audioTracks?.addEventListener('addtrack', () => tracks(true));
  video.onloadedmetadata = () => {
    if (!media || !current) return;
    if (current.seconds > 0 && current.seconds < video.duration) video.currentTime = current.seconds;
    tracks(true);
    update();
    status('Ready');
  };
  video.onerror = () => {
    if (!media) return;
    clearMedia();
    if (connected()) draw(); else setup();
    message('Playback failed. Check your connection or try a browser-compatible MP4 or WebM file.');
    status('Unavailable');
  };
  video.onclick = () => command(video.paused ? 'play' : 'pause');
  video.onvolumechange = update;
  for (const name of ['playing','pause','timeupdate','seeking','seeked','ended','waiting']) {
    video.addEventListener(name, () => {
      if (!media || !Number.isFinite(video.duration)) return;
      update();
      progress(name, { seconds: video.currentTime, durationSeconds: video.duration,
        paused: video.paused, mediaId: 'febbox', rate: video.playbackRate, seeking: video.seeking });
    });
  }

  el('Console').onclick = () => openExternal('https://www.febbox.com/console')
    .catch(() => message('Open www.febbox.com/console in your browser.'));
  el('Connect').onclick = async () => {
    const user = getCurrentAuthUser()?.id;
    const name = el('Username').value.trim(), password = el('Password').value;
    if (!name || name.includes(':') || !password || !user) return message('Enter both WebDAV fields while signed in to OpenCloud.');
    el('Password').value = '';
    const dav = 'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(name + ':' + password)));
    const attempt = { user, dav };
    connection = attempt;
    message('Preparing playback…');
    el('Connect').disabled = true;
    try { await enableVideoRequests(); }
    catch {
      if (connection === attempt) {
        connection = null;
        message('This browser could not start streaming. Use a mounted FebBox file instead.');
        el('Connect').disabled = false;
      }
      return;
    }
    if (connection === attempt && current) await list('/');
  };
  el('Account').onkeydown = e => { if (e.key === 'Enter') el('Connect').click(); };
  el('Up').onclick = () => list(directory.replace(/[^/]+\/$/, ''));
  el('Search').oninput = draw;
  el('Disconnect').onclick = () => { forget(); setup('Disconnected from FebBox.'); };
  el('Other').onclick = event => { event.stopPropagation(); chooseProvider(); };
  el('Pick').onclick = () => el('Local').click();
  el('Local').onchange = e => {
    const file = e.target.files[0];
    if (file) play({ name: file.name, file });
    e.target.value = '';
  };
  el('Resume').onclick = () => { panel.hidden = true; command('play'); };
  function browse() {
    video.pause();
    if (connected()) draw(); else setup();
  }
  el('Browse').onclick = browse;
  function start(context) {
    if (!connected()) forget();
    current = context;
    el('Context').textContent = current.type === 'tv'
      ? 'Select your file for season ' + current.season + ', episode ' + current.episode + '.'
      : 'Select your file for the current movie.';
    el('Connect').disabled = false;
    el('Search').value = '';
    if (!connection) return setup();
    const previous = lastChoice;
    if (context.type === 'tv' && previous?.type === 'tv' && previous.id === context.id &&
        previous.directory === directory && episodeNumber(previous.name) && +context.season === +previous.season) {
      const key = name => name.replace(/s\d+[ ._-]*e\d+/i, '').toLowerCase();
      const matches = entries.filter(item => {
        const episode = episodeNumber(item.name);
        return !item.folder && episode && episode[0] === +context.season && episode[1] === +context.episode &&
          key(item.name) === key(previous.name);
      });
      if (matches.length === 1) return play(matches[0]);
    }
    draw();
    void list(directory);
  }
  function logout() { stop(); forget(); }
  window.addEventListener('opencloud:clear-febbox', logout);
  window.addEventListener('pagehide', logout);
  window.addEventListener('pageshow', event => {
    if (event.persisted && !document.querySelector('#playerOverlay.hidden') &&
        document.getElementById('playerOverlay').dataset.activeProvider === 'febbox') chooseProvider();
  });
  return { start, stop, command, browse, connected };
}
