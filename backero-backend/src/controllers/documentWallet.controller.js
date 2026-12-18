const crypto = require('crypto');
const Document = require('../models/Document');
const DocumentTrash = require('../models/DocumentTrash');
const Organization = require('../models/Organization');
const GoogleDriveAuth = require('../models/GoogleDriveAuth');
const { asyncHandler, sendSuccess, sendError, slugify } = require('../utils/helpers');
const drive = require('../services/googleDrive.service');
const localStorage = require('../services/localFileStorage.service');
const { PDFParse } = require('pdf-parse');
const { extractDocumentExpiryDate } = require('../utils/groq');
const logger = require('../utils/logger');

// Conservatively extracts only dates explicitly marked as an expiry/validity
// date. It does not confuse issue dates or arbitrary dates with a renewal date.
function explicitExpiryFromText(value) {
  const text = String(value || '').replace(/[\r\n_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const monthIndex = { jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11 };
  const phrase = '(?:valid(?:ity)?\\s*(?:up\\s*)?(?:to|till|until)|expir(?:y|es|ation)?(?:\\s*date)?|renew(?:al)?\\s*(?:due|by))';
  const numeric = new RegExp(`${phrase}[^0-9]{0,24}(\\d{1,2})[\\/-](\\d{1,2})[\\/-](\\d{2,4})`, 'i').exec(text);
  if (numeric) {
    const day = Number(numeric[1]); const month = Number(numeric[2]) - 1;
    const rawYear = Number(numeric[3]); const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    const date = new Date(Date.UTC(year, month, day));
    if (date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day) return date.toISOString().slice(0, 10);
  }
  const named = new RegExp(`${phrase}[^A-Za-z0-9]{0,24}(?:(\\d{1,2})\\s+)?([A-Za-z]{3,9})\\s*[,:-]?\\s*(20\\d{2})`, 'i').exec(text);
  const yearFirst = new RegExp(`${phrase}[^A-Za-z0-9]{0,24}(20\\d{2})\\s*[,:-]?\\s*([A-Za-z]{3,9})(?:\\s+(\\d{1,2}))?`, 'i').exec(text);
  if (named || yearFirst) {
    const monthName = named ? named[2] : yearFirst[2];
    const dayValue = named ? named[1] : yearFirst[3];
    const year = Number(named ? named[3] : yearFirst[1]);
    const month = monthIndex[monthName.toLowerCase()];
    if (month !== undefined) {
      const day = dayValue ? Number(dayValue) : new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      const date = new Date(Date.UTC(year, month, day));
      if (date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day) return date.toISOString().slice(0, 10);
    }
  }
  return null;
}

// Best-effort: reads a newly-uploaded PDF's embedded text and asks AI for its stated expiry
// date, filling the document's expiryDate only if it isn't already set (never overwrites a
// date the user already entered or a previous auto-detection). Never throws — a failure here
// must not block the upload, which has already succeeded by the time this runs.
async function autoDetectExpiryDate(document, file) {
  if (document.expiryDate) return;
  try {
    const filenameDate = explicitExpiryFromText(file.originalname);
    if (filenameDate) {
      document.expiryDate = new Date(filenameDate);
      logger.info(`[DocumentWallet] Auto-detected expiry ${filenameDate} from filename for "${document.name}"`);
      return;
    }
    if (file.mimetype !== 'application/pdf') return;
    const parser = new PDFParse({ data: file.buffer });
    const { text } = await parser.getText();
    const textDate = explicitExpiryFromText(text);
    if (textDate) {
      document.expiryDate = new Date(textDate);
      logger.info(`[DocumentWallet] Auto-detected expiry ${textDate} from PDF text for "${document.name}"`);
      return;
    }
    if (!process.env.GROQ_API_KEY) return;
    if (!text || text.trim().length < 20) return; // scanned/image-only PDF — no extractable text
    const { expiryDate, reason } = await extractDocumentExpiryDate(text);
    if (expiryDate) {
      document.expiryDate = new Date(expiryDate);
      logger.info(`[DocumentWallet] Auto-detected expiry ${expiryDate} for "${document.name}" (${reason || 'no reason given'})`);
    }
  } catch (err) {
    logger.warn(`[DocumentWallet] Expiry auto-detect failed for "${document.name}": ${err.message}`);
  }
}
const { computeDueDocsForOrg, runDocumentExpiryRemindersForOrg, maybeSeedDocumentWallet, categoryName: resolveCategoryName } = require('../services/documentWallet.service');

// Signed, stateless CSRF state for the Drive OAuth handshake — no server-side
// session needed since Google's redirect back to /drive/callback carries no
// auth header we could otherwise verify against.
function makeOAuthState(purpose = 'drive', organizationId = '') {
  const payload = Buffer.from(JSON.stringify({ purpose, organizationId: String(organizationId || ''), issuedAt: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', process.env.JWT_SECRET).update(payload).digest('hex');
  return `${payload}.${sig}`;
}
function verifyOAuthState(state) {
  const [payload, sig] = String(state || '').split('.');
  if (!payload || !sig) return false;
  const expected = crypto.createHmac('sha256', process.env.JWT_SECRET).update(payload).digest('hex');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Date.now() - Number(decoded.issuedAt) < 10 * 60 * 1000 ? decoded : false; // 10 min
  } catch (_) {
    return false;
  }
}

const toDateOrUndefined = (v) => (v ? new Date(v) : undefined);

// Collect every driveId referenced by a trash entry (doc-level snapshots carry
// a whole document's versions/files; file-level entries carry just one file).
function collectDriveIds(trashItem) {
  const ids = [];
  if (trashItem.type === 'doc' && trashItem.doc) {
    for (const v of trashItem.doc.versions || []) {
      for (const f of v.files || []) {
        if (f.driveId) ids.push(f.driveId);
      }
    }
  } else if (trashItem.type === 'file' && trashItem.file?.driveId) {
    ids.push(trashItem.file.driveId);
  }
  return ids;
}

// ── Documents ────────────────────────────────────────────────────────────

exports.list = asyncHandler(async (req, res) => {
  await maybeSeedDocumentWallet(req.user.organizationId, req.user._id);
  const documents = await Document.find({ organizationId: req.user.organizationId }).sort({ name: 1 }).lean();
  sendSuccess(res, { documents });
});

exports.getOne = asyncHandler(async (req, res) => {
  const document = await Document.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!document) return sendError(res, 'Document not found', 404);
  sendSuccess(res, { document });
});

exports.create = asyncHandler(async (req, res) => {
  const { name, category, docNo, issueDate, expiryDate, issuer, keeper, location, notes, customFields } = req.body;
  if (!name || !category) return sendError(res, 'name and category are required', 400);

  const document = await Document.create({
    organizationId: req.user.organizationId,
    name, category,
    docNo: docNo || '',
    issueDate: toDateOrUndefined(issueDate),
    expiryDate: toDateOrUndefined(expiryDate),
    issuer: issuer || '', keeper: keeper || '', location: location || '', notes: notes || '',
    customFields: Array.isArray(customFields) ? customFields : [],
    createdBy: req.user._id,
    updatedBy: req.user._id,
  });
  sendSuccess(res, { document }, 'Document created', 201);
});

exports.update = asyncHandler(async (req, res) => {
  const { name, category, docNo, issueDate, expiryDate, issuer, keeper, location, notes, customFields } = req.body;
  const $set = { updatedBy: req.user._id };
  if (name !== undefined) $set.name = name;
  if (category !== undefined) $set.category = category;
  if (docNo !== undefined) $set.docNo = docNo;
  if (issueDate !== undefined) $set.issueDate = toDateOrUndefined(issueDate) || null;
  if (expiryDate !== undefined) $set.expiryDate = toDateOrUndefined(expiryDate) || null;
  if (issuer !== undefined) $set.issuer = issuer;
  if (keeper !== undefined) $set.keeper = keeper;
  if (location !== undefined) $set.location = location;
  if (notes !== undefined) $set.notes = notes;
  if (Array.isArray(customFields)) $set.customFields = customFields;

  const document = await Document.findOneAndUpdate(
    { _id: req.params.id, organizationId: req.user.organizationId },
    { $set },
    { new: true, runValidators: true },
  );
  if (!document) return sendError(res, 'Document not found', 404);
  sendSuccess(res, { document });
});

exports.softDelete = asyncHandler(async (req, res) => {
  const document = await Document.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!document) return sendError(res, 'Document not found', 404);

  await DocumentTrash.create({
    organizationId: req.user.organizationId,
    type: 'doc',
    doc: document.toObject(),
    deletedBy: req.user._id,
  });
  await Document.deleteOne({ _id: document._id });
  sendSuccess(res, { deleted: true });
});

// ── Categories ───────────────────────────────────────────────────────────

exports.getCategories = asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.user.organizationId).select('documentCategories').lean();
  sendSuccess(res, { categories: org?.documentCategories || [] });
});

