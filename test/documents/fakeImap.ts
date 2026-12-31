import { createServer, type Server } from 'node:net'

/** Takes commands apart the way a mailbox does, with texts that travel as literals; `answer` gives what goes back. */
export const imapServer = (answer: (tag: string, command: string) => (string | Buffer)[]): Server =>
  createServer((socket) => {
    let data = Buffer.alloc(0)
    let line = ''
    let need = 0
    socket.on('error', () => {})
    socket.write('* OK bereit\r\n')
    socket.on('data', (chunk: Buffer) => {
      data = Buffer.concat([data, chunk])
      for (;;) {
        if (need > 0) {
          if (data.length < need) return
          line += JSON.stringify(data.subarray(0, need).toString('utf8'))
          data = data.subarray(need)
          need = 0
        }
        const end = data.indexOf('\r\n')
        if (end < 0) return
        line += data.subarray(0, end).toString('utf8')
        data = data.subarray(end + 2)
        const literal = /\{(\d+)\}$/.exec(line)
        if (literal) {
          line = line.slice(0, literal.index)
          need = Number(literal[1])
          socket.write('+ weiter\r\n')
          continue
        }
        const [tag, ...rest] = line.split(' ')
        line = ''
        for (const part of answer(tag!, rest.join(' '))) socket.write(part)
      }
    })
  })
