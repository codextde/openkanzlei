/** What Excel, LibreOffice or Google Sheets could run as a formula (CWE-1236), also in full-width letters. */
const formula = /^(?=[=+\-@\t\r\n\uff1d\uff0b\uff0d\uff20])/
/** "-12,50" or "-1.234,56" is an amount, not a formula. */
const amount = /^-\d+([.,]\d+)?$|^-\d{1,3}(\.\d{3})+(,\d+)?$/

export const startsFormula = (text: string): boolean => formula.test(text)
/** Text for a CSV cell: always quoted, never the start of a formula. */
export const csvText = (text: string): string => `"${(amount.test(text) ? text : text.replace(formula, "'")).replace(/"/g, '""')}"`
