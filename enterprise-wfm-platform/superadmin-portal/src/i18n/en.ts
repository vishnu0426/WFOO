/** Every English text of the Super Admin portal: what the extraction script moved out of the screens (en.generated.json: s.<File>.<words>) and a few shared keys. */
import generated from './en.generated.json';

const hand = { 'lang.label': 'Language', 'lang.orgChoice': 'Browser default' } as const;
export const en: Record<string, string> = { ...(generated as Record<string, string>), ...hand };
export type Key = string;
