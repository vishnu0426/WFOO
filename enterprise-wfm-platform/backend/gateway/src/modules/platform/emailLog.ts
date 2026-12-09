/**
 * The record of mail sent through the platform's mail server, so "I never got it" can be answered. It holds the address, the kind of mail, the subject and the
 * outcome, and never the message itself (those carry password links and sign-in codes).
 *
 *   Super Admin   GET /platform/email-log?search=&result=sent|failed&kind=&organizationId=&page=
 */
import { Router } from 'express';
import { z } from 'zod';
import { raw } from '../../db.ts';
import { parse } from '../../http.ts';

export const EMAIL_KINDS = ['INVITATION', 'PASSWORD_RESET', 'FORGOT_PASSWORD', 'SIGN_IN_CODE', 'RELEASE_NOTES', 'PLATFORM_NOTICE', 'TEST'] as const;
export interface EmailAbout { kind: (typeof EMAIL_KINDS)[number]; organizationId?: string | null }

const KEEP_DAYS = 90;
const PAGE = 50;
let tidiedAt = 0;

/** Never fails the send it describes: a log that cannot be written must not stop someone signing in. */
export async function recordEmail(about: EmailAbout, to: string, subject: string, result: { ok: boolean; error?: string }): Promise<void> {
  try {
    await raw('INSERT INTO wfm.platform_email_log (to_address, organization_id, kind, subject, ok, error) VALUES ($1, $2, $3, $4, $5, $6)',
      [to.slice(0, 320), about.organizationId ?? null, about.kind, subject.slice(0, 300), result.ok, result.ok ? null : String(result.error ?? '').slice(0, 300)]);
    if (Date.now() - tidiedAt > 3_600_000) {
      tidiedAt = Date.now();
      await raw(`DELETE FROM wfm.platform_email_log WHERE sent_at < now() - interval '${KEEP_DAYS} days'`);
    }
  } catch (e) { console.error('[email-log]', (e as Error).message); }
}

const Query = z.object({
  search: z.string().trim().max(200).default(''),
  result: z.enum(['sent', 'failed']).optional(),
  kind: z.enum(EMAIL_KINDS).optional(),
  organizationId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export function emailLogRouter(): Router {
  const r = Router();
  r.get('/', async (req, res) => {
    const q = parse(Query, req.query);
    const where = [`l.sent_at >= now() - interval '${KEEP_DAYS} days'`], args: unknown[] = [];
    const add = (sql: string, value: unknown) => { args.push(value); where.push(sql.replaceAll('?', `$${args.length}`)); };
    if (q.search) add('(l.to_address ILIKE ? OR l.subject ILIKE ?)', `%${q.search.replace(/[\\%_]/g, '\\$&')}%`);
    if (q.result) add('l.ok = ?', q.result === 'sent');
    if (q.kind) add('l.kind = ?', q.kind);
    if (q.organizationId) add('l.organization_id = ?', q.organizationId);
    const from = `FROM wfm.platform_email_log l LEFT JOIN wfm.tenants t ON t.id = l.organization_id WHERE ${where.join(' AND ')}`;
    const [count] = await raw<{ n: number }>(`SELECT count(*)::int AS n ${from}`, args);
    const items = await raw<any>(`SELECT l.id, l.sent_at, l.to_address AS "to", t.name AS organisation, l.kind, l.subject, l.ok, l.error ${from}
      ORDER BY l.sent_at DESC, l.id LIMIT ${PAGE} OFFSET ${(q.page - 1) * PAGE}`, args);
    res.json({ items, total: count.n, page: q.page, pageSize: PAGE, keepDays: KEEP_DAYS, organisations: await raw<any>('SELECT id, name FROM wfm.tenants ORDER BY name') });
  });
  return r;
}
