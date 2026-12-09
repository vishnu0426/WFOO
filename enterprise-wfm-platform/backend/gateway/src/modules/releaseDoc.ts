/**
 * One release, written once, turned into the email (HTML and plain text) and the PDF. No database and no sending here, so each is tested on its own.
 */
import PDFDocument from 'pdfkit';

export type Kind = 'NEW' | 'IMPROVED' | 'FIXED';
export const KIND_LABEL: Record<Kind, string> = { NEW: 'New', IMPROVED: 'Improved', FIXED: 'Fixed' };
export type Area = 'PAY' | 'SCHEDULING' | 'REPORTS' | 'FORECASTING' | 'ACCOUNT' | 'OTHER';
export const AREA_LABEL: Record<Area, string> = { PAY: 'Pay and leave', SCHEDULING: 'Scheduling', REPORTS: 'Reports', FORECASTING: 'Forecasting', ACCOUNT: 'Sign-in and account', OTHER: 'Other' };
export interface ReleaseItem { kind: Kind; title: string; body: string; screen: string; area?: Area; highlight?: boolean }
export interface ReleaseCheck { text: string; screen: string }
export interface ReleaseDoc { version: string; title: string; summary: string; checks: ReleaseCheck[]; items: ReleaseItem[]; publishedAt: string | Date | null; serviceNotice: boolean }
export interface Branding { companyName: string; logo: string | null }
/** Release notes have their own colour (Ocean blue) in the email, the PDF and the app's panel; the logo stays as it is. */
export const ACCENT = '#1d4ed8';

const ORDER: Kind[] = ['NEW', 'IMPROVED', 'FIXED'];
const byKind = (items: ReleaseItem[]) => items.slice().sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
export const byArea = (items: ReleaseItem[]) => (Object.keys(AREA_LABEL) as Area[]).map((area) => ({ area, items: byKind(items.filter((i) => (i.area ?? 'OTHER') === area)) })).filter((g) => g.items.length);
/** Up to three changes to lead with: the ones marked, or failing that the first new ones. */
export const highlights = (items: ReleaseItem[]) => { const marked = items.filter((i) => i.highlight); return (marked.length ? marked : byKind(items)).slice(0, 3); };
export const firstSentence = (s: string) => s.split(/(?<=[.!?])\s/)[0] ?? '';
const dated = (d: ReleaseDoc['publishedAt']) => (d ? new Date(d) : new Date()).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthOf = (d: ReleaseDoc['publishedAt']) => (d ? new Date(d) : new Date()).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface Links { app: string; logo: string | null; unsubscribe: string | null }

