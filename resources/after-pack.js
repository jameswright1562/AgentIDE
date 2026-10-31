// electron-builder leaves every *.d.ts out of node_modules, but TypeScript needs its own lib.*.d.ts files
// (the types for Array, Promise, the DOM…) next to tsserver.js, or it reports errors for the basics.
// Copy them back into the unpacked copy before the app is signed.
const { cpSync, mkdirSync, readdirSync } = require('fs')
const { join } = require('path')

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  const from = join(context.packager.projectDir, 'node_modules/typescript-js/lib')
  const app = `${context.packager.appInfo.productFilename}.app`
  const to = join(context.appOutDir, app, 'Contents/Resources/app.asar.unpacked/node_modules/typescript-js/lib')
  mkdirSync(to, { recursive: true })
  for (const file of readdirSync(from)) if (file.endsWith('.d.ts')) cpSync(join(from, file), join(to, file))
}
