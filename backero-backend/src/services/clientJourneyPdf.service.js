const PDFDocument = require('pdfkit');

const C = {
  primary:    '#1a2744',
  primary2:   '#111c33',
  accent:     '#2563eb',
  success:    '#16a34a',
  danger:     '#dc2626',
  warning:    '#d97706',
  purple:     '#7c3aed',
  teal:       '#0891b2',
  gray:       '#6b7280',
  lightGray:  '#f3f4f6',
  zebra:      '#fafafa',
  white:      '#ffffff',
  border:     '#e5e7eb',
};

// One accent colour per timeline event type, so the PDF reads at a glance without a legend.
const TYPE_COLOR = {
  entry: C.accent, stage: C.purple, 'sample-stage': C.purple,
  question: C.warning, answer: C.teal,
  payment: C.success, 'invoice-paid': C.success, invoice: C.warning,
  'sample-sent': C.accent, 'sample-event': C.gray,
  'work-update': C.teal, 'client-update': C.accent, 'follow-up': C.gray,
  communication: C.gray,
};
const TYPE_LABEL = {
  entry: 'KYC', stage: 'Stage', 'sample-stage': 'Sample', question: 'Q&A', answer: 'Q&A',
  payment: 'Payment', 'invoice-paid': 'Payment', invoice: 'Invoice', 'sample-sent': 'Dispatch',
  'sample-event': 'Sample', 'work-update': 'Work', 'client-update': 'Update Sent',
  'follow-up': 'Follow-up', communication: 'Note',
};

// pdfkit's built-in standard fonts (Helvetica) only cover WinAnsi/Latin-1 — glyphs outside
// that (₹ U+20B9, → U+2192) silently render as garbage. Swap them for ASCII-safe equivalents
// before anything reaches doc.text(); everything else in this file's own strings (·, —) is
// already within WinAnsi and renders fine.
const clean = (s) => String(s ?? '').replace(/₹/g, 'Rs. ').replace(/→/g, '->');

const fmt  = (n) => `Rs. ${Number(n || 0).toLocaleString('en-IN')}`;
const fmtD = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const fmtDT = (d) => d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

const PAGE_W = 515; // usable width inside the 40pt margins on an A4 page
const LEFT = 40;

const statBox = (doc, label, value, x, y, w, color) => {
  doc.roundedRect(x, y, w, 52, 4).fill(C.lightGray);
  doc.roundedRect(x, y, 4, 52, 2).fill(color);
  doc.fillColor(C.gray).fontSize(7).font('Helvetica')
     .text(label.toUpperCase(), x + 10, y + 10, { width: w - 18, lineBreak: false });
  doc.fillColor(C.primary).fontSize(12.5).font('Helvetica-Bold')
     .text(String(value), x + 10, y + 24, { width: w - 18, lineBreak: false });
};

const sectionHeader = (doc, title, y, color = C.primary) => {
  doc.roundedRect(LEFT, y, PAGE_W, 24, 3).fill(color);
  doc.fillColor(C.white).fontSize(9.5).font('Helvetica-Bold')
     .text(title, LEFT + 10, y + 7.5, { width: PAGE_W - 20, lineBreak: false });
  return y + 32;
};

const drawRunningHeader = (doc, orgName) => {
  doc.rect(0, 0, doc.page.width, 32).fill(C.primary2);
  doc.fillColor(C.white).fontSize(8).font('Helvetica-Bold').text(orgName.toUpperCase(), LEFT, 11, { lineBreak: false });
  doc.fillColor('#9fb0d1').fontSize(8).font('Helvetica')
     .text('Client Journey Summary', doc.page.width - 240, 11, { width: 200, align: 'right', lineBreak: false });
};

const ensureSpace = (doc, y, needed, orgName) => {
  if (y + needed <= doc.page.height - 50) return y;
  doc.addPage();
  drawRunningHeader(doc, orgName);
  return 46;
};