exports.addCategory = asyncHandler(async (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) return sendError(res, 'Category name is required', 400);

  const org = await Organization.findById(req.user.organizationId);
  if (!org) return sendError(res, 'Organization not found', 404);

  const existingIds = new Set((org.documentCategories || []).map((c) => c.id));
  let id = slugify(name);
  let suffix = 2;
  while (existingIds.has(id)) id = `${slugify(name)}-${suffix++}`;

  org.documentCategories = [...(org.documentCategories || []), { id, name: name.trim() }];
  await org.save();
  sendSuccess(res, { categories: org.documentCategories }, 'Category added', 201);
});

exports.deleteCategory = asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.user.organizationId);
  if (!org) return sendError(res, 'Organization not found', 404);
  org.documentCategories = (org.documentCategories || []).filter((c) => c.id !== req.params.catId);
  await org.save();
  sendSuccess(res, { categories: org.documentCategories });
});

// ── Trash / recycle bin ─────────────────────────────────────────────────

exports.listTrash = asyncHandler(async (req, res) => {
  const trash = await DocumentTrash.find({ organizationId: req.user.organizationId }).sort({ deletedAt: -1 }).lean();
  sendSuccess(res, { trash });
});

exports.restoreTrash = asyncHandler(async (req, res) => {
  const item = await DocumentTrash.findOne({ _id: req.params.trashId, organizationId: req.user.organizationId });
  if (!item) return sendError(res, 'Trash item not found', 404);

  if (item.type === 'doc') {
    const { _id, __v, createdAt, updatedAt, ...docData } = item.doc || {};
    const restored = await Document.create({ ...docData, organizationId: req.user.organizationId, updatedBy: req.user._id });
    await DocumentTrash.deleteOne({ _id: item._id });
    return sendSuccess(res, { document: restored }, 'Document restored');
  }

  const document = await Document.findOne({ _id: item.docId, organizationId: req.user.organizationId });
  if (!document) return sendError(res, 'Original document no longer exists', 404);

  let version = item.versionId ? document.versions.id(item.versionId) : null;
  if (!version) {
    document.versions.push({ v: item.versionLabel || 'v1.0', date: '', note: 'Restored from Recycle Bin', files: [] });
    version = document.versions[document.versions.length - 1];
  }
  version.files.push(item.file);
  document.updatedBy = req.user._id;
  await document.save();
  await DocumentTrash.deleteOne({ _id: item._id });
  sendSuccess(res, { document }, 'File restored');
});

