import type { PackId } from '~/core/industry/types.ts'

/** Address of a tab of a pack. */
export const branch = (clientId: number, pack: PackId, tab?: string): string => `/m/${clientId}/branche?${new URLSearchParams({ paket: pack, ...(tab ? { ansicht: tab } : {}) })}`
