const { Readable } = require('stream');
const { google } = require('googleapis');
const logger = require('../utils/logger');
const GoogleDriveAuth = require('../models/GoogleDriveAuth');

// Document Wallet storage: OAuth as a real Google account, not a service
// account. Google blocks service accounts from owning files in a personal
// "My Drive" (they have no storage quota of their own) unless the target is
// a Shared Drive or Workspace domain-wide delegation is used — neither of
// which personal @gmail.com accounts support. So an admin connects their own
// Google account once (see driveConnectUrl/driveCallback in the controller);
// uploads then run as that person, using their own Drive quota.

const REDIRECT_PATH = '/api/documents/drive/callback';

function getRedirectUri() {
  // BACKEND_URL is the portable name (set explicitly on non-Render hosts);
  // RENDER_EXTERNAL_URL is auto-injected by Render for every web service and
  // is what currently makes this work there without any manual config.
  // The production VPS serves the API through the public frontend origin.
  // Falling back to localhost produces an OAuth URL that Google correctly
  // rejects outside a developer machine.
  const base = process.env.BACKEND_URL || process.env.RENDER_EXTERNAL_URL || process.env.FRONTEND_URL || 'http://localhost:5000';
  return `${base}${REDIRECT_PATH}`;
}

function getOAuthClient() {
  return new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, getRedirectUri());
}

const hasClientCredentials = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

let cachedClient = null;

async function getAuthorizedClient() {
  if (cachedClient) return cachedClient;
  if (!hasClientCredentials()) return null;
  const doc = await GoogleDriveAuth.findOne({}).select('+refreshToken');
  if (!doc) return null;
  const client = getOAuthClient();
  client.setCredentials({ refresh_token: doc.refreshToken });
  cachedClient = client;
  return client;
}

function invalidateCache() {
  cachedClient = null;
}

async function hasWriteCredentials() {
  if (!hasClientCredentials() || !process.env.GOOGLE_DRIVE_FOLDER_ID) return false;
  return !!(await getAuthorizedClient());
}

async function getDriveClient() {
  const auth = await getAuthorizedClient();
  if (!auth) throw new Error('Document storage is not configured yet.');
  return google.drive({ version: 'v3', auth });
}

const folderCache = new Map();

async function findOrCreateFolder(drive, name, parentId) {
  const key = `${parentId}/${name}`;
  if (folderCache.has(key)) return folderCache.get(key);

  const safeName = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = `mimeType='application/vnd.google-apps.folder' and name='${safeName}' and '${parentId}' in parents and trashed=false`;
  const list = await drive.files.list({ q, fields: 'files(id,name)' });

  let id;
  if (list.data.files && list.data.files.length) {
    id = list.data.files[0].id;
  } else {
    const created = await drive.files.create({
      requestBody: { name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] },
      fields: 'id',
    });
    id = created.data.id;
  }
  folderCache.set(key, id);
  return id;
}

// root (GOOGLE_DRIVE_FOLDER_ID) / {orgFolderName} / {categoryName} / {docName}
async function ensureDocFolder(drive, orgFolderName, categoryName, docName) {
  const rootId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  const orgId = await findOrCreateFolder(drive, orgFolderName || 'Organization', rootId);
  const catId = await findOrCreateFolder(drive, categoryName || 'Uncategorized', orgId);
  return findOrCreateFolder(drive, (docName || 'Untitled document').slice(0, 120), catId);
}

async function uploadBuffer(buffer, { filename, mimeType, orgFolderName, categoryName, docName }) {
  const drive = await getDriveClient();
  const folderId = await ensureDocFolder(drive, orgFolderName, categoryName, docName);
  const res = await drive.files.create({
    requestBody: { name: filename, parents: [folderId] },
    media: { mimeType: mimeType || 'application/octet-stream', body: Readable.from(buffer) },
    fields: 'id, webViewLink, size',
  });
  return { driveId: res.data.id, driveLink: res.data.webViewLink };
}