async function deleteStoredFile(driveId) {
  if (!driveId) return;
  if (localStorage.exists(driveId)) localStorage.remove(driveId);
  else await drive.deleteFile(driveId);
}

exports.purgeTrash = asyncHandler(async (req, res) => {
  const item = await DocumentTrash.findOne({ _id: req.params.trashId, organizationId: req.user.organizationId });
  if (!item) return sendError(res, 'Trash item not found', 404);

  for (const driveId of collectDriveIds(item)) await deleteStoredFile(driveId);
  await DocumentTrash.deleteOne({ _id: item._id });
  sendSuccess(res, { purged: true });
});

exports.emptyTrash = asyncHandler(async (req, res) => {
  const items = await DocumentTrash.find({ organizationId: req.user.organizationId });
  for (const item of items) {
    for (const driveId of collectDriveIds(item)) await deleteStoredFile(driveId);
  }
  await DocumentTrash.deleteMany({ organizationId: req.user.organizationId });
  sendSuccess(res, { purged: items.length });
});

// ── Files (Google Drive) ────────────────────────────────────────────────

// Looks up the file's own metadata (name/type) scoped to this org, both to
// verify the driveId belongs to the org before any Drive/storage operation,
// and to get the Content-Type/filename for the local-storage serve path
// (Drive carries its own metadata, local files don't).
async function findFileMetaInOrg(driveId, organizationId) {
  const doc = await Document.findOne(
    { organizationId, 'versions.files.driveId': driveId },
    { 'versions.$': 1 },
  ).lean();
  if (doc) {
    const file = (doc.versions[0]?.files || []).find((f) => f.driveId === driveId);
    if (file) return file;
  }
  const trashed = await DocumentTrash.findOne({
    organizationId,
    $or: [{ type: 'file', 'file.driveId': driveId }, { type: 'doc', 'doc.versions.files.driveId': driveId }],
  }).lean();
  if (trashed?.type === 'file' && trashed.file?.driveId === driveId) return trashed.file;
  if (trashed?.type === 'doc') {
    for (const v of trashed.doc?.versions || []) {
      const file = (v.files || []).find((f) => f.driveId === driveId);
      if (file) return file;
    }
  }
  return null;
}

