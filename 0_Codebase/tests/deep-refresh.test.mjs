import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const root = await mkdtemp(path.join(tmpdir(), 'image-sorter-check-'))
process.env.XDG_DATA_HOME = root
process.env.LOCALAPPDATA = root
const { startImageIndexScan, getImageIndexStatus } = await import('../lib/image-index.ts')
await mkdir(path.join(root, 'A'))
await mkdir(path.join(root, 'B'))
await writeFile(path.join(root, 'A', 'one.jpg'), 'first image')
await writeFile(path.join(root, 'A', 'two.jpg'), 'first image')
await writeFile(path.join(root, 'B', 'other.jpg'), 'another image')
async function records(folders) {
  const result = []
  for (const folder of folders) for (const name of folder === 'A' ? ['one.jpg', 'two.jpg'] : ['other.jpg']) {
    const file = path.join(root, folder, name)
    const info = await stat(file)
    result.push({ path: file, scope: 'destination', id: `${folder}/${name}`, name, size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs })
  }
  return result
}
async function waitReady() {
  for (let i = 0; i < 1000; i++) {
    const status = getImageIndexStatus()
    if (status.status === 'ready') return status
    if (status.status === 'error') throw new Error(status.error)
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error('Scan timed out')
}
startImageIndexScan(() => records(['A', 'B']), '.', true, 'destination')
await waitReady()
const db = new DatabaseSync(path.join(root, 'ImageSorter', 'image-index.sqlite'))
db.prepare("UPDATE image_fingerprints SET sha256 = 'invalid-A' WHERE id = 'A/one.jpg'").run()
db.prepare("UPDATE image_fingerprints SET sha256 = 'untouched-B' WHERE id = 'B/other.jpg'").run()
startImageIndexScan(() => records(['A']), 'A', true, 'destination', '', () => 2, true)
const status = await waitReady()
assert.equal(status.total, 2)
assert.equal(status.processed, 2)
assert.equal(status.failed, 0)
assert.equal(status.renamed, 2)
assert.notEqual(db.prepare("SELECT sha256 FROM image_fingerprints WHERE id = 'A/one.jpg'").get().sha256, 'invalid-A')
assert.equal(db.prepare("SELECT sha256 FROM image_fingerprints WHERE id = 'B/other.jpg'").get().sha256, 'untouched-B')
assert.equal(db.prepare("SELECT COUNT(DISTINCT sha256) AS hashes FROM image_fingerprints WHERE id LIKE 'A/%'").get().hashes, 1)
db.close()
console.log('Deep refresh rehashed the selected files, preserved the other folder, and reported finalization.')
