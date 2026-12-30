import { AppError } from '../../../module.ts'
import { type BankKeys, generateKeys, type UserKeys } from './keys.ts'
import { type Access, type Answer, bankKeysRequest, decryptData, type DigestOf, downloadRequest, EbicsError, keyRequest, maxData, noData, openKey, post, readAnswer, readBankKeys, receiptRequest, type Send, type Service, tooMuch, transferRequest, uploadRequest } from './protocol.ts'

export { generateKeys }

/** One access to one bank. `send` is replaced in tests. */
export class EbicsClient {
  constructor(
    readonly access: Access,
    readonly keys: UserKeys,
    readonly bank: BankKeys | null = null,
    readonly send: Send = post,
  ) {}

  async #ask(xml: string): Promise<Answer> {
    return readAnswer(await this.send(this.access.url, xml), this.bank)
  }
  #expect(answer: Answer, ...allowed: string[]): Answer {
    if (!['000000', ...allowed].includes(answer.code)) throw new EbicsError(answer.code, answer.text)
    return answer
  }

  /** Hands over our keys. After an interrupted start the bank already has one of the two and refuses it; that is fine. */
  async sendKeys(): Promise<void> {
    const answers = [await this.#ask(keyRequest(this.access, 'INI', this.keys)), await this.#ask(keyRequest(this.access, 'HIA', this.keys))]
    const refused = answers.filter((a) => a.code !== '000000')
    if (refused.length === 2 || (refused[0] && !['091002', '091003', '091219'].includes(refused[0].code))) this.#expect(refused[0]!)
  }

  async fetchBankKeys(): Promise<BankKeys> {
    const answer = this.#expect(await this.#ask(bankKeysRequest(this.access, this.keys)))
    return readBankKeys(decryptData(answer.data, openKey(answer, this.keys)).toString('utf8'))
  }

  /** Banks differ in what they hash of their own keys, the key or the certificate; the second try decides. */
  async #start(build: (how: DigestOf) => string): Promise<Answer> {
    const answer = await this.#ask(build('key'))
    return answer.code === '091008' && this.bank!.X002.certificate ? this.#ask(build('certificate')) : answer
  }

  /** Fetches waiting data and confirms it only after `keep` has stored it. Null when there is nothing. */
  async download<T>(service: Service, keep: (data: Uint8Array) => T | Promise<T>, range?: { from: string; to: string }): Promise<T | null> {
    const first = this.#expect(await this.#start((how) => downloadRequest(this.access, this.keys, this.bank!, service, how, range)), noData)
    if (first.code === noData) return null
    const parts = [first.data]
    let size = first.data.length
    for (let n = 2, answer = first; !answer.last && n <= 10_000; n++) {
      answer = this.#expect(await this.#ask(transferRequest(this.access, this.keys, first.transactionId, n, n === first.segments)))
      parts.push(answer.data)
      if ((size += answer.data.length) > maxData) throw new AppError(tooMuch)
    }
    let result: T
    try {
      result = await keep(decryptData(joined(parts), openKey(first, this.keys)))
    } catch (error) {
      await this.#ask(receiptRequest(this.access, this.keys, first.transactionId, 1)).catch(() => {})
      throw error
    }
    this.#expect(await this.#ask(receiptRequest(this.access, this.keys, first.transactionId, 0)), '011000')
    return result
  }

  /** Sends an order; returns its number at the bank. */
  async upload(service: Service, xml: string, release: boolean): Promise<string> {
    let order = uploadRequest(this.access, this.keys, this.bank!, service, 'key', xml, release)
    const start = this.#expect(await this.#start((how) => (order = uploadRequest(this.access, this.keys, this.bank!, service, how, xml, release)).first))
    let last = start
    for (const [i, data] of order.segments.entries()) last = this.#expect(await this.#ask(transferRequest(this.access, this.keys, start.transactionId, i + 1, i === order.segments.length - 1, data)))
    return last.orderId || start.orderId
  }
}

/** Some banks cut one base64 text, others encode every segment by itself. */
const joined = (parts: string[]) => (parts.slice(0, -1).every((p) => p.length % 4 === 0) ? Buffer.concat(parts.map((p) => Buffer.from(p, 'base64'))).toString('base64') : parts.join(''))
