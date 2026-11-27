/**
 * The channels a queue can have, and how many items one person holds at once in a NEW queue when nobody said.
 * Voice and video are one at a time. Chat, messaging and SMS are live text: several conversations at once, from the group's own defaults (2, 3 and 4 until the group says
 * otherwise). Email and work items are worked later: the group's "items at once" (1 = one at a time, which is how staffing has always worked).
 */
export const CHANNELS = ['VOICE', 'VIDEO', 'CHAT', 'MESSAGING', 'SMS', 'EMAIL', 'BACKOFFICE'] as const;
export type QueueChannel = (typeof CHANNELS)[number];
export const DEFAULT_CHAT_CONCURRENCY = 2;
export const DEFAULT_MESSAGING_CONCURRENCY = 3;
export const DEFAULT_SMS_CONCURRENCY = 4;
export const DEFAULT_DEFERRABLE_CONCURRENCY = 1;

export interface GroupCapacity { chatConcurrency?: number | null; messagingConcurrency?: number | null; smsConcurrency?: number | null; deferrableConcurrency?: number | null }

const pick = (v: unknown, fallback: number) => (Number(v) >= 1 ? Number(v) : fallback);

export function defaultConcurrency(channel: string, g?: GroupCapacity | null): number {
  if (channel === 'CHAT') return pick(g?.chatConcurrency, DEFAULT_CHAT_CONCURRENCY);
  if (channel === 'MESSAGING') return pick(g?.messagingConcurrency, DEFAULT_MESSAGING_CONCURRENCY);
  if (channel === 'SMS') return pick(g?.smsConcurrency, DEFAULT_SMS_CONCURRENCY);
  if (channel === 'EMAIL' || channel === 'BACKOFFICE') return pick(g?.deferrableConcurrency, DEFAULT_DEFERRABLE_CONCURRENCY);
  return 1;
}

/** Live text channels: staffed with several conversations at once. */
export const isLiveText = (channel: string) => channel === 'CHAT' || channel === 'MESSAGING' || channel === 'SMS';
/** Worked later, within a turnaround: email and work items. */
export const isDeferrable = (channel: string) => channel === 'EMAIL' || channel === 'BACKOFFICE';
/** Channels a person sees as the same kind of work: a file or phone system may say one word for another inside a family. */
export const channelFamily = (channel: string): 'VOICE' | 'TEXT' | 'EMAIL' | 'BACKOFFICE' => (channel === 'VOICE' || channel === 'VIDEO' ? 'VOICE' : isLiveText(channel) ? 'TEXT' : (channel as 'EMAIL' | 'BACKOFFICE'));
