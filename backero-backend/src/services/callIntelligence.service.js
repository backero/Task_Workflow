const axios = require('axios');
const crypto = require('crypto');
const mongoose = require('mongoose');
const CallRecord = require('../models/CallRecord');
const Lead = require('../models/Lead');
const Organization = require('../models/Organization');
const User = require('../models/User');
const { uploadBuffer } = require('../utils/cloudinary');
const { transcribeAudio, extractLeadFieldsFromTranscript, summarizeTranscript } = require('../utils/groq');
const logger = require('../utils/logger');

const digits = (value) => String(value || '').replace(/\D/g, '');
const lastTen = (value) => digits(value).slice(-10);
const number = (value) => Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0;
const date = (value) => { const parsed = value ? new Date(value) : null; return parsed && !Number.isNaN(parsed.getTime()) ? parsed : undefined; };

function normalizePayload(provider, payload = {}) {
  const p = Object.fromEntries(Object.entries(payload).map(([key, value]) => [key.toLowerCase(), value]));
  const exotel = provider === 'exotel';
  const from = p.from || p.callfrom || p.caller || p.caller_number || p.customer_number || '';
  const to = p.to || p.callto || p.did_number || p.business_number || p.agent_number || '';
  const direction = /inbound|incoming/.test(String(p.direction || p.call_type || '').toLowerCase()) ? 'inbound' : 'outbound';
  return {
    providerCallId: String(exotel ? (p.callsid || p.call_sid || p.callid || '') : (p.call_id || p.callid || p.uuid || p.id || '')),
    from, to, direction,
    businessNumber: p.did_number || (direction === 'inbound' ? to : from),
    durationSeconds: number(p.conversationduration || p.recordingduration || p.duration || p.call_duration || p.talk_time),
    startedAt: date(p.starttime || p.start_time || p.datecreated || p.created_at),
    endedAt: date(p.endtime || p.end_time || p.dateupdated || p.updated_at),
    recordingUrl: p.recordingurl || p.recording_url || p.recording || null,
    callerName: p.callername || p.caller_name || p.customer_name || p.name || null,
  };
}

function mapFor(numberValue) {
  try {
    const map = JSON.parse(process.env.CALL_INTELLIGENCE_NUMBER_MAP || '{}');
    return map[digits(numberValue)] || map[lastTen(numberValue)] || {};
  } catch { return {}; }
}

async function contextFor(normalized) {
  const mapping = mapFor(normalized.businessNumber);
  const configuredOrg = mapping.organizationId || process.env.CALL_INTELLIGENCE_ORG_ID;
  const org = configuredOrg && mongoose.isValidObjectId(configuredOrg)
    ? await Organization.findById(configuredOrg)
    : await Organization.findOne({ isActive: true }).sort({ createdAt: 1 });
  if (!org) throw Object.assign(new Error('No active organization is configured for call intelligence.'), { status: 503 });
  let employee = null;
  if (mapping.userId && mongoose.isValidObjectId(mapping.userId)) employee = await User.findOne({ _id: mapping.userId, organizationId: org._id, isActive: true });
  if (!employee && mapping.employeePhone) {
    const suffix = new RegExp(`${lastTen(mapping.employeePhone)}$`);
    employee = await User.findOne({ organizationId: org._id, isActive: true, $or: [{ phone: suffix }, { whatsapp: suffix }] });
  }
  return { org, employee, mapping };
}

async function leadForPhone(orgId, phone) {
  const suffix = new RegExp(`${lastTen(phone)}$`);
  return Lead.findOne({ organizationId: orgId, $or: [{ phone: suffix }, { phone2: suffix }, { whatsapp: suffix }] }).sort({ updatedAt: -1 });
}

async function linkLead(call, context, normalized) {
  const customerPhone = normalized.direction === 'inbound' ? normalized.from : normalized.to;
  const happenedAt = normalized.endedAt || normalized.startedAt || new Date();
  let lead = await leadForPhone(context.org._id, customerPhone);
  const log = { type: 'call', title: `Recorded ${normalized.direction} call`, content: 'Call received. Recording is being processed.', happenedAt, addedBy: context.employee?._id, callRecordId: call._id };
  if (lead) {
    if (!lead.communicationLogs.some((entry) => String(entry.callRecordId || '') === String(call._id))) lead.communicationLogs.push(log);
    lead.lastContactedAt = happenedAt;
    if (!lead.assignedTo && context.employee) { lead.assignedTo = context.employee._id; lead.assignedBy = context.employee._id; lead.assignedAt = new Date(); }
    await lead.save();
    return lead;
  }
  const phone = lastTen(customerPhone);
  return Lead.create({
    organizationId: context.org._id, name: normalized.callerName || `Phone inquiry ${phone}`, phone, whatsapp: phone,
    source: 'Phone Call', status: 'New Lead', assignedTo: context.employee?._id, assignedBy: context.employee?._id,
    assignedAt: context.employee ? new Date() : undefined, createdBy: context.employee?._id, lastContactedAt: happenedAt,
    communicationLogs: [log], stageHistory: [{ stage: 'New Lead', enteredAt: happenedAt, movedBy: context.employee?._id }],
  });
}

