import { listMovieDownloads, movieDownloadFile, OFFLINE_ACCOUNT_KEY } from './download-storage.js';

const status = document.getElementById('offlineStatus');
const player = document.getElementById('offlineVideo');
const list = document.getElementById('offlineTitles');
let objectURL;

async function load() {
  const account = localStorage.getItem(OFFLINE_ACCOUNT_KEY);
  if (!account) {
    status.textContent = 'Open OpenCloud while online and sign in to access downloads on this device.';
    return;
  }
  const items = await listMovieDownloads(account);
  status.textContent = items.length ? 'Available offline on this device.' : 'This account has no downloads on this device.';
  for (const item of items) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = item.title;
    button.onclick = async () => {
      if (localStorage.getItem(OFFLINE_ACCOUNT_KEY) !== account) {
        location.reload();
        return;
      }
      try {
        const { file } = await movieDownloadFile(account, item.id);
        URL.revokeObjectURL(objectURL);
        objectURL = URL.createObjectURL(file);
        player.src = objectURL;
        player.hidden = false;
        player.setAttribute('aria-label', item.title);
        await player.play();
      } catch (error) {
        if (error.name !== 'NotAllowedError') status.textContent = 'This file could not be played on this device.';
      }
    };
    row.append(button);
    list.append(row);
  }
}

window.addEventListener('storage', event => {
  if (event.key === OFFLINE_ACCOUNT_KEY || !event.key) location.reload();
});
window.addEventListener('pagehide', () => {
  if (objectURL) URL.revokeObjectURL(objectURL);
});
player.onerror = () => { status.textContent = 'This device cannot play the format of the selected file.'; };
void load().catch(() => { status.textContent = 'Downloads could not be opened on this device.'; });
