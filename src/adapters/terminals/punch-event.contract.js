/**
 * Common punch contract used by every terminal adapter.
 * Vendor-specific payloads must be mapped into this shape before they enter the punches module.
 *
 * Biometric templates stay on the office machine. This contract carries only punch evidence.
 */
const PUNCH_SOURCES = {
  TERMINAL: 'TERMINAL',
  MANUAL: 'MANUAL',
  SIMULATOR: 'SIMULATOR',
};

const PUNCH_METHODS = {
  FINGERPRINT: 'FINGERPRINT',
  FACE: 'FACE',
  MANUAL: 'MANUAL',
};

function createPunchEvent(input) {
  return {
    employeeCode: input.employeeCode,
    punchedAt: input.punchedAt,
    method: input.method,
    source: input.source,
    deviceId: input.deviceId || null,
    siteId: input.siteId || null,
    vendor: input.vendor || null,
    rawEventId: input.rawEventId || null,
  };
}

module.exports = {
  PUNCH_SOURCES,
  PUNCH_METHODS,
  createPunchEvent,
};
