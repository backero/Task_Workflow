const Lead = require('../models/Lead');

const CONTACT_FIELDS = ['phone', 'phone2', 'whatsapp'];

// Store/display formats differ (+91 98765 43210, 09876543210, 9876543210).
// Comparison is deliberately based on the Indian mobile's last ten digits.
function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

function contactNumbers(source = {}) {
  return CONTACT_FIELDS.map((field) => ({ field, number: normalizePhone(source[field]) }))
    .filter(({ number }) => number);
}

function duplicateWithinContactNumbers(source = {}) {
  const seen = new Set();
  return contactNumbers(source).find(({ number }) => {
    if (seen.has(number)) return true;
    seen.add(number);
    return false;
  });
}

async function findLeadByPhone(organizationId, value, { excludeLeadId } = {}) {
  const number = normalizePhone(value);
  if (!number) return null;

  const scope = {
    organizationId,
    ...(excludeLeadId ? { _id: { $ne: excludeLeadId } } : {}),
  };
  const indexed = await Lead.findOne({ ...scope, contactKeys: number })
    .select('_id name customerId phone phone2 whatsapp contactKeys');
  if (indexed) return indexed;

  // Temporary compatibility for records created before contactKeys existed.
  const leads = await Lead.find({ ...scope, contactKeys: { $exists: false } })
    .select('_id name customerId phone phone2 whatsapp contactKeys');

  return leads.find((lead) => contactNumbers(lead).some((entry) => entry.number === number)) || null;
}

async function validateUniqueLeadContacts(organizationId, source, { excludeLeadId } = {}) {
  const duplicate = duplicateWithinContactNumbers(source);
  if (duplicate) {
    return { message: 'The same phone number cannot be used more than once on one client.', field: duplicate.field };
  }

  for (const { field, number } of contactNumbers(source)) {
    const conflict = await findLeadByPhone(organizationId, number, { excludeLeadId });
    if (conflict) {
      const label = conflict.customerId || conflict.name || 'another client';
      return { message: `This ${field === 'whatsapp' ? 'WhatsApp' : 'phone'} number already belongs to ${label}. One number can belong to only one client.`, conflict };
    }
  }
  return null;
}

module.exports = { CONTACT_FIELDS, normalizePhone, contactNumbers, findLeadByPhone, validateUniqueLeadContacts };
