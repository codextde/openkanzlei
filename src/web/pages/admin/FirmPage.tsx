import { useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { Button, Card, DropZone, Field, Fields, Form, Page, Select, Spinner, TextInput, toast } from '../../kit/index.ts'

type Settings = Out<'system', 'firmSettings'>
type Profile = Record<string, string | number | null | undefined>

export default function FirmPage() {
  const settings = api.system.firmSettings.use()
  if (!settings.data) return <Spinner />
  return <Editor key={JSON.stringify(settings.data.firm)} settings={settings.data} />
}

function Editor({ settings }: { settings: Settings }) {
  const [firm, setFirm] = useState<Profile>({ ...settings.firm })
  const [error, setError] = useState<{ field?: string; text: string }>()
  const states = api.clients.taxOffices.use()
  const save = api.system.saveFirm.useMutation({ success: 'Gespeichert', onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const text = (key: string, label: string, props: { hint?: string; placeholder?: string } = {}) => (
    <Field label={label} hint={props.hint} error={error?.field === key && error.text}><TextInput value={firm[key] as string} placeholder={props.placeholder} onChange={(v) => setFirm({ ...firm, [key]: v })} /></Field>
  )
  return (
    <Page title="Kanzleidaten" narrow hint="Stehen auf Briefen, Rechnungen und Meldungen" actions={<><Button icon={ExternalLink} href="/api/system/letterhead.pdf">Musterbrief</Button><Button look="primary" type="submit" form="firm" busy={save.isPending}>Speichern</Button></>}>
      <Form id="firm" className="grid gap-4" onSubmit={() => (setError(undefined), save.mutate({ firm: Object.fromEntries(Object.entries(firm).map(([k, v]) => [k, v === '' || v === undefined ? null : v])) }))}>
        <Card title="Name und Anschrift">
          <Fields>
            {text('name', 'Name der Kanzlei')}
            {text('owner', 'Inhaber, Partner')}
            {text('street', 'Straße')}
            <div className="grid grid-cols-[110px_1fr] gap-3">{text('zip', 'PLZ')}{text('city', 'Ort')}</div>
            <Field label="Bundesland"><Select empty="Bitte wählen" value={firm.state as string} onChange={(state) => setFirm({ ...firm, state })} options={(states.data?.states ?? []).map(({ value, label }) => ({ value, label }))} /></Field>
            {text('chamber', 'Kammer')}
          </Fields>
        </Card>
        <Card title="Erreichbar"><Fields>{text('phone', 'Telefon')}{text('email', 'E-Mail')}{text('website', 'Webseite')}{text('privacyContact', 'Datenschutzbeauftragte Person', { hint: 'Name und Kontakt, für das Verarbeitungsverzeichnis.' })}</Fields></Card>
        <Card title="Steuer, Register, Bank">
          <Fields>
            {text('taxNumber', 'Steuernummer')}
            {text('vatId', 'USt-IdNr.')}
            <Field label="Beraternummer" hint="Für den Austausch mit DATEV, falls vorhanden."><TextInput inputMode="numeric" value={firm.consultantNumber ? String(firm.consultantNumber) : ''} onChange={(v) => setFirm({ ...firm, consultantNumber: v.replace(/\D/g, '') ? Number(v.replace(/\D/g, '').slice(0, 7)) : null })} /></Field>
            {text('bank', 'Bank')}
            {text('iban', 'IBAN')}
            {text('bic', 'BIC')}
            {text('registerCourt', 'Registergericht')}
            {text('registerNumber', 'Registernummer')}
          </Fields>
        </Card>
      </Form>
      <Logo logo={settings.logo} />
      <Address url={settings.url} />
    </Page>
  )
}

function Logo({ logo }: { logo: string | null }) {
  const save = api.system.saveLogo.useMutation({ success: 'Gespeichert' })
  const take = async ([file]: File[]) => {
    if (!file) return
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 1_000_000) return toast('Bitte ein PNG oder JPG bis 1 MB.', 'bad')
    const reader = new FileReader()
    reader.onload = () => save.mutate({ logo: reader.result as string })
    reader.readAsDataURL(file)
  }
  return (
    <Card title="Logo für den Briefbogen" actions={logo && <Button size="sm" look="quiet" onClick={() => save.mutate({ logo: null })}>Entfernen</Button>}>
      {logo ? <img src={logo} alt="Logo der Kanzlei" className="max-h-20 max-w-full rounded-md bg-surface p-2 border border-line" /> : <DropZone compact multiple={false} accept="image/png,image/jpeg" busy={save.isPending} onFiles={(f) => void take(f)}>PNG oder JPG hierher ziehen. Ohne Logo steht der Name auf dem Brief.</DropZone>}
    </Card>
  )
}

function Address({ url }: { url: string | null }) {
  const [value, setValue] = useState(url ?? '')
  useEffect(() => setValue(url ?? ''), [url])
  const [error, setError] = useState<string>()
  const save = api.system.saveUrl.useMutation({ success: 'Gespeichert', onError: () => (setError('Bitte die ganze Adresse angeben, zum Beispiel https://portal.kanzlei.de'), true) })
  return (
    <Card title="Adresse dieser Anwendung">
      <Form className="flex flex-wrap items-end gap-2" onSubmit={() => (setError(undefined), save.mutate({ url: value.trim() || null }))}>
        <Field className="flex-1 basis-72" label="So rufen Ihre Mandanten das Portal auf" hint="Links in E-Mails beginnen damit. Ohne sie gibt es keine Links zum Zurücksetzen des Passworts. Passkeys gelten nur unter dieser Adresse: Ändert sich der Name, legt jede Person ihre neu an." error={error}><TextInput value={value} onChange={setValue} placeholder={location.origin} /></Field>
        <Button type="submit" busy={save.isPending} className="mb-6">Übernehmen</Button>
      </Form>
    </Card>
  )
}
