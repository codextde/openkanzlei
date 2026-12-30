// bun run demo [folder]: a fresh data folder with an invented firm. Sign in as demo@openkanzlei.example / demo-openkanzlei.
import { rmSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { migrate } from '../src/server/app.ts'
import { Db } from '../src/server/db.ts'
import { seedDemo } from '../src/server/demo.ts'
import { modules } from '../src/server/modules/index.ts'

const dir = resolve(process.argv[2] ?? './data-demo')
if (!basename(dir).startsWith('data-')) throw new Error('Der Ordner muss mit data- beginnen, er wird vorher geleert.')
rmSync(dir, { recursive: true, force: true })
const db = new Db(dir)
migrate(db, modules)
const start = performance.now()
try {
  await seedDemo(db, modules)
} catch (error) {
  // The reason once more at the end, where a cut-off log still shows it.
  console.error(error)
  console.error(`Die Demo ist nicht fertig geworden. ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
db.close()
console.log(`Demo in ${dir} (${Math.round(performance.now() - start)} ms). Start: DATA_DIR=${dir} bun run start`)