/** The email is short: what to check and the highlights. Everything else is in the app, one button away. */
export function emailFor(r: ReleaseDoc, b: Branding, links: Links): { subject: string; text: string; html: string } {
  const top = highlights(r.items), n = r.items.length;
  const why = r.serviceNotice
    ? 'This is a service notice about your account, so it is sent to every organisation administrator.'
    : 'You get this because you are an administrator of your organisation.';
  const headline = r.checks.length ? `${r.checks.length} thing${r.checks.length === 1 ? '' : 's'} to check` : r.title;
  const subject = `${r.serviceNotice ? 'Service notice: ' : ''}${b.companyName} ${monthOf(r.publishedAt)}: ${headline}`;
  const button = n === 1 ? 'See the change' : `See all ${n} changes`;
  const text = [
    `${b.companyName} · ${r.version} · ${dated(r.publishedAt)}`, '', r.title,
    ...(r.checks.length ? ['', 'Check these:', ...r.checks.map((c) => `- ${c.text}`)] : []),
    ...(top.length ? ['', 'Highlights:', ...top.map((i) => `- ${i.title}${i.body ? `: ${firstSentence(i.body)}` : ''}`)] : []),
    '', `${button}: ${links.app}`, '', why, ...(links.unsubscribe ? [`Stop these emails: ${links.unsubscribe}`] : []),
  ].join('\n');

  const cell = (inner: string, style = '') => `<tr><td style="padding:0 28px;${style}">${inner}</td></tr>`;
  const heading = (s: string) => `<div style="font-size:11px;font-weight:bold;letter-spacing:.06em;text-transform:uppercase;color:${ACCENT}">${s}</div>`;
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#F5F5F2;font-family:Arial,Helvetica,sans-serif;color:#171717">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#FFFFFF;border:1px solid #E5E5E0;border-radius:8px">
${cell(links.logo ? `<img src="${esc(links.logo)}" alt="${esc(b.companyName)}" style="max-height:44px;max-width:200px">` : `<b style="font-size:18px">${esc(b.companyName)}</b>`, 'padding-top:24px')}
${cell(`<div style="font-size:12px;color:#6B6B6B">${esc(r.version)} · ${dated(r.publishedAt)}</div><h1 style="font-size:22px;margin:6px 0 0">${esc(r.title)}</h1>`, 'padding-top:20px')}
${r.checks.length ? cell(`<div style="background:#FFF8E6;border:1px solid #E9D9B4;border-radius:6px;padding:12px 14px;font-size:13px;line-height:1.5;color:#8F6200"><b>Check these</b>${r.checks.map((c) => `<div style="padding-top:6px">• ${esc(c.text)}</div>`).join('')}</div>`, 'padding-top:18px') : ''}
${top.length ? cell(heading('Highlights'), 'padding-top:20px') : ''}
${top.map((i) => cell(`<div style="font-size:14px;font-weight:bold">${esc(i.title)}</div>${i.body ? `<div style="font-size:13px;line-height:1.5;color:#525252">${esc(firstSentence(i.body))}</div>` : ''}`, 'padding-top:10px')).join('')}
${cell(`<a href="${esc(links.app)}" style="display:inline-block;background:${ACCENT};color:#FFFFFF;text-decoration:none;font-size:13px;font-weight:bold;border-radius:5px;padding:10px 18px">${button}</a>`, 'padding-top:22px;padding-bottom:22px')}
${cell(`<div style="border-top:1px solid #E5E5E0;padding-top:12px;font-size:11px;color:#6B6B6B">${why}${links.unsubscribe ? ` <a href="${esc(links.unsubscribe)}" style="color:#6B6B6B">Stop these emails</a>` : ''}</div>`, 'padding-bottom:20px')}
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

/** The whole release as an A4 PDF with the company logo. */
export function pdfFor(r: ReleaseDoc, b: Branding): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56, bufferPages: true, info: { Title: `${r.title} (${r.version})`, Author: b.companyName } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const width = doc.page.width - 112;

    let drawn = false;
    const logo = /^data:image\/(png|jpeg);base64,(.+)$/.exec(b.logo ?? '');
    if (logo) {
      try { doc.image(Buffer.from(logo[2], 'base64'), 56, 48, { fit: [170, 44] }); drawn = true; } catch { /* a picture the PDF library cannot read: use the name */ }
    }
    if (!drawn) doc.font('Helvetica-Bold').fontSize(16).fillColor('#171717').text(b.companyName, 56, 60);
    doc.font('Helvetica').fontSize(9).fillColor('#6B6B6B').text(`Release notes · ${r.version}\n${dated(r.publishedAt)}`, 56, 56, { width, align: 'right' });
    doc.moveTo(56, 104).lineTo(56 + width, 104).lineWidth(1.5).strokeColor(ACCENT).stroke();

    doc.x = 56; doc.y = 124;
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#171717').text(r.title, { width });
    if (r.summary) doc.moveDown(0.4).font('Helvetica').fontSize(11).fillColor('#404040').text(r.summary, { width, lineGap: 2 });
    if (r.checks.length) {
      doc.moveDown(0.8).font('Helvetica-Bold').fontSize(11).fillColor('#8F6200').text('Check these', { width });
      for (const c of r.checks) doc.font('Helvetica').fontSize(10.5).text(`• ${c.text}`, { width, lineGap: 2 });
    }
    for (const g of byArea(r.items)) {
      if (doc.y > doc.page.height - 150) doc.addPage();
      doc.moveDown(1.1).font('Helvetica-Bold').fontSize(13).fillColor(ACCENT).text(AREA_LABEL[g.area], { width });
      for (const i of g.items) {
        if (doc.y > doc.page.height - 110) doc.addPage();
        doc.moveDown(0.5).font('Helvetica-Bold').fontSize(11).fillColor('#171717').text(i.title, { width, continued: true })
          .font('Helvetica').fillColor('#8A8A85').text(`   ${KIND_LABEL[i.kind]}`);   // same size, so the line keeps its height
        if (i.body) doc.moveDown(0.1).font('Helvetica').fontSize(10.5).fillColor('#404040').text(i.body, { width, lineGap: 2 });
      }
    }
    const pages = doc.bufferedPageRange();
    for (let p = 0; p < pages.count; p++) {
      doc.switchToPage(p);
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;                    // writing in the margin must not start a new page
      doc.font('Helvetica').fontSize(8).fillColor('#8A8A85').text(`${b.companyName} · Page ${p + 1} of ${pages.count}`, 56, doc.page.height - 40, { width, align: 'center', lineBreak: false });
      doc.page.margins.bottom = bottom;
    }
    doc.end();
  });
}
