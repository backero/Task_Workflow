/*
 * One-time, safe migration for Document Wallet attachments that were saved to
 * the server disk before Google Drive was connected. It uploads only files
 * that are physically present, saves the new Drive id first, then removes the
 * old local copy. Missing originals are reported and never altered.
 *
 * Usage: node scripts/migrate-document-wallet-files-to-drive.js [--dry-run]
 */
require('dotenv').config();

const mongoose = require('mongoose');
const Document = require('../src/models/Document');
const Organization = require('../src/models/Organization');
const drive = require('../src/services/googleDrive.service');
const localStorage = require('../src/services/localFileStorage.service');
const { categoryName } = require('../src/services/documentWallet.service');

const dryRun = process.argv.includes('--dry-run');

async function run() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (!(await drive.hasWriteCredentials())) throw new Error('Google Drive is not connected/configured for uploads');

  await mongoose.connect(process.env.MONGODB_URI);
  const docs = await Document.find({ 'versions.files.driveId': { $ne: '' } });
  const orgs = new Map();
  const result = { migrated: 0, alreadyOnDrive: 0, missingLocalFile: [], failed: [] };

  for (const doc of docs) {
    let changed = false;
    const oldLocalIds = [];
    let org = orgs.get(String(doc.organizationId));
    if (!org) {
      org = await Organization.findById(doc.organizationId).select('name documentCategories').lean();
      orgs.set(String(doc.organizationId), org);
    }

    for (const version of doc.versions || []) {
      for (const file of version.files || []) {
        if (!file.driveId) continue;
        if (!localStorage.exists(file.driveId)) {
          // A Drive id is expected not to exist on local disk; only report the
          // old 24-hex local ids that have genuinely lost their file bytes.
          if (/^[a-f0-9]{24}$/i.test(file.driveId)) result.missingLocalFile.push({ document: doc.name, file: file.name });
          else result.alreadyOnDrive += 1;
          continue;
        }

        try {
          const previousId = file.driveId;
          const uploaded = dryRun ? { driveId: 'dry-run', driveLink: 'dry-run' } : await drive.uploadBuffer(localStorage.readBuffer(previousId), {
            filename: file.name,
            mimeType: file.type || 'application/octet-stream',
            orgFolderName: org?.name,
            categoryName: categoryName(doc.category, org?.documentCategories),
            docName: doc.name,
          });
          if (!dryRun) {
            file.driveId = uploaded.driveId;
            file.driveLink = uploaded.driveLink;
            file.url = `/api/documents/files/${uploaded.driveId}/content`;
            oldLocalIds.push(previousId);
            changed = true;
          }
          result.migrated += 1;
        } catch (error) {
          result.failed.push({ document: doc.name, file: file.name, error: error.message });
        }
      }
    }

    if (changed) {
      await doc.save();
      oldLocalIds.forEach((fileId) => localStorage.remove(fileId));
    }
  }

  console.log(JSON.stringify(result, null, 2));
  await mongoose.disconnect();
  if (result.failed.length) process.exitCode = 1;
}

run().catch(async (error) => {
  console.error(error.message);
  try { await mongoose.disconnect(); } catch (_) { /* no connection */ }
  process.exit(1);
});
