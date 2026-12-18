import api from '../api/axios';
import toast from 'react-hot-toast';

// Client Journey Summary — one end-to-end PDF covering KYC entry, Q&A, sample sub-stages,
// R&D/product payments and invoices for this lead. Shared by SampleLeadDetail.jsx and
// LeadDetails.jsx so both "Summary PDF" buttons download the identical report.
export async function downloadClientSummary(leadId, leadName) {
  try {
    const blob = await api.get(`/crm/leads/${leadId}/journey/pdf`, { responseType: 'blob' }).then((r) => r.data);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = (leadName || 'client').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    a.href = url; a.download = `client-summary-${safeName}.pdf`; a.click();
    URL.revokeObjectURL(url);
  } catch {
    toast.error('Could not generate client summary');
  }
}

// A short, human-readable reference for a lead/customer — the "golden thread" the
// sample production.html reference mirrors as "Customer ID". Derived purely from the
// lead's own Mongo _id (same last-4-of-id scheme already used server-side to build
// FORM-/SMPL-/PROD- ids), so it needs no schema field, no migration, and works
// retroactively for every lead that already exists.
export function customerId(lead) {
  const id = lead?._id;
  return id ? `CUST-${String(id).slice(-4).toUpperCase()}` : '';
}

// Same derivation as customerId(), scoped to a ProductionQuery — the "QRY-XXXX" id the
// reference design's Q&A Inbox shows as a clickable code-cell next to the Customer ID.
export function queryId(query) {
  const id = query?._id;
  return id ? `QRY-${String(id).slice(-4).toUpperCase()}` : '';
}

// Mirrors the backend's canAssignLeads() in crm.controller.js — only admin, or the two named
// intake reps, may change who a lead/client is assigned to. Everyone else can still see who
// owns a lead; this just decides whether the picker renders as editable or as plain text.
// Name-hint matching (not a role) since these are two specific people, not a role tier.
// startsWith, not includes — avoids false-positives on names that merely contain the hint
// (e.g. "Krisnaveni" contains "naven" but isn't Naventhra).
const ASSIGNER_NAME_HINTS = ['naven', 'vignesh'];
export function canAssignLeads(user) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const name = `${user.firstName || ''} ${user.lastName || ''}`.toLowerCase();
  return ASSIGNER_NAME_HINTS.some((hint) => name.startsWith(hint));
}
