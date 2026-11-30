// BiometricDevice registry — ported from the Attendance Tracker's
// BiometricDevice model. `connectionSecretRef` is a reference into a
// secrets manager, never a plaintext credential — resolved to an actual
// secret only at connect-time by a real vendor adapter (not built yet, see
// services/biometricAdapters.service.js). `importConfig` is only used for
// vendor='CSV_IMPORT' devices (no live push/pull protocol — attendance
// arrives as a periodic file export instead).
const mongoose = require('mongoose');

const biometricDeviceSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  name: { type: String, required: true, trim: true },
  vendor: { type: String, required: true, default: 'MOCK' },
  locationLabel: { type: String, default: null },
  connectionSecretRef: { type: String, default: null },
  // The device's own serial number, as shown on its menu (Comm -> Ethernet/
  // Cloud Server Setting screen). ADMS_PUSH devices announce only their SN
  // (no org/auth context) when they push — this is the one field we can use
  // to look the device up, unscoped by organizationId, before we even know
  // which org it belongs to. Globally unique (a serial number only ever
  // belongs to one physical device), sparse since every other vendor leaves
  // it null.
  serialNumber: { type: String, default: null, unique: true, sparse: true, trim: true },
  lastSeenAt: { type: Date, default: null },
  status: { type: String, enum: ['ONLINE', 'OFFLINE', 'UNKNOWN'], default: 'UNKNOWN' },
  // Device clock minus server clock, from a future adapter's
  // getClockDrift(). Null until the first scheduled health check runs.
  clockDriftSeconds: { type: Number, default: null },
  lastHealthCheckAt: { type: Date, default: null },
  // Shape: {employeeRefColumn, dateColumn, checkInColumn, checkOutColumn,
  // dateFormat, timeFormat, utcOffsetMinutes}. Null for every other vendor.
  importConfig: { type: mongoose.Schema.Types.Mixed, default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

module.exports = mongoose.model('BiometricDevice', biometricDeviceSchema);
