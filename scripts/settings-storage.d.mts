export class SettingsConflictError extends Error {
  constructor(message?: string);
}
export function readSettingsJson<T extends object = Record<string, unknown>>(file: string): T | null;
export function updateSettingsJson<T extends object = Record<string, unknown>>(file: string, update: (current: T | null) => T | null | undefined): void;
