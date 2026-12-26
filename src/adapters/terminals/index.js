/**
 * Terminal adapter registry.
 * ZKTeco, eSSL, and Realtime adapters will be plugged in here later.
 * Until then, punches can enter through the punches module as MANUAL or SIMULATOR events.
 */
const adapters = {
  zkteco: null,
  essl: null,
  realtime: null,
};

function getAdapter(vendor) {
  return adapters[vendor] || null;
}

module.exports = {
  adapters,
  getAdapter,
};
