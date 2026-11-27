/** Every English text of the employee portal: what the extraction script moved out of the screens (en.generated.json: p.<File>.<words>) and a few shared keys. */
import generated from './en.generated.json';

const hand = { 'lang.label': 'Language', 'lang.orgChoice': "Organisation's choice" } as const;
export const en: Record<string, string> = { ...(generated as Record<string, string>), ...hand };
export type Key = string;
