import { z } from 'zod'

type Issue = Parameters<NonNullable<NonNullable<Parameters<typeof z.config>[0]>['customError']>>[0]

/** What a person reads when a value does not pass. A schema with its own sentence keeps it. Limits of numbers stay out: they may be cents or hundredths. */
export function inGerman(issue: Issue): string {
  const missing = issue.input === undefined || issue.input === null || Number.isNaN(issue.input)
  switch (issue.code) {
    case 'invalid_type':
      return missing ? 'Eine Angabe fehlt.' : issue.expected === 'int' ? 'Eine Zahl muss ganz sein.' : 'Eine Angabe hat die falsche Form.'
    case 'too_small':
      if (issue.origin === 'string') return Number(issue.minimum) <= 1 ? 'Eine Angabe fehlt.' : `Ein Text ist zu kurz, mindestens ${issue.minimum} Zeichen.`
      return issue.origin === 'array' ? 'Es fehlt mindestens ein Eintrag.' : 'Eine Zahl ist zu klein.'
    case 'too_big':
      if (issue.origin === 'string') return `Ein Text ist zu lang, höchstens ${issue.maximum} Zeichen.`
      return issue.origin === 'array' ? `Zu viele Einträge, höchstens ${issue.maximum}.` : 'Eine Zahl ist zu groß.'
    case 'invalid_format':
      return issue.format === 'email' ? 'Das ist keine gültige E-Mail-Adresse.' : 'Eine Angabe hat die falsche Form.'
    case 'invalid_value':
      return missing ? 'Eine Angabe fehlt.' : 'Eine Auswahl gibt es nicht.'
    default:
      return missing ? 'Eine Angabe fehlt.' : 'Eine Angabe passt nicht.'
  }
}
z.config({ customError: inGerman })