exports.streamFile = asyncHandler(async (req, res) => {
  const { driveId } = req.params;
  const fileMeta = await findFileMetaInOrg(driveId, req.user.organizationId);
  if (!fileMeta) return sendError(res, 'File not found', 404);

  if (localStorage.exists(driveId)) {
    res.setHeader('Content-Type', fileMeta.type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${String(fileMeta.name || driveId).replace(/["\\\\\r\n]/g, '_')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const stream = localStorage.stream(driveId);
    stream.once('error', (err) => {
      logger.warn(`[DocumentWallet] Local file stream failed for ${driveId}: ${err.message}`);
      if (!res.headersSent) sendError(res, 'The stored file is unavailable. Please re-upload the attachment.', 410);
      else res.destroy(err);
    });
    return stream.pipe(res);
  }
  try {
    await drive.streamFile(driveId, res);
  } catch (err) {
    logger.warn(`[DocumentWallet] File stream failed for ${driveId}: ${err.message}`);
    if (res.headersSent) return res.destroy(err);
    sendError(res, 'The stored file is unavailable. Please re-upload the attachment.', err.code === 404 ? 410 : 502);
  }
});

// Uploads a file directly onto an *existing* document, as its first version if
// none exist yet, otherwise appended to the latest version.
exports.uploadFile = asyncHandler(async (req, res) => {
  if (!req.file) return sendError(res, 'No file uploaded', 400);
  const document = await Document.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!document) return sendError(res, 'Document not found', 404);

  const org = await Organization.findById(req.user.organizationId).select('name documentCategories').lean();
  let uploaded;

  // Try Google Drive if credentials exist, otherwise use local storage
  if (await drive.hasWriteCredentials()) {
    try {
      uploaded = await drive.uploadBuffer(req.file.buffer, {
        filename: req.file.originalname,
        mimeType: req.file.mimetype,
        orgFolderName: org?.name,
        categoryName: resolveCategoryName(document.category, org?.documentCategories),
        docName: document.name,
      });
    } catch (err) {
      return sendError(res, `Upload failed: ${err.message}`, 502);
    }
  } else {
    // Fallback to local disk storage when Google Drive is not configured
    const fileId = crypto.randomBytes(12).toString('hex');
    localStorage.save(req.file.buffer, fileId);
    uploaded = {
      driveId: fileId,
      driveLink: `/api/documents/files/${fileId}/content`,
    };
  }

  const fileEntry = {
    name: req.file.originalname,
    size: req.file.size,
    type: req.file.mimetype,
    url: `/api/documents/files/${uploaded.driveId}/content`,
    driveId: uploaded.driveId,
    driveLink: uploaded.driveLink,
  };

  if (!document.versions.length) {
    document.versions.push({ v: 'v1.0', date: new Date().toISOString().slice(0, 10), note: 'Initial upload', files: [fileEntry] });
  } else {
    document.versions[document.versions.length - 1].files.push(fileEntry);
  }
  document.updatedBy = req.user._id;
  await autoDetectExpiryDate(document, req.file);
  await document.save();
  sendSuccess(res, { document, file: fileEntry }, 'File uploaded', 201);
});

exports.addVersion = asyncHandler(async (req, res) => {
  const document = await Document.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!document) return sendError(res, 'Document not found', 404);

  const { v, date, note, expiryDate } = req.body;
  const today = new Date().toISOString().slice(0, 10);
  document.versions.push({ v: v || `v${document.versions.length + 1}.0`, date: date || today, note: note || '', files: [] });
  if (expiryDate !== undefined) document.expiryDate = toDateOrUndefined(expiryDate) || null;
  document.updatedBy = req.user._id;
  await document.save();
  sendSuccess(res, { document }, 'Version added', 201);
});

// Removes an empty version row — only ever used to roll back a version created
// by addVersion when its intended file upload then failed, so a "vX.0, no
// files" ghost entry doesn't linger. Refuses if the version already has files.
exports.deleteVersion = asyncHandler(async (req, res) => {
  const document = await Document.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!document) return sendError(res, 'Document not found', 404);

  const version = document.versions.id(req.params.versionId);
  if (!version) return sendError(res, 'Version not found', 404);
  if (version.files.length) return sendError(res, 'Version has files — remove them individually first', 400);

  document.versions.pull(version._id);
  document.updatedBy = req.user._id;
  await document.save();
  sendSuccess(res, { document }, 'Version removed');
});

// Edits a version's own label/date/note — not its files (those are added/removed via
// upload/deleteVersionFile). Lets a user fix a version that was accidentally created with
// the uploaded file's name as its label instead of a proper "vX.0" (the auto-fill in the
// New Version form falls back to the filename when the label field is left blank).
exports.updateVersion = asyncHandler(async (req, res) => {
  const document = await Document.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!document) return sendError(res, 'Document not found', 404);

  const version = document.versions.id(req.params.versionId);
  if (!version) return sendError(res, 'Version not found', 404);

  const { v, date, note } = req.body;
  if (v !== undefined) version.v = v;
  if (date !== undefined) version.date = date;
  if (note !== undefined) version.note = note;
  document.updatedBy = req.user._id;
  await document.save();
  sendSuccess(res, { document }, 'Version updated');
});

