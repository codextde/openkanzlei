import type { StateProfile } from './state.ts'

/** Does the number begin like one of these? */
export const under = (starts: readonly string[], nr: string): boolean => starts.some((s) => nr.startsWith(s))
export type Side = keyof StateProfile['classes']
/** The digits of the classes differ between the states, what they hold does not. */
export const isA = (profile: Pick<StateProfile, 'classes'>, side: Side, nr: string): boolean => under(profile.classes[side], nr)
