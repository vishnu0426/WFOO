/**
 * Disputes about attendance. A person sees their own days and, where a problem is shown (missed punch, late, early leave, still clocked in), can say why it is wrong. A manager, or the
 * supervisor of their team, accepts it (the day is then excused, with the same rules as any excuse, including a closed pay period) or rejects it with an answer.
 *
 *   attendanceDisputesAdmin  mounted at /attendance (month of one person, disputes list, decide)
 *   myAttendance             mounted at /me         (my days, raise or withdraw a dispute)
 */
import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '../db.ts';
import { me, requires, requiresAny } from '../auth.ts';
import { audit } from '../audit.ts';
import { bad, conflict, HttpError, isoDay, notFound, parse } from '../http.ts';
import { notify, usersOf } from '../notify.ts';
import { approvalAudience, inScope, approverLevel, teamLimit } from './approvals.ts';
import { excuseItems, summarize } from './attendance.ts';
import { EXCUSABLE, REASONS, type ExcusableKind } from './attendanceMath.ts';
import { whoAmI } from './selfService.ts';
import { monthBounds } from './attendanceMonth.ts';

export const attendanceDisputesAdmin = Router();
export const myAttendance = Router();

const uuid = z.string().uuid();
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'must look like 2026-12');
const kind = z.enum(EXCUSABLE as [ExcusableKind, ...ExcusableKind[]]);
const WORDS: Record<ExcusableKind, string> = { missed: 'missed punch', late: 'late arrival', early: 'early leave', open: 'missing clock-out' };

const dto = (r: any) => ({ id: r.id, employeeId: r.employeeId, employeeName: r.employeeName, employeeNumber: r.employeeNumber, day: r.day, kind: r.kind as ExcusableKind, note: r.note,
  status: r.status as 'OPEN' | 'ACCEPTED' | 'REJECTED' | 'WITHDRAWN', response: r.response, createdAt: r.createdAt, decidedBy: r.decidedBy, decidedAt: r.decidedAt });
const SELECT = `SELECT d.*, d.day::text AS day, e.first_name || ' ' || e.last_name AS employee_name, e.employee_number FROM attendance_disputes d JOIN employees e ON e.id = d.employee_id`;

/** One person's month: every day that had a shift or a punch, with totals. */
attendanceDisputesAdmin.get('/month', requires('workforce:read'), async (req, res) => {
  const p = me(req), q = parse(z.object({ employeeId: uuid, month }), req.query), { from, to } = monthBounds(q.month);
  res.json(await withTenant(p.tenantId, async (tx) => {
    if (!(await inScope(tx, p, q.employeeId))) throw new HttpError(403, 'FORBIDDEN', 'This person is not in a team you look after.');
    const s = await summarize(tx, null, from, to, { teamIds: [], self: q.employeeId });
    return { month: q.month, from, to, days: s.days };
  }));
});

attendanceDisputesAdmin.get('/disputes', requiresAny('workforce:read', 'requests:approve'), async (req, res) => {
  const p = me(req), q = parse(z.object({ status: z.enum(['OPEN', 'ACCEPTED', 'REJECTED', 'WITHDRAWN']).default('OPEN') }), req.query);
  const rows = await withTenant(p.tenantId, async (tx) => {
    const lim = await teamLimit(tx, p);
    return tx.q<any>(`${SELECT} WHERE d.tenant_id = :t AND d.status = $1 AND ($2::uuid[] IS NULL OR e.team_id = ANY($2::uuid[])) ORDER BY d.created_at ${q.status === 'OPEN' ? 'ASC' : 'DESC'} LIMIT 500`, [q.status, lim ? lim.teamIds : null]);
  });
  res.json(rows.map(dto));
});