// Edits a file's display name (fileSchema.label) without touching the real uploaded
// filename/storage — so a mis-named upload can be relabeled without re-uploading it.
exports.updateVersionFile = asyncHandler(async (req, res) => {
  const document = await Document.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!document) return sendError(res, 'Document not found', 404);

  const version = document.versions.id(req.params.versionId);
  if (!version) return sendError(res, 'Version not found', 404);
  const file = version.files.id(req.params.fileId);
  if (!file) return sendError(res, 'File not found', 404);

  const { label } = req.body;
  if (label !== undefined) file.label = label;
  document.updatedBy = req.user._id;
  await document.save();
  sendSuccess(res, { document }, 'File updated');
});

// Re-attaches a new file onto an existing file entry — same slot/position and
// same _id, but new bytes/name/size/type. Used to recover entries whose
// original upload never actually persisted (see localFileStorage note above)
// and for ordinary "replace this attachment" edits.
exports.replaceVersionFile = asyncHandler(async (req, res) => {
  if (!req.file) return sendError(res, 'No file uploaded', 400);
  const document = await Document.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!document) return sendError(res, 'Document not found', 404);

  const version = document.versions.id(req.params.versionId);
  if (!version) return sendError(res, 'Version not found', 404);
  const file = version.files.id(req.params.fileId);
  if (!file) return sendError(res, 'File not found', 404);

  const org = await Organization.findById(req.user.organizationId).select('name documentCategories').lean();
  let uploaded;

  if (await drive.hasWriteCredentials()) {
    try {
      uploaded = await drive.uploadBuffer(req.file.buffer, {
        filename: req.file.originalname,
        mimeType: req.file.mimetype,
        orgFolderName: org?.name,
        categoryName: resolveCategoryName(document.category, org?.documentCategories),
        docName: document.name,
      });
    } catch (err) {
      return sendError(res, `Upload failed: ${err.message}`, 502);
    }
  } else {
    const fileId = crypto.randomBytes(12).toString('hex');
    localStorage.save(req.file.buffer, fileId);
    uploaded = { driveId: fileId, driveLink: `/api/documents/files/${fileId}/content` };
  }

  await deleteStoredFile(file.driveId);

  file.name = req.file.originalname;
  file.size = req.file.size;
  file.type = req.file.mimetype;
  file.url = `/api/documents/files/${uploaded.driveId}/content`;
  file.driveId = uploaded.driveId;
  file.driveLink = uploaded.driveLink;

  document.updatedBy = req.user._id;
  await autoDetectExpiryDate(document, req.file);
  await document.save();
  sendSuccess(res, { document }, 'File replaced');
});

