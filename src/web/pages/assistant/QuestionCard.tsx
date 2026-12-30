import { useState } from 'react'
import { useLocation } from 'wouter'
import { api } from '../../api.ts'
import { useClient, useMe } from '../../context.tsx'
import { Button, Card, Form, TextInput } from '../../kit/index.ts'

/** For clients whose firm has allowed questions; nothing at all otherwise. */
export function QuestionCard() {
  const client = useClient()
  const outside = useMe().kind === 'client'
  const [, go] = useLocation()
  const [text, setText] = useState('')
  const { data: state } = api.assistant.state.use(outside ? { clientId: client.id } : false)
  if (!state || state.chat !== null) return null
  return (
    <Card title="Fragen zu Ihren Zahlen">
      <Form className="flex gap-2" onSubmit={() => text.trim() && go(`/fragen?frage=${encodeURIComponent(text.trim())}`)}>
        <TextInput aria-label="Frage" value={text} onChange={setText} placeholder="Wie hoch war mein Umsatz im November?" />
        <Button type="submit" disabled={!text.trim()}>Fragen</Button>
      </Form>
    </Card>
  )
}
