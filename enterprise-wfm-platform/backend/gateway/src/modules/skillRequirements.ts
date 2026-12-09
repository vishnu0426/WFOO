/**
 * Requirement per skill. The staffing engine pools a group's queues, so the group has one requirement per interval. When the group's queues
 * need different skills, that requirement is split between the skills by their share of the interval's workload (volume x handle time), so
 * the parts always add up to the pooled requirement. The scheduler then checks coverage skill by skill instead of as one headcount.
 */
import type { Tx } from '../db.ts';
import { versionRows } from './forecast/service.ts';
import { MAX_SKILLS, splitBySkill } from './skillSplit.ts';
import { distinctNeeds, needName, type Need } from './queueNeeds.ts';
export { MAX_SKILLS, splitBySkill };

const SPD = 96;

export interface SkillWork { skills: { id: string; name: string; work: number[]; needs: Need[]; any?: boolean }[] }

/**
 * The workload of each kind of work per slot over `days`, from the forecast the schedule is built on. A kind of work is a set of needs (skills at minimum levels): queues with the same
 * needs are one kind. Null unless two to MAX_SKILLS kinds carry work.
 */
export async function loadSkillWork(tx: Tx, groupId: string, forecastVersionId: string, days: string[]): Promise<SkillWork | null> {
  const rows0 = await tx.q<{ queueId: string; skillId: string; name: string; minProficiency: number; skillMatch: string }>(
    `SELECT qs.queue_id, qs.skill_id, s.name, qs.min_proficiency, q.skill_match FROM queue_skills qs JOIN skills s ON s.id = qs.skill_id JOIN queues q ON q.id = qs.queue_id
      WHERE q.tenant_id = :t AND q.wfm_group_id = $1`, [groupId]);
  const names = new Map(rows0.map((r) => [r.skillId, r.name]));
  const byQueue = new Map<string, Need[]>();
  for (const r of rows0) (byQueue.get(r.queueId) ?? byQueue.set(r.queueId, []).get(r.queueId)!).push({ skillId: r.skillId, minProficiency: r.minProficiency });
  const kinds = distinctNeeds([...byQueue].map(([queueId, needs]) => ({ queueId, needs, any: rows0.some((r) => r.queueId === queueId && r.skillMatch === 'ANY') })));
  if (kinds.length < 2) return null;
  const kindOf = new Map<string, (typeof kinds)[number]>();
  for (const k of kinds) for (const id of k.queueIds) kindOf.set(id, k);
  const rows = await versionRows(tx, forecastVersionId, { from: days[0], to: days[days.length - 1] });
  const di = new Map(days.map((d, i) => [d, i]));
  const by = new Map<string, { id: string; name: string; work: number[]; needs: Need[]; any?: boolean }>();
  for (const r of rows) {
    const k = kindOf.get(r.queueId), i = di.get(r.day);
    if (!k || i === undefined) continue;
    const s = by.get(k.key) ?? { id: k.key, name: needName(k.needs, (id) => names.get(id) ?? 'Skill', k.any), work: new Array(days.length * SPD).fill(0), needs: k.needs, any: k.any };
    s.work[i * SPD + r.slot] += r.vol * r.aht;
    by.set(k.key, s);
  }
  const skills = [...by.values()].filter((s) => s.work.some((v) => v > 0));
  return skills.length >= 2 && skills.length <= MAX_SKILLS ? { skills } : null;
}