async function streamFile(fileId, res) {
  const drive = await getDriveClient();
  const meta = await drive.files.get({ fileId, fields: 'name, mimeType' });
  res.setHeader('Content-Type', meta.data.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${String(meta.data.name || fileId).replace(/["\\\\\r\n]/g, '_')}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const dl = await drive.files.get({ fileId, alt: 'media' }, { responseType: 'stream' });
  await new Promise((resolve, reject) => {
    dl.data.once('error', reject);
    res.once('error', reject);
    dl.data.once('end', resolve);
    dl.data.pipe(res);
  });
}

// Non-streaming counterpart to streamFile — pulls the whole file into memory.
// Used by callers that need to hand the bytes to a third party (e.g. uploading
// to Meta's WhatsApp Cloud API) rather than piping directly to an HTTP response.
async function getFileBuffer(fileId) {
  const drive = await getDriveClient();
  const meta = await drive.files.get({ fileId, fields: 'name, mimeType' });
  const dl = await drive.files.get({ fileId, alt: 'media' }, { responseType: 'arraybuffer' });
  return { buffer: Buffer.from(dl.data), mimeType: meta.data.mimeType, name: meta.data.name };
}

async function deleteFile(fileId) {
  if (!fileId) return;
  try {
    const drive = await getDriveClient();
    await drive.files.delete({ fileId });
  } catch (err) {
    // already gone / not accessible — Mongo is the source of truth for what "exists"
    logger.warn(`[GoogleDrive] deleteFile(${fileId}) failed: ${err.message}`);
  }
}

function getConnectUrl(state, { includeGmail = false } = {}) {
  const client = getOAuthClient();
  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [
      'https://www.googleapis.com/auth/drive',
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/userinfo.email',
      ...(includeGmail ? ['https://www.googleapis.com/auth/gmail.readonly'] : []),
    ],
    state,
  });
}

// A stored refresh token can be revoked outside Backero. Verify it before the
// UI calls a connection healthy, rather than showing a misleading green badge.
async function getConnectionStatus() {
  const doc = await GoogleDriveAuth.findOne({}).select('connectedEmail');
  if (!doc || !hasClientCredentials()) return { connected: Boolean(doc), healthy: false, connectedEmail: doc?.connectedEmail || null };
  try {
    const client = await getAuthorizedClient();
    if (!client) return { connected: true, healthy: false, connectedEmail: doc.connectedEmail || null };
    const token = await client.getAccessToken();
    // A refresh token can remain valid while being limited to email-only
    // access (for example, after the OAuth consent configuration changed).
    // Treat that state as unhealthy so Document Wallet exposes Reconnect
    // instead of misleading the admin with a green Drive badge.
    const tokenInfo = await google.oauth2({ version: 'v2', auth: client }).tokeninfo({
      access_token: token.token,
    });
    const grantedScopes = new Set(String(tokenInfo.data.scope || '').split(/\s+/));
    const requiredScopes = [
      'https://www.googleapis.com/auth/drive',
      'https://www.googleapis.com/auth/spreadsheets',
    ];
    const healthy = requiredScopes.every((scope) => grantedScopes.has(scope));
    return {
      connected: true,
      healthy,
      connectedEmail: doc.connectedEmail || null,
      missingScopes: healthy ? [] : requiredScopes.filter((scope) => !grantedScopes.has(scope)),
    };
  } catch (error) {
    invalidateCache();
    logger.warn(`[GoogleDrive] Connected account needs reauthorization: ${error.code || error.name}`);
    return { connected: true, healthy: false, connectedEmail: doc.connectedEmail || null };
  }
}

async function completeConnect(code) {
  const client = getOAuthClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) {
    throw new Error('Google did not return a refresh token. Revoke prior access at https://myaccount.google.com/permissions and try connecting again.');
  }
  client.setCredentials(tokens);
  const oauth2 = google.oauth2({ version: 'v2', auth: client });
  const { data } = await oauth2.userinfo.get();
  return { refreshToken: tokens.refresh_token, email: data.email };
}

module.exports = {
  hasWriteCredentials, uploadBuffer, streamFile, getFileBuffer, deleteFile,
  getConnectUrl, completeConnect, invalidateCache, getConnectionStatus, getAuthorizedClient,
};
