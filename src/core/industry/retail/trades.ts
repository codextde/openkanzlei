import richtsatz from '../../../data/richtsatz.json' with { type: 'json' }

/** Trades of the official collection that sell goods. */
export const retailTrades = (richtsatz.classes as { name: string }[]).map((c) => c.name).filter((name) => /Einzelhandel|^(Apotheken|Drogerien|Optiker|Uhren)/.test(name))
