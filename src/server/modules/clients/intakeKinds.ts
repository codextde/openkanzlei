export const personRoles = { owner: 'Inhaber', managing: 'Geschäftsführung', shareholder: 'Gesellschafter', other: 'Andere Person' } as const
export const idKinds = { idcard: 'Personalausweis', passport: 'Reisepass', permit: 'Aufenthaltstitel' } as const
export const fileKinds = { trade: 'Gewerbeanmeldung', contract: 'Gesellschaftsvertrag', register: 'Registerauszug', id: 'Ausweis', assessment: 'Letzter Steuerbescheid', other: 'Sonstiges' } as const
export type FileKind = keyof typeof fileKinds
