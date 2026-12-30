/** The BZSt refuses these strings in any element (handbook CbCR 1.7 no. 2.1). */
export const badText = (values: (string | null | undefined)[]): string[] => (values.some((v) => v && /--|\/\*|&#/.test(v)) ? ['zwei Minuszeichen hintereinander, „/*“ und „&#“ sind in Texten nicht erlaubt'] : [])
export const wholeEuro = (cents: number): number => Math.round(cents / 100) || 0
export const isBzNumber = (text: string): boolean => /^[A-Z]{2}[0-9]{9}$/.test(text)
