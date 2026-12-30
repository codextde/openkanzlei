/** The order of the list goes along to the review screen, so "next" means the next line. */
const key = (clientId: number) => `documents:${clientId}`
export const setQueue = (clientId: number, ids: number[]) => sessionStorage.setItem(key(clientId), JSON.stringify(ids))
export const getQueue = (clientId: number): number[] => JSON.parse(sessionStorage.getItem(key(clientId)) ?? '[]') as number[]
