/**
 * Publishing a schedule replaces only the days it covers. A live schedule that overlaps is archived as it was, and whatever it held outside those days stays live as a copy
 * trimmed to the days before and the days after, so no week (past or future) is left without a published schedule.
 */
import type { Tx } from '../db.ts';

export interface LiveSpan { id: string; name: string; periodStart: string; periodEnd: string; publishThrough: string | null }
export interface Kept { from: string; to: string; publishThrough: string | null }

const shift = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** The parts of a live schedule that stay live when `from`..`to` is published over it. A part nobody was ever shown (after publishThrough) is not kept as published. */
export function keptParts(old: LiveSpan, from: string, to: string): Kept[] {
  const parts: [string, string][] = [];
  if (old.periodStart < from) parts.push([old.periodStart, shift(from, -1)]);
  if (old.periodEnd > to) parts.push([shift(to, 1), old.periodEnd]);
  return parts
    .filter(([a]) => !old.publishThrough || old.publishThrough >= a)
    .map(([a, z]) => ({ from: a, to: z, publishThrough: old.publishThrough && old.publishThrough < z ? old.publishThrough : null }));
}

/** The columns a row can be copied with: everything but those the database works out itself (org_id). Read from the database, so a column added later is copied too. */
async function copyable(tx: Tx, table: string): Promise<string> {
  const cols = await tx.q<{ c: string }>(`SELECT quote_ident(column_name) AS c FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND is_generated = 'NEVER' ORDER BY ordinal_position`, [table]);
  return cols.map((x) => x.c).join(', ');
}

/** Archives the live schedules of this group and kind that overlap `from`..`to`, keeping their other days live. `exceptId` is the schedule being published. */
export async function replaceLive(tx: Tx, a: { groupId: string; exceptId: string; kind: string; from: string; to: string }): Promise<string[]> {
  const old = await tx.q<LiveSpan>(
    `SELECT id, name, period_start::text AS period_start, period_end::text AS period_end, publish_through::text AS publish_through FROM schedule_versions
      WHERE tenant_id = :t AND wfm_group_id = $1 AND status = 'PUBLISHED' AND id <> $2 AND kind = $3 AND period_start <= $5::date AND period_end >= $4::date`,
    [a.groupId, a.exceptId, a.kind, a.from, a.to]);
  const kept: string[] = [];
  if (!old.length) return kept;
  const versionCols = await copyable(tx, 'schedule_versions'), shiftCols = await copyable(tx, 'schedule_shifts');
  for (const v of old) {
    for (const k of keptParts(v, a.from, a.to)) {
      const name = `${v.name.replace(/ \(kept .*\)$/, '')} (kept ${k.from} to ${k.to})`;
      const seq = (await tx.one<{ n: number }>('SELECT coalesce(max(seq), 0) + 1 AS n FROM schedule_versions WHERE tenant_id = :t AND wfm_group_id = $1', [a.groupId]))!.n;
      // every column as it was (status, who published it, settings, approval), with only the identity and the days changed
      const made = (await tx.one<{ id: string }>(
        `INSERT INTO schedule_versions (${versionCols}) SELECT ${versionCols} FROM (SELECT (jsonb_populate_record(v, jsonb_build_object('id', gen_random_uuid(), 'seq', $2::int, 'name', $3::text, 'period_start', $4::date, 'period_end', $5::date, 'publish_through', $6::date))).*
           FROM schedule_versions v WHERE v.tenant_id = :t AND v.id = $1) c RETURNING id`,
        [v.id, seq, name, k.from, k.to, k.publishThrough]))!;
      await tx.exec(
        `INSERT INTO schedule_shifts (${shiftCols}) SELECT ${shiftCols} FROM (SELECT (jsonb_populate_record(s, jsonb_build_object('id', gen_random_uuid(), 'version_id', $2::uuid))).*
           FROM schedule_shifts s WHERE s.tenant_id = :t AND s.version_id = $1 AND s.day >= $3::date AND s.day <= $4::date) c`,
        [v.id, made.id, k.from, k.to]);
      kept.push(name);
    }
    await tx.exec(`UPDATE schedule_versions SET status = 'ARCHIVED' WHERE tenant_id = :t AND id = $1`, [v.id]);
  }
  return kept;
}
