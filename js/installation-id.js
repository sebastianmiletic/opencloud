const INSTALLATION_KEY = 'oc_installation_id';

function validInstallationId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value || '');
}

export function getOrCreateInstallationId() {
  let installId = localStorage.getItem(INSTALLATION_KEY) || '';
  if (!validInstallationId(installId)) {
    installId = crypto.randomUUID();
    localStorage.setItem(INSTALLATION_KEY, installId);
  }
  return installId;
}