exports.deleteVersionFile = asyncHandler(async (req, res) => {
  const document = await Document.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!document) return sendError(res, 'Document not found', 404);

  const version = document.versions.id(req.params.versionId);
  if (!version) return sendError(res, 'Version not found', 404);
  const file = version.files.id(req.params.fileId);
  if (!file) return sendError(res, 'File not found', 404);

  await DocumentTrash.create({
    organizationId: req.user.organizationId,
    type: 'file',
    docId: document._id,
    docName: document.name,
    versionId: version._id,
    versionLabel: version.v,
    file: file.toObject(),
    deletedBy: req.user._id,
  });

  version.files.pull(file._id);
  document.updatedBy = req.user._id;
  await document.save();
  sendSuccess(res, { document }, 'File moved to Recycle Bin');
});

// ── Reminders ────────────────────────────────────────────────────────────

exports.remindersPreview = asyncHandler(async (req, res) => {
  const threshold = parseInt(req.query.days || process.env.DOCUMENT_REMINDER_DAYS || '30', 10);
  const due = await computeDueDocsForOrg(req.user.organizationId, threshold);
  sendSuccess(res, due);
});

exports.remindersSendNow = asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.user.organizationId);
  if (!org) return sendError(res, 'Organization not found', 404);
  const io = req.app.get('io');
  const result = await runDocumentExpiryRemindersForOrg(org, { force: true, io });
  sendSuccess(res, result, 'Reminder digest sent');
});

// ── Google Drive connection (OAuth, run as a real account) ────────────────

exports.driveStatus = asyncHandler(async (req, res) => {
  const status = await drive.getConnectionStatus();
  sendSuccess(res, status);
});

exports.driveConnectUrl = asyncHandler(async (req, res) => {
  const url = drive.getConnectUrl(makeOAuthState());
  sendSuccess(res, { url });
});

exports.driveCallback = asyncHandler(async (req, res) => {
  const frontendUrl = process.env.FRONTEND_URL || 'https://workflow.backero.in';
  const { code, state } = req.query;
  const stateData = verifyOAuthState(state);
  if (!code || !stateData) {
    return res.redirect(`${frontendUrl}/documents?driveError=${encodeURIComponent('Invalid or expired connect link — try again')}`);
  }
  try {
    const { refreshToken, email } = await drive.completeConnect(code);
    await GoogleDriveAuth.findOneAndUpdate(
      {},
      { $set: { refreshToken, connectedEmail: email } },
      { upsert: true, setDefaultsOnInsert: true },
    );
    drive.invalidateCache();
    if (stateData.purpose === 'email-leads' && stateData.organizationId) {
      await Organization.findByIdAndUpdate(stateData.organizationId, {
        $set: {
          'emailLeadSync.enabled': true,
          'emailLeadSync.inbox': email,
          'emailLeadSync.lastError': null,
        },
      });
      return res.redirect(`${frontendUrl}/crm/call-intelligence?emailLeadsConnected=${encodeURIComponent(email)}`);
    }
    res.redirect(`${frontendUrl}/documents?driveConnected=${encodeURIComponent(email)}`);
  } catch (err) {
    res.redirect(`${frontendUrl}/documents?driveError=${encodeURIComponent(err.message)}`);
  }
});
