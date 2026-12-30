// bun run dev: API with reload on 4100, web app on 4101.
const env = { ...process.env, DATA_DIR: process.env.DATA_DIR ?? './data-dev' }
const run = (cmd: string[]) => Bun.spawn(cmd, { env, stdout: 'inherit', stderr: 'inherit' })
const children = [run(['bun', '--watch', 'src/server/main.ts']), run(['bunx', 'vite'])]
process.on('SIGINT', () => children.forEach((c) => c.kill()))
await Promise.race(children.map((c) => c.exited))
children.forEach((c) => c.kill())
export {}
