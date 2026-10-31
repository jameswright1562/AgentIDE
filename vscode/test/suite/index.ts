import Mocha from 'mocha'
import { join } from 'path'

// Runs the suites named in AGENTIDE_TEST_FILES (comma separated, e.g. "basics,chat").
export function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'bdd', color: false, timeout: 60_000, slow: 3000 })
  for (const name of (process.env.AGENTIDE_TEST_FILES || 'basics').split(',')) mocha.addFile(join(__dirname, `${name.trim()}.test.js`))
  return new Promise((resolve, reject) => mocha.run((failures) => (failures ? reject(new Error(`${failures} test(s) failed`)) : resolve())))
}