const Decide = z.object({ accept: z.boolean(), response: z.string().trim().max(500).default(''), reasonCode: z.enum(REASONS).default('MANAGER_OVERRIDE'), paid: z.boolean().default(false) });
attendanceDisputesAdmin.post('/disputes/:id/decide', requiresAny('workforce:write', 'requests:approve'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id), b = parse(Decide, req.body);
  if (!b.accept && b.response.length < 3) throw bad('Say why the dispute is rejected: the person sees your answer.');
  res.json(await withTenant(p.tenantId, async (tx) => {
    const d = await tx.one<any>(`${SELECT} WHERE d.tenant_id = :t AND d.id = $1 FOR UPDATE OF d`, [id]);
    if (!d) throw notFound('Dispute');
    if (d.status !== 'OPEN') throw conflict('This dispute has already been decided or withdrawn.');
    await approverLevel(tx, p, d.employeeId, 'workforce:write');
    if (b.accept) {
      const note = (b.response || `Dispute accepted: ${d.note}`).slice(0, 300);
      await excuseItems(tx, p, req, [{ employeeId: d.employeeId, day: d.day, kind: d.kind }], { reasonCode: b.reasonCode, note, paid: b.paid && d.kind === 'missed' });
    }
    const status = b.accept ? 'ACCEPTED' : 'REJECTED';
    await tx.exec('UPDATE attendance_disputes SET status = $2, response = $3, decided_by = $4, decided_at = now() WHERE tenant_id = :t AND id = $1', [id, status, b.response, p.name]);
    await audit(tx, p, req, { action: b.accept ? 'APPROVE' : 'REJECT', entityType: 'ATTENDANCE_DISPUTE', entityId: id, entityName: `${d.employeeName} ${d.day}`, reason: b.response || undefined, after: { status, kind: d.kind } });
    await notify(tx, await usersOf(tx, [d.employeeId]), { kind: 'INFO', title: b.accept ? 'Your attendance dispute was accepted' : 'Your attendance dispute was not accepted', body: `${d.day}, ${WORDS[d.kind as ExcusableKind]}. ${b.response}`.trim(), data: { screen: 'attendance', id } });
    return dto({ ...d, status, response: b.response, decidedBy: p.name, decidedAt: new Date().toISOString() });
  }));
});

myAttendance.get('/attendance', requires('self:use'), async (req, res) => {
  const p = me(req), q = parse(z.object({ month: month.optional() }), req.query);
  res.json(await withTenant(p.tenantId, async (tx) => {
    const w = await whoAmI(tx, p), m = q.month ?? w.today.slice(0, 7), { from, to } = monthBounds(m);
    const s = await summarize(tx, null, from, to, { teamIds: [], self: w.employeeId });
    const disputes = await tx.q<any>(`${SELECT} WHERE d.tenant_id = :t AND d.employee_id = $1 AND d.day BETWEEN $2::date AND $3::date AND d.status <> 'WITHDRAWN' ORDER BY d.created_at DESC`, [w.employeeId, from, to]);
    return { month: m, today: w.today, days: s.days.map((d) => ({ day: d.day, shift: d.shift, scheduledHours: d.scheduledHours, actualHours: d.actualHours, issues: d.issues, lateMinutes: d.lateMinutes, earlyLeaveMinutes: d.earlyLeaveMinutes,
      punches: d.punches.map((x: any) => ({ clockIn: x.clockIn, clockOut: x.clockOut })), excused: d.excused.map((x) => x.kind) })), disputes: disputes.map(dto) };
  }));
});

myAttendance.post('/attendance/disputes', requires('self:use'), async (req, res) => {
  const p = me(req), b = parse(z.object({ day: z.string().regex(isoDay), kind, note: z.string().trim().min(3, 'Say what happened (at least 3 characters)').max(500) }), req.body);
  res.status(201).json(await withTenant(p.tenantId, async (tx) => {
    const w = await whoAmI(tx, p);
    const day = (await summarize(tx, null, b.day, b.day, { teamIds: [], self: w.employeeId })).days[0];
    if (!day || !(day.issues as string[]).includes(b.kind)) throw conflict(`There is no ${WORDS[b.kind]} on ${b.day} to dispute.`);
    const row = await tx.one<{ id: string }>(`INSERT INTO attendance_disputes (tenant_id, employee_id, day, kind, note) VALUES (:t, $1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`, [w.employeeId, b.day, b.kind, b.note]);
    if (!row) throw conflict('You already have an open dispute about this.');
    await audit(tx, p, req, { action: 'CREATE', entityType: 'ATTENDANCE_DISPUTE', entityId: row.id, entityName: `${w.emp.firstName} ${w.emp.lastName} ${b.day}`, after: b });
    await notify(tx, (await approvalAudience(tx, w.employeeId)).users, { kind: 'INFO', title: 'Attendance dispute', body: `${w.emp.firstName} ${w.emp.lastName}: ${WORDS[b.kind]} on ${b.day}`, data: { screen: 'attendance', id: row.id } });
    return { id: row.id };
  }));
});

myAttendance.post('/attendance/disputes/:id/withdraw', requires('self:use'), async (req, res) => {
  const p = me(req), id = parse(uuid, req.params.id);
  await withTenant(p.tenantId, async (tx) => {
    const w = await whoAmI(tx, p);
    const r = await tx.one(`UPDATE attendance_disputes SET status = 'WITHDRAWN', decided_at = now() WHERE tenant_id = :t AND id = $1 AND employee_id = $2 AND status = 'OPEN' RETURNING id`, [id, w.employeeId]);
    if (!r) throw conflict('Only your own open dispute can be withdrawn.');
    await audit(tx, p, req, { action: 'UPDATE', entityType: 'ATTENDANCE_DISPUTE', entityId: id, entityName: 'withdrawn' });
  });
  res.json({ ok: true });
});