function verifyWebhook(req) {
  const expected = process.env.CALL_INTELLIGENCE_WEBHOOK_SECRET || '';
  if (!expected) return process.env.NODE_ENV !== 'production';
  const supplied = String(req.headers['x-call-intelligence-secret'] || req.headers['x-webhook-secret'] || req.query?.token || '');
  const left = Buffer.from(supplied); const right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

async function ingestCallWebhook(provider, payload) {
  const normalized = normalizePayload(provider, payload);
  if (!normalized.providerCallId || !lastTen(normalized.from) || !lastTen(normalized.to)) throw Object.assign(new Error('Missing provider call ID, caller or called number.'), { status: 400 });
  const context = await contextFor(normalized);
  const call = await CallRecord.findOneAndUpdate(
    { organizationId: context.org._id, provider, providerCallId: normalized.providerCallId },
    { $set: {
      direction: normalized.direction, from: lastTen(normalized.from), to: lastTen(normalized.to), businessNumber: digits(normalized.businessNumber), employee: context.employee?._id,
      durationSeconds: normalized.durationSeconds, startedAt: normalized.startedAt, endedAt: normalized.endedAt, consentAnnounced: Boolean(context.mapping.consentAnnounced),
      providerPayload: { status: payload.Status || payload.status || payload.CallStatus || payload.call_status || null, from: lastTen(normalized.from), to: lastTen(normalized.to), durationSeconds: normalized.durationSeconds },
      ...(normalized.recordingUrl ? { 'recording.providerUrl': String(normalized.recordingUrl), status: 'recording_pending' } : { status: 'not_recorded' }),
    }, $setOnInsert: { organizationId: context.org._id, provider, providerCallId: normalized.providerCallId } },
    { upsert: true, new: true }
  );
  const lead = await linkLead(call, context, normalized);
  if (String(call.lead || '') !== String(lead._id)) { call.lead = lead._id; await call.save(); }
  if (normalized.recordingUrl) setImmediate(() => processCallRecording(call._id).catch((error) => logger.error(`[CallIntelligence] ${call._id}: ${error.message}`)));
  return { call, lead, queued: Boolean(normalized.recordingUrl) };
}

async function processCallRecording(callId) {
  const call = await CallRecord.findById(callId).select('+recording.providerUrl');
  if (!call?.recording?.providerUrl || call.status === 'processing') return null;
  call.status = 'processing'; call.processingError = undefined; await call.save();
  try {
    const headers = process.env.CALL_RECORDING_BEARER_TOKEN ? { Authorization: `Bearer ${process.env.CALL_RECORDING_BEARER_TOKEN}` } : undefined;
    const response = await axios.get(call.recording.providerUrl, { responseType: 'arraybuffer', headers, timeout: 90000, maxContentLength: 100 * 1024 * 1024 });
    const mimeType = String(response.headers['content-type'] || 'audio/mpeg').split(';')[0];
    const filename = `call-${call.providerCallId}.${mimeType.includes('wav') ? 'wav' : mimeType.includes('ogg') ? 'ogg' : 'mp3'}`;
    const audio = Buffer.from(response.data);
    const uploaded = await uploadBuffer(audio, { folder: `backero/call-recordings/${call.organizationId}`, resourceType: 'video', filename });
    call.recording.storageUrl = uploaded.secure_url; call.recording.publicId = uploaded.public_id; call.recording.mimeType = mimeType; call.recording.fileName = filename;
    if (process.env.GROQ_API_KEY) {
      call.transcript = await transcribeAudio(audio, filename, mimeType);
      if (call.transcript) [call.summary, call.extracted] = await Promise.all([summarizeTranscript(call.transcript), extractLeadFieldsFromTranscript(call.transcript)]);
    }
    call.status = 'ready'; await call.save();
    const lead = await Lead.findById(call.lead);
    const entry = lead?.communicationLogs.find((item) => String(item.callRecordId || '') === String(call._id));
    if (entry) { entry.content = call.summary || 'Call recording is available.'; entry.audioFiles = [{ url: call.recording.storageUrl, publicId: call.recording.publicId, name: filename }]; await lead.save(); }
    return call;
  } catch (error) { call.status = 'failed'; call.processingError = error.message.slice(0, 500); await call.save(); throw error; }
}

// Free/no-provider path: an employee shares a recording made by their phone's
// native dialler. The phone number and direction are supplied at capture time;
// all CRM matching, storage and AI processing stays identical to provider calls.
async function captureUploadedRecording({ organizationId, employee, file, customerPhone, direction, happenedAt, consentConfirmed, callerName }) {
  if (!file?.buffer?.length) throw Object.assign(new Error('A call recording file is required.'), { status: 400 });
  if (!lastTen(customerPhone)) throw Object.assign(new Error('Enter a valid customer phone number.'), { status: 400 });
  if (!['inbound', 'outbound'].includes(direction)) throw Object.assign(new Error('Direction must be inbound or outbound.'), { status: 400 });
  if (!consentConfirmed) throw Object.assign(new Error('Confirm that the call recording notice/consent requirement was met.'), { status: 400 });

  const businessPhone = employee?.phone || employee?.whatsapp || '';
  const context = { org: { _id: organizationId }, employee, mapping: { consentAnnounced: true } };
  const normalized = {
    from: direction === 'inbound' ? customerPhone : businessPhone,
    to: direction === 'inbound' ? businessPhone : customerPhone,
    direction,
    businessNumber: businessPhone,
    callerName: callerName || null,
    startedAt: date(happenedAt) || new Date(),
    endedAt: date(happenedAt) || new Date(),
  };
  const fingerprint = crypto.createHash('sha256').update(file.buffer).update(lastTen(customerPhone)).update(direction).digest('hex');
  const providerCallId = `upload-${fingerprint}`;
  let call = await CallRecord.findOne({ organizationId, provider: 'manual', providerCallId });
  if (call) return { call, lead: await Lead.findById(call.lead), duplicate: true };

  call = await CallRecord.create({
    organizationId, provider: 'manual', providerCallId, direction,
    from: lastTen(normalized.from), to: lastTen(normalized.to), businessNumber: digits(businessPhone), employee: employee?._id,
    startedAt: normalized.startedAt, endedAt: normalized.endedAt, consentAnnounced: true, status: 'processing',
    recording: { mimeType: file.mimetype, fileName: file.originalname },
    providerPayload: { capture: 'employee_upload', size: file.size },
  });
  const lead = await linkLead(call, context, normalized);
  call.lead = lead._id;

  try {
    const resourceType = String(file.mimetype || '').startsWith('audio/') ? 'video' : 'raw';
    const uploaded = await uploadBuffer(file.buffer, { folder: `backero/call-recordings/${organizationId}`, resourceType, filename: file.originalname || 'call-recording' });
    call.recording.storageUrl = uploaded.secure_url;
    call.recording.publicId = uploaded.public_id;
    call.recording.mimeType = file.mimetype || 'audio/mpeg';
    call.recording.fileName = file.originalname || 'call-recording';
    if (process.env.GROQ_API_KEY) {
      call.transcript = await transcribeAudio(file.buffer, call.recording.fileName, call.recording.mimeType);
      if (call.transcript) [call.summary, call.extracted] = await Promise.all([summarizeTranscript(call.transcript), extractLeadFieldsFromTranscript(call.transcript)]);
    }
    call.status = 'ready';
    await call.save();
    const refreshedLead = await Lead.findById(lead._id);
    const entry = refreshedLead?.communicationLogs.find((item) => String(item.callRecordId || '') === String(call._id));
    if (entry) {
      entry.content = call.summary || 'Call recording is available.';
      entry.audioFiles = [{ url: call.recording.storageUrl, publicId: call.recording.publicId, name: call.recording.fileName }];
      await refreshedLead.save();
    }
  } catch (error) {
    call.status = 'failed'; call.processingError = error.message.slice(0, 500); await call.save();
    throw error;
  }
  return { call, lead, duplicate: false };
}

module.exports = { verifyWebhook, normalizePayload, ingestCallWebhook, processCallRecording, captureUploadedRecording };
