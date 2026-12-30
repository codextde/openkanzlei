import type { Db } from '../../db.ts'
import type { Client, User } from '../../module.ts'
import { type Address, officeAddress } from '../practice/letters.ts'
import { createLetter, issueLetter, type PostRow } from '../practice/post.ts'

export interface Letter {
  subject: string
  body: string
  channel: PostRow['channel']
}
/** Writes a letter to the tax office (or another address), files the PDF and enters it in the post book. Returns the document. */
export async function sendToOffice(db: Db, client: Client, letter: Letter, user: Pick<User, 'id' | 'name'>, to: Address = officeAddress(client)): Promise<number> {
  const post = db.tx(() => {
    const id = createLetter(db, { clientId: client.id, templateKey: null, subject: letter.subject, body: letter.body, userId: user.id, userName: user.name })
    db.update('postItems', id, { partner: to.name, address: JSON.stringify(to), email: null })
    return db.one<PostRow>('SELECT * FROM postItems WHERE id = ?', [id])!
  })
  return (await issueLetter(db, post, letter.channel, user.id)).documentId
}