const INVOICE_STATUS_COLOR = {
  paid: C.success, partially_paid: C.warning, sent: C.accent, overdue: C.danger,
  cancelled: C.gray, draft: C.gray,
};
const PAY_STATUS_COLOR = { full_paid: C.success, pending: C.warning };
const PRICE_STATUS_COLOR = { Accepted: C.success, Quoted: C.warning, 'Not quoted': C.gray };
const FORMULA_STATUS_COLOR = { Accepted: C.success, 'In Testing': C.warning, Draft: C.gray, Rejected: C.danger, Archived: C.gray };
const QUERY_STATUS_COLOR = { answered: C.success, closed: C.gray, in_progress: C.warning, pending: C.danger };

const pill = (doc, text, x, y, w, color) => {
  doc.roundedRect(x, y, w, 13, 6.5).fill(color);
  doc.fillColor(C.white).fontSize(6.8).font('Helvetica-Bold')
     .text(String(text || '').toUpperCase(), x, y + 3.5, { width: w, align: 'center', lineBreak: false });
};

const generateClientJourneyPDF = async ({ lead, timeline, invoices, chatSummary, products, formulas, qa }) => {
  const orgName = 'Backero';

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4', autoFirstPage: true, bufferPages: true });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => {
      // Page numbers, once the total is known — added last so earlier ensureSpace() calls
      // didn't need to know it in advance.
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i += 1) {
        doc.switchToPage(i);
        doc.fillColor(C.gray).fontSize(7.5).font('Helvetica')
           .text(`Page ${i + 1 - range.start} of ${range.count}`, 0, doc.page.height - 30, { align: 'center', width: doc.page.width });
      }
      resolve(Buffer.concat(chunks));
    });

    // ── Header banner ──────────────────────────────────────────────────────
    doc.rect(0, 0, doc.page.width, 92).fill(C.primary);
    doc.roundedRect(LEFT, 20, 34, 34, 8).fill(C.success);
    doc.fillColor(C.white).fontSize(15).font('Helvetica-Bold').text('B', LEFT + 11, 29, { lineBreak: false });
    doc.fillColor(C.white).fontSize(18).font('Helvetica-Bold').text('Client Journey Summary', LEFT + 46, 22, { lineBreak: false });
    doc.fillColor('#9fb0d1').fontSize(9).font('Helvetica')
       .text(`${orgName}  ·  Generated ${fmtDT(new Date())}`, LEFT + 46, 45, { lineBreak: false });
    doc.fillColor('#9fb0d1').fontSize(8).font('Helvetica')
       .text('End-to-end record: KYC entry, Q&A, sample stages, payments & invoices', LEFT + 46, 60, { lineBreak: false });

    let y = 112;

    // ── Client info card ───────────────────────────────────────────────────
    const cardH = 54;
    doc.roundedRect(LEFT, y, PAGE_W, cardH, 5).fillAndStroke(C.white, C.border);
    doc.fillColor(C.primary).fontSize(13).font('Helvetica-Bold').text(lead.name || 'Unknown client', LEFT + 14, y + 10, { lineBreak: false });
    const col2X = LEFT + PAGE_W / 2;
    doc.fillColor(C.gray).fontSize(8.5).font('Helvetica')
       .text(lead.company ? `Company: ${lead.company}` : 'Company: —', LEFT + 14, y + 30, { width: PAGE_W / 2 - 20, lineBreak: false })
       .text(lead.phone ? `Phone: ${lead.phone}` : '', LEFT + 14, y + 42, { width: PAGE_W / 2 - 20, lineBreak: false });
    doc.text(lead.email ? `Email: ${lead.email}` : '', col2X, y + 30, { width: PAGE_W / 2 - 14, lineBreak: false })
       .text(lead.city ? `Location: ${lead.city}${lead.state ? ', ' + lead.state : ''}` : '', col2X, y + 42, { width: PAGE_W / 2 - 14, lineBreak: false });
    y += cardH + 14;

    // ── Stat boxes ──────────────────────────────────────────────────────────
    const daysInPipeline = Math.floor((Date.now() - new Date(lead.createdAt).getTime()) / 86400000);
    const totalReceived = (timeline || []).filter((t) => t.type === 'payment' || t.type === 'invoice-paid')
      .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
    const totalInvoiced = (invoices || []).reduce((sum, inv) => sum + (Number(inv.totalAmount) || 0), 0);
    const stats = [
      ['Entered', fmtD(lead.createdAt), C.accent],
      ['Days in pipeline', daysInPipeline, C.purple],
      ['Current stage', lead.status || '—', C.warning],
      ['Total invoiced', fmt(totalInvoiced), C.teal],
      ['Total received', fmt(totalReceived), C.success],
    ];
    const gap = 8;
    const boxW = (PAGE_W - gap * (stats.length - 1)) / stats.length;
    stats.forEach(([label, value, color], i) => statBox(doc, label, value, LEFT + i * (boxW + gap), y, boxW, color));
    y += 52 + 18;

    // ── Products selected & pricing ─────────────────────────────────────────
    if (products && products.length) {
      y = ensureSpace(doc, y, 40, orgName);
      y = sectionHeader(doc, `PRODUCTS SELECTED  (${products.length})`, y, C.purple);

      products.forEach((p, idx) => {
        const rowH = 42;
        y = ensureSpace(doc, y, rowH, orgName);
        doc.roundedRect(LEFT, y, PAGE_W, rowH, 4).fillAndStroke(idx % 2 ? C.zebra : C.white, C.border);
        doc.fillColor(C.primary).fontSize(9.5).font('Helvetica-Bold').text(clean(p.name) || 'Unnamed product', LEFT + 12, y + 7, { width: 260, lineBreak: false });
        doc.fillColor(C.gray).fontSize(7.8).font('Helvetica').text(p.basis || '', LEFT + 12, y + 21, { width: 260, lineBreak: false });
        pill(doc, p.priceStatus || 'Not quoted', LEFT + 280, y + 8, 75, PRICE_STATUS_COLOR[p.priceStatus] || C.gray);
        pill(doc, p.paymentStatus === 'full_paid' ? 'Paid' : 'Pending', LEFT + 280, y + 24, 75, PAY_STATUS_COLOR[p.paymentStatus] || C.gray);
        doc.fillColor(C.primary).fontSize(9).font('Helvetica-Bold')
           .text(fmt(p.approxPrice), LEFT + PAGE_W - 120, y + 8, { width: 110, align: 'right', lineBreak: false });
        if (p.chargeAmount) {
          doc.fillColor(C.gray).fontSize(7.5).font('Helvetica')
             .text(`Charged ${fmt(p.chargeAmount)}${p.paidAt ? ' · ' + fmtD(p.paidAt) : ''}`, LEFT + PAGE_W - 180, y + 24, { width: 170, align: 'right', lineBreak: false });
        }
        y += rowH + 6;
      });
      y += 6;
    }

    // ── Formulations (R&D) ───────────────────────────────────────────────────
    if (formulas && formulas.length) {
      y = ensureSpace(doc, y, 40, orgName);
      y = sectionHeader(doc, `FORMULATIONS — R&D  (${formulas.length})`, y, C.teal);

      formulas.forEach((f, idx) => {
        const version = (f.versions || []).find((v) => v.version === f.currentVersion) || f.versions?.[f.versions.length - 1] || {};
        const rows = version.rows || [];
        const rowsH = Math.max(rows.length, 1) * 12;
        const blockH = 40 + rowsH + 8;
        y = ensureSpace(doc, y, blockH, orgName);

        doc.roundedRect(LEFT, y, PAGE_W, blockH, 4).fillAndStroke(idx % 2 ? C.zebra : C.white, C.border);
        doc.fillColor(C.primary).fontSize(9.5).font('Helvetica-Bold').text(clean(f.name) || 'Unnamed formula', LEFT + 12, y + 7, { width: 280, lineBreak: false });
        doc.fillColor(C.gray).fontSize(7.8).font('Helvetica')
           .text(`${clean(f.productLink) || ''}  ·  v${f.currentVersion || 1}  ·  Ref ${f.refWeight || 100}${f.refUnit || 'g'}`, LEFT + 12, y + 21, { width: 280, lineBreak: false });
        pill(doc, version.status || 'Draft', LEFT + PAGE_W - 180, y + 8, 80, FORMULA_STATUS_COLOR[version.status] || C.gray);
        doc.fillColor(C.primary).fontSize(9).font('Helvetica-Bold')
           .text(`${fmt(version.costPerUnit)}/unit`, LEFT + PAGE_W - 180, y + 24, { width: 80, align: 'right', lineBreak: false });

        let ry = y + 34;
        if (rows.length) {
          rows.forEach((r) => {
            doc.fillColor(C.gray).fontSize(7.3).font('Helvetica')
               .text(`${clean(r.name) || 'Ingredient'}${r.phase ? ' (' + r.phase + ')' : ''}`, LEFT + 16, ry, { width: 340, lineBreak: false });
            doc.fillColor(C.gray).fontSize(7.3).font('Helvetica')
               .text(`${r.quantity || 0} ${r.unit || 'g'}`, LEFT + PAGE_W - 130, ry, { width: 60, align: 'right', lineBreak: false });
            doc.fillColor(C.gray).fontSize(7.3).font('Helvetica')
               .text(fmt((r.quantity || 0) * (r.costPerUnit || 0)), LEFT + PAGE_W - 60, ry, { width: 50, align: 'right', lineBreak: false });
            ry += 12;
          });
        } else {
          doc.fillColor(C.gray).fontSize(7.5).font('Helvetica').text('No ingredients recorded for the current version.', LEFT + 16, ry);
        }
        y += blockH + 6;
      });
      y += 6;
    }

    // ── R&D / Sampling payment (legacy, lead-wide fee) ──────────────────────
    const sd = lead.sampleDetails || {};
    if (sd.chargeAmount || sd.paidAt) {
      y = ensureSpace(doc, y, 60, orgName);
      y = sectionHeader(doc, 'R&D / SAMPLING PAYMENT', y, C.success);
      const blockH = 56;
      y = ensureSpace(doc, y, blockH, orgName);
      doc.roundedRect(LEFT, y, PAGE_W, blockH, 4).fillAndStroke(C.zebra, C.border);
      doc.fillColor(C.gray).fontSize(8).font('Helvetica').text('Amount', LEFT + 14, y + 8, { lineBreak: false });
      doc.fillColor(C.primary).fontSize(11).font('Helvetica-Bold').text(fmt(sd.chargeAmount), LEFT + 14, y + 19, { lineBreak: false });
      pill(doc, sd.paymentStatus === 'full_paid' ? 'Paid' : 'Pending', LEFT + 130, y + 10, 70, PAY_STATUS_COLOR[sd.paymentStatus] || C.gray);
      doc.fillColor(C.gray).fontSize(7.8).font('Helvetica')
         .text(`Mode: ${sd.paymentMode || '—'}`, LEFT + 220, y + 9, { width: 140, lineBreak: false })
         .text(`Paid on: ${fmtD(sd.paidAt)}`, LEFT + 220, y + 22, { width: 140, lineBreak: false });
      doc.text(`Ref: ${sd.paymentTxnRef || '—'}`, LEFT + 370, y + 9, { width: 135, lineBreak: false })
         .text(`Received by: ${sd.receivedBy || '—'}`, LEFT + 370, y + 22, { width: 135, lineBreak: false });
      if (sd.paymentNotes) {
        doc.fillColor(C.gray).fontSize(7.5).font('Helvetica').text(clean(sd.paymentNotes), LEFT + 14, y + 38, { width: PAGE_W - 28, lineBreak: false });
      }
      y += blockH + 10;
    }

    // ── Q&A — full log ───────────────────────────────────────────────────────
    if (qa && qa.length) {
      y = ensureSpace(doc, y, 40, orgName);
      y = sectionHeader(doc, `Q&A — FULL LOG  (${qa.length})`, y, C.warning);

      qa.forEach((q, idx) => {
        const qText = clean(q.title);
        const aText = q.answer ? clean(q.answer) : 'Not answered yet.';
        // Width here must match the width used to render qText/aText below (490), and the font
        // must match too (Bold measures wider than Regular) — otherwise the estimated height
        // undershoots the real render and the answer line overlaps the question.
        const qH = doc.font('Helvetica-Bold').fontSize(8.5).heightOfString(qText, { width: 490 });
        const aH = doc.font('Helvetica').fontSize(8.3).heightOfString(aText, { width: 490 });
        const rowH = 20 + qH + aH + 14;
        y = ensureSpace(doc, y, rowH, orgName);

        doc.roundedRect(LEFT, y, PAGE_W, rowH, 4).fillAndStroke(idx % 2 ? C.zebra : C.white, C.border);
        pill(doc, q.topic || 'General', LEFT + 12, y + 7, 70, C.purple);
        pill(doc, q.status || 'pending', LEFT + 88, y + 7, 75, QUERY_STATUS_COLOR[q.status] || C.gray);
        doc.fillColor(C.gray).fontSize(7.2).font('Helvetica')
           .text(`${q.askedVia || ''} · ${fmtD(q.createdAt)}`, LEFT + PAGE_W - 150, y + 9, { width: 138, align: 'right', lineBreak: false });
        doc.fillColor(C.primary).fontSize(8.5).font('Helvetica-Bold').text(qText, LEFT + 12, y + 24, { width: 490 });
        doc.fillColor(q.answer ? C.gray : C.danger).fontSize(8.3).font('Helvetica')
           .text(aText, LEFT + 12, y + 24 + qH + 4, { width: 490 });
        y += rowH + 6;
      });
      y += 6;
    }

    // ── Invoices & Payments ─────────────────────────────────────────────────
    if (invoices && invoices.length) {
      y = ensureSpace(doc, y, 40, orgName);
      y = sectionHeader(doc, `INVOICES & PAYMENTS  (${invoices.length})`, y, C.teal);

      invoices.forEach((inv, idx) => {
        const items = inv.lineItems || [];
        const rowsH = Math.max(items.length, 1) * 14;
        const blockH = 44 + rowsH + 10;
        y = ensureSpace(doc, y, blockH, orgName);

        doc.roundedRect(LEFT, y, PAGE_W, blockH, 4).fillAndStroke(idx % 2 ? C.zebra : C.white, C.border);
        const statusColor = INVOICE_STATUS_COLOR[inv.status] || C.gray;
        doc.fillColor(C.primary).fontSize(9.5).font('Helvetica-Bold')
           .text(`${inv.type === 'quotation' ? 'Quotation' : 'Invoice'} ${inv.invoiceNumber}`, LEFT + 12, y + 8, { lineBreak: false });
        doc.fillColor(C.gray).fontSize(8).font('Helvetica')
           .text(`Raised ${fmtD(inv.issueDate)}${inv.paidDate ? ' · Paid ' + fmtD(inv.paidDate) : ''}`, LEFT + 12, y + 21, { lineBreak: false });
        doc.roundedRect(LEFT + PAGE_W - 110, y + 8, 98, 15, 7).fill(statusColor);
        doc.fillColor(C.white).fontSize(7.5).font('Helvetica-Bold')
           .text(String(inv.status || '').toUpperCase().replace('_', ' '), LEFT + PAGE_W - 110, y + 12, { width: 98, align: 'center', lineBreak: false });
        doc.fillColor(C.primary).fontSize(10).font('Helvetica-Bold')
           .text(fmt(inv.totalAmount), LEFT + PAGE_W - 110, y + 26, { width: 98, align: 'center', lineBreak: false });

        let iy = y + 38;
        if (items.length) {
          items.forEach((it) => {
            doc.fillColor(C.gray).fontSize(7.8).font('Helvetica')
               .text(`${it.description || 'Item'}  x${it.quantity || 1}`, LEFT + 16, iy, { width: PAGE_W - 150, lineBreak: false });
            doc.fillColor(C.gray).fontSize(7.8).font('Helvetica')
               .text(fmt(it.total), LEFT + PAGE_W - 100, iy, { width: 85, align: 'right', lineBreak: false });
            iy += 14;
          });
        }
        if (inv.paidAmount || inv.balanceAmount) {
          doc.fillColor(C.success).fontSize(7.8).font('Helvetica-Bold')
             .text(`Paid: ${fmt(inv.paidAmount)}`, LEFT + 16, iy, { lineBreak: false });
          if (inv.balanceAmount > 0) {
            doc.fillColor(C.danger).fontSize(7.8).font('Helvetica-Bold')
               .text(`Balance: ${fmt(inv.balanceAmount)}`, LEFT + 140, iy, { lineBreak: false });
          }
        }
        y += blockH + 8;
      });
      y += 6;
    }

    // ── Journey timeline ────────────────────────────────────────────────────
    y = ensureSpace(doc, y, 40, orgName);
    y = sectionHeader(doc, `JOURNEY TIMELINE  (${(timeline || []).length} events)`, y);
    if (!timeline || !timeline.length) {
      doc.fillColor(C.gray).fontSize(9).font('Helvetica').text('No journey events recorded yet.', LEFT, y);
      y += 20;
    }
    (timeline || []).forEach((ev, idx) => {
      // Long event titles (e.g. "Question asked: <full question text>") can wrap to 2+ lines —
      // the detail line below must start after however tall the title actually rendered, not at
      // a fixed offset, or the two overlap.
      const title = clean(ev.title);
      const detail = clean(ev.detail);
      // heightOfString measures using whatever font is currently set on the doc, not whichever
      // font the text below will actually render in — must match fonts exactly here, or a
      // Bold title (wider glyphs, wraps sooner) gets measured against slimmer Regular metrics
      // and the estimate comes out shorter than the real render, overlapping the detail line.
      const titleHeight = doc.font('Helvetica-Bold').fontSize(9).heightOfString(title, { width: 395 });
      const detailHeight = detail ? doc.font('Helvetica').fontSize(8.3).heightOfString(detail, { width: 395 }) : 0;
      const detailY = titleHeight + 4;
      const rowHeight = Math.max(32, detailY + detailHeight + 8);
      y = ensureSpace(doc, y, rowHeight, orgName);

      const color = TYPE_COLOR[ev.type] || C.gray;
      if (idx % 2) doc.rect(LEFT, y - 2, PAGE_W, rowHeight).fill(C.zebra);
      doc.circle(LEFT + 6, y + 8, 4).fill(color);
      doc.fillColor(C.gray).fontSize(7).font('Helvetica').text(fmtDT(ev.date), LEFT + 16, y, { width: 95, lineBreak: false });
      doc.roundedRect(LEFT + 16, y + 11, 62, 12, 6).fill(color);
      doc.fillColor(C.white).fontSize(6.5).font('Helvetica-Bold')
         .text((TYPE_LABEL[ev.type] || 'Event').toUpperCase(), LEFT + 16, y + 14.5, { width: 62, align: 'center', lineBreak: false });
      doc.fillColor(C.primary).fontSize(9).font('Helvetica-Bold').text(title, LEFT + 90, y, { width: 395 });
      if (detail) {
        doc.fillColor(C.gray).fontSize(8.3).font('Helvetica').text(detail, LEFT + 90, y + detailY, { width: 395 });
      }
      y += rowHeight;
    });

    // ── WhatsApp AI chat summary ────────────────────────────────────────────
    if (chatSummary?.text) {
      const summaryText = clean(chatSummary.text);
      y = ensureSpace(doc, y + 6, 60, orgName);
      y = sectionHeader(doc, 'WHATSAPP CONVERSATION SUMMARY (AI)', y, C.accent);
      const h = doc.font('Helvetica').fontSize(9).heightOfString(summaryText, { width: PAGE_W - 20 });
      y = ensureSpace(doc, y, h + 24, orgName);
      doc.roundedRect(LEFT, y, PAGE_W, h + 16, 4).fillAndStroke(C.zebra, C.border);
      doc.fillColor(C.primary).fontSize(9).font('Helvetica').text(summaryText, LEFT + 10, y + 8, { width: PAGE_W - 20 });
      y += h + 22;
      doc.fillColor(C.gray).fontSize(7.5).font('Helvetica')
         .text(`Based on ${chatSummary.messageCount || 0} messages · updated ${fmtDT(chatSummary.lastMessageAt)}`, LEFT, y);
    }

    doc.end();
  });
};

module.exports = { generateClientJourneyPDF };
