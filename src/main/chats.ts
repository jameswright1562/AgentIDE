// Chat history on disk, one JSON file per project folder (in the app's data folder).
import { app } from 'electron'
import { createHash } from 'crypto'
import { promises as fsp } from 'fs'
import { join } from 'path'

const dir = () => join(app.getPath('userData'), 'chats')
const file = (key: string) => join(dir(), createHash('sha1').update(key).digest('hex').slice(0, 16) + '.json')

export async function load(key: string): Promise<unknown> {
  try {
    return JSON.parse(await fsp.readFile(file(key), 'utf8'))
  } catch {
    return null
  }
}

export async function save(key: string, data: unknown): Promise<void> {
  await fsp.mkdir(dir(), { recursive: true })
  const target = file(key)
  // write then rename, so a crash mid-write never leaves a half-written file
  await fsp.writeFile(target + '.tmp', JSON.stringify(data))
  await fsp.rename(target + '.tmp', target)
}
