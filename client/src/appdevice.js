// The desktop and Android apps can read an id from the device (already hashed). Sign-up sends it so the server can refuse a second account
// from the same device. The website has none, and an older app build does not offer it: both return ''.
export async function appDeviceId() {
  try {
    const desktop = window.adunaDesktop;
    if (desktop && typeof desktop.deviceId === 'function') return String((await desktop.deviceId()) || '');
    const updater = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AdunaUpdater;
    if (updater && typeof updater.getDeviceId === 'function') return String(((await updater.getDeviceId()) || {}).id || '');
  } catch { /* no id: the cookie limit still applies */ }
  return '';
}
