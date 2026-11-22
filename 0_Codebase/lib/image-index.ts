import { createHash } from 'node:crypto'
import { chmodSync, createReadStream, mkdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'

export type IndexedImage = {
  path: string
  scope: 'sandbox' | 'staged' | 'destination'
  id: string
  name: string
  size: number
  mtimeMs: number
  ctimeMs: number
  sha256: string | null
  differenceHash: string | null
  fingerprintError: boolean
}

export type DiscoveredImage = Omit<IndexedImage, 'sha256' | 'differenceHash' | 'fingerprintError'>
export type IndexStatus = {
  status: 'scanning' | 'paused' | 'ready' | 'error'
  processed: number
  total: number
  failed: number
  percent: number
  scopeCounts: { sandbox: number; staged: number; destination: number }
  pauseRequested?: boolean
  error?: string
}

export type IndexedDuplicate = { image: IndexedImage; distance: number }

const HASH_VERSION = 1
const MATCH_THRESHOLD = 8
const CHUNK_COLUMNS = Array.from({ length: 9 }, (_, index) => `chunk_${index}`)
const SCAN_INTERVAL_MS = 15_000
const HASH_BATCH_SIZE = 24
const HASH_CONCURRENCY = 4

type FingerprintedImage = { sha256: string; differenceHash: string; chunks: string[] }
type IndexRuntime = { database?: DatabaseSync; scanPromise?: Promise<void>; lastScanAt: number; pauseRequested: boolean }
type GlobalWithImageIndex = typeof globalThis & { __imageSorterIndexRuntime?: IndexRuntime }

function getRuntime() {
  const root = globalThis as GlobalWithImageIndex
  if (!root.__imageSorterIndexRuntime) root.__imageSorterIndexRuntime = { lastScanAt: 0, pauseRequested: false }
  return root.__imageSorterIndexRuntime
}

function databasePath() {
  const base = process.platform === 'win32'
    ? process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
    : process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share')
  return path.join(base, 'ImageSorter', 'image-index.sqlite')
}

function getDatabase() {
  const runtime = getRuntime()
  if (runtime.database) return runtime.database

  const filename = databasePath()
  const directory = path.dirname(filename)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const database = new DatabaseSync(filename)
  database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;')
  database.exec(`
    CREATE TABLE IF NOT EXISTS image_fingerprints (
      path TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      size INTEGER NOT NULL,
      mtime_ms REAL NOT NULL,
      ctime_ms REAL NOT NULL,
      sha256 TEXT,
      difference_hash TEXT,
      ${CHUNK_COLUMNS.map((column) => `${column} TEXT`).join(',\n      ')},
      hash_version INTEGER NOT NULL DEFAULT 0,
      fingerprint_error INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS image_fingerprints_scope_sort
      ON image_fingerprints(scope, mtime_ms, name);
    CREATE INDEX IF NOT EXISTS image_fingerprints_sha256
      ON image_fingerprints(sha256);
    ${CHUNK_COLUMNS.map((column, index) => `CREATE INDEX IF NOT EXISTS image_fingerprints_${column} ON image_fingerprints(${column});`).join('\n    ')}
    CREATE TABLE IF NOT EXISTS image_index_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)
  try {
    chmodSync(filename, 0o600)
  } catch {
    // Windows ACLs govern access; chmod is best-effort there.
  }
  runtime.database = database
  return database
}

function runTransaction<T>(database: DatabaseSync, operation: () => T) {
  database.exec('BEGIN IMMEDIATE')
  try {
    const result = operation()
    database.exec('COMMIT')
    return result
  } catch (error) {
    try {
      database.exec('ROLLBACK')
    } catch {
      // Preserve the original transaction error.
    }
    throw error
  }
}

function readStatus(): IndexStatus | undefined {
  const row = getDatabase().prepare('SELECT value FROM image_index_meta WHERE key = ?').get('status') as { value: string } | undefined
  if (!row) return undefined
  try {
    return JSON.parse(row.value) as IndexStatus
  } catch {
    return undefined
  }
}

function saveStatus(status: IndexStatus) {
  getDatabase().prepare(`
    INSERT INTO image_index_meta (key, value) VALUES ('status', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(JSON.stringify(status))
}

function getIndexCounts() {
  const database = getDatabase()
  const totals = database.prepare(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN hash_version = ? THEN 1 ELSE 0 END) AS processed,
      SUM(CASE WHEN fingerprint_error = 1 THEN 1 ELSE 0 END) AS failed
    FROM image_fingerprints
  `).get(HASH_VERSION) as { total: number; processed: number | null; failed: number | null }
  const scopes = database.prepare('SELECT scope, COUNT(*) AS count FROM image_fingerprints GROUP BY scope').all() as { scope: IndexedImage['scope']; count: number }[]
  const scopeCounts = {
    sandbox: scopes.find((row) => row.scope === 'sandbox')?.count ?? 0,
    staged: scopes.find((row) => row.scope === 'staged')?.count ?? 0,
    destination: scopes.find((row) => row.scope === 'destination')?.count ?? 0,
  }
  return { total: totals.total, processed: totals.processed ?? 0, failed: totals.failed ?? 0, scopeCounts }
}

function makeStatus(status: IndexStatus['status'], total: number, processed: number, failed: number, error?: string, scopeCounts = getIndexCounts().scopeCounts): IndexStatus {
  return {
    status,
    total,
    processed,
    failed,
    scopeCounts,
    percent: total ? Math.round((processed / total) * 100) : status === 'ready' ? 100 : 0,
    ...(status === 'scanning' && getRuntime().pauseRequested ? { pauseRequested: true } : {}),
    ...(error ? { error } : {}),
  }
}

export function getImageIndexStatus() {
  return readStatus() ?? makeStatus('scanning', 0, 0, 0)
}

export function clearImageIndexForRebuild() {
  const runtime = getRuntime()
  if (runtime.scanPromise) return false
  const database = getDatabase()
  runTransaction(database, () => {
    database.exec('DELETE FROM image_fingerprints; DELETE FROM image_index_meta;')
  })
  runtime.lastScanAt = 0
  runtime.pauseRequested = false
  saveStatus(makeStatus('scanning', 0, 0, 0))
  return true
}

export function requestImageIndexPause() {
  const runtime = getRuntime()
  const status = readStatus()
  if (!runtime.scanPromise || status?.status !== 'scanning') return false
  runtime.pauseRequested = true
  saveStatus({ ...status, pauseRequested: true })
  return true
}

function chunksFromHash(hash: string) {
  const chunks: string[] = []
  let start = 0
  for (let index = 0; index < 9; index++) {
    const length = index < 1 ? 8 : 7
    chunks.push(hash.slice(start, start + length))
    start += length
  }
  return chunks
}

function hammingDistance(first: string, second: string) {
  let distance = 0
  for (let index = 0; index < first.length; index++) if (first[index] !== second[index]) distance++
  return distance
}

function mapIndexedRow(row: Record<string, unknown>): IndexedImage {
  return {
    path: String(row.path),
    scope: row.scope as IndexedImage['scope'],
    id: String(row.id),
    name: String(row.name),
    size: Number(row.size),
    mtimeMs: Number(row.mtime_ms),
    ctimeMs: Number(row.ctime_ms),
    sha256: typeof row.sha256 === 'string' ? row.sha256 : null,
    differenceHash: typeof row.difference_hash === 'string' ? row.difference_hash : null,
    fingerprintError: Number(row.fingerprint_error) === 1,
  }
}

const imageColumns = 'path, scope, id, name, size, mtime_ms, ctime_ms, sha256, difference_hash, fingerprint_error'

export function listIndexedImages(scope: IndexedImage['scope'], limit: number) {
  const rows = getDatabase().prepare(`
    SELECT ${imageColumns} FROM image_fingerprints
    WHERE scope = ?
    ORDER BY mtime_ms ASC, name COLLATE NOCASE ASC
    LIMIT ?
  `).all(scope, limit) as Record<string, unknown>[]
  return rows.map(mapIndexedRow)
}

export function listFailedIndexedImages() {
  const rows = getDatabase().prepare(`
    SELECT path, scope, id, name FROM image_fingerprints
    WHERE fingerprint_error = 1
    ORDER BY scope, name COLLATE NOCASE ASC
  `).all() as { path: string; scope: IndexedImage['scope']; id: string; name: string }[]
  return rows
}

export function countIndexedImages() {
  const rows = getDatabase().prepare(`
    SELECT scope, COUNT(*) AS count FROM image_fingerprints GROUP BY scope
  `).all() as { scope: IndexedImage['scope']; count: number }[]
  return {
    sandbox: rows.find((row) => row.scope === 'sandbox')?.count ?? 0,
    staged: rows.find((row) => row.scope === 'staged')?.count ?? 0,
    destination: rows.find((row) => row.scope === 'destination')?.count ?? 0,
  }
}

export function findIndexedDuplicate(currentPath: string, threshold = MATCH_THRESHOLD): IndexedDuplicate | undefined {
  const database = getDatabase()
  const currentRow = database.prepare(`SELECT ${imageColumns} FROM image_fingerprints WHERE path = ?`).get(currentPath) as Record<string, unknown> | undefined
  if (!currentRow) return undefined
  const current = mapIndexedRow(currentRow)
  if (!current.sha256 || !current.differenceHash) return undefined
  const order = `ORDER BY CASE scope WHEN 'sandbox' THEN 0 WHEN 'staged' THEN 1 ELSE 2 END, mtime_ms ASC, name COLLATE NOCASE ASC`
  const exact = database.prepare(`
    SELECT ${imageColumns} FROM image_fingerprints
    WHERE sha256 = ? AND path <> ? AND fingerprint_error = 0
    ${order}
    LIMIT 1
  `).get(current.sha256, currentPath) as Record<string, unknown> | undefined
  if (exact) return { image: mapIndexedRow(exact), distance: 0 }

  const chunks = chunksFromHash(current.differenceHash)
  const matchingChunks = CHUNK_COLUMNS.map((column) => `${column} = ?`).join(' OR ')
  const possible = database.prepare(`
    SELECT ${imageColumns} FROM image_fingerprints
    WHERE path <> ? AND fingerprint_error = 0 AND (${matchingChunks})
    ${order}
  `).all(currentPath, ...chunks) as Record<string, unknown>[]

  let closest: IndexedDuplicate | undefined
  for (const row of possible) {
    const image = mapIndexedRow(row)
    if (!image.differenceHash) continue
    const distance = hammingDistance(current.differenceHash, image.differenceHash)
    if (distance <= threshold && (!closest || distance < closest.distance)) closest = { image, distance }
  }
  return closest
}

async function fingerprintImage(image: IndexedImage): Promise<FingerprintedImage> {
  const source = createReadStream(image.path)
  const sha256 = createHash('sha256')
  const imageProcessor = sharp({ animated: false })
    .rotate()
    .greyscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
  source.on('data', (chunk) => { sha256.update(chunk) })
  source.pipe(imageProcessor)
  const pixels = await imageProcessor.toBuffer()

  let differenceHash = ''
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) differenceHash += pixels[y * 9 + x] > pixels[y * 9 + x + 1] ? '1' : '0'
  }

  return { sha256: sha256.digest('hex'), differenceHash, chunks: chunksFromHash(differenceHash) }
}

function upsertDiscoveredImages(files: DiscoveredImage[]) {
  const database = getDatabase()
  const upsert = database.prepare(`
    INSERT INTO image_fingerprints (path, scope, id, name, size, mtime_ms, ctime_ms)
    VALUES (@path, @scope, @id, @name, @size, @mtimeMs, @ctimeMs)
    ON CONFLICT(path) DO UPDATE SET
      scope = excluded.scope,
      id = excluded.id,
      name = excluded.name,
      size = excluded.size,
      mtime_ms = excluded.mtime_ms,
      ctime_ms = excluded.ctime_ms,
      sha256 = CASE WHEN image_fingerprints.size <> excluded.size OR image_fingerprints.mtime_ms <> excluded.mtime_ms OR image_fingerprints.ctime_ms <> excluded.ctime_ms OR image_fingerprints.hash_version <> ${HASH_VERSION} THEN NULL ELSE image_fingerprints.sha256 END,
      difference_hash = CASE WHEN image_fingerprints.size <> excluded.size OR image_fingerprints.mtime_ms <> excluded.mtime_ms OR image_fingerprints.ctime_ms <> excluded.ctime_ms OR image_fingerprints.hash_version <> ${HASH_VERSION} THEN NULL ELSE image_fingerprints.difference_hash END,
      ${CHUNK_COLUMNS.map((column) => `${column} = CASE WHEN image_fingerprints.size <> excluded.size OR image_fingerprints.mtime_ms <> excluded.mtime_ms OR image_fingerprints.ctime_ms <> excluded.ctime_ms OR image_fingerprints.hash_version <> ${HASH_VERSION} THEN NULL ELSE image_fingerprints.${column} END`).join(',\n      ')},
      hash_version = CASE WHEN image_fingerprints.size <> excluded.size OR image_fingerprints.mtime_ms <> excluded.mtime_ms OR image_fingerprints.ctime_ms <> excluded.ctime_ms OR image_fingerprints.hash_version <> ${HASH_VERSION} THEN 0 ELSE image_fingerprints.hash_version END,
      fingerprint_error = CASE WHEN image_fingerprints.size <> excluded.size OR image_fingerprints.mtime_ms <> excluded.mtime_ms OR image_fingerprints.ctime_ms <> excluded.ctime_ms OR image_fingerprints.hash_version <> ${HASH_VERSION} THEN 0 ELSE image_fingerprints.fingerprint_error END
  `)
  const remove = database.prepare('DELETE FROM image_fingerprints WHERE path = ?')
  const existing = database.prepare('SELECT path, size, mtime_ms, ctime_ms, hash_version FROM image_fingerprints').all() as { path: string; size: number; mtime_ms: number; ctime_ms: number; hash_version: number }[]
  const byPath = new Map(existing.map((row) => [row.path, row]))
  const incomingPaths = new Set(files.map((file) => file.path))
  const changed = files.filter((file) => {
    const previous = byPath.get(file.path)
    return !previous || previous.size !== file.size || previous.mtime_ms !== file.mtimeMs || previous.ctime_ms !== file.ctimeMs || previous.hash_version !== HASH_VERSION
  })
  const stale = existing.filter((row) => !incomingPaths.has(row.path)).map((row) => row.path)

  for (let start = 0; start < changed.length; start += 500) {
    const batch = changed.slice(start, start + 500)
    runTransaction(database, () => batch.forEach((file) => upsert.run(file)))
  }
  for (let start = 0; start < stale.length; start += 500) {
    const batch = stale.slice(start, start + 500)
    runTransaction(database, () => batch.forEach((filePath) => remove.run(filePath)))
  }
}

function getPendingImages(limit: number) {
  const rows = getDatabase().prepare(`
    SELECT ${imageColumns} FROM image_fingerprints
    WHERE hash_version <> ?
    ORDER BY mtime_ms ASC, name COLLATE NOCASE ASC
    LIMIT ?
  `).all(HASH_VERSION, limit) as Record<string, unknown>[]
  return rows.map(mapIndexedRow)
}

function storeFingerprints(results: { image: IndexedImage; result?: FingerprintedImage }[]) {
  const database = getDatabase()
  let completed = 0
  let failed = 0
  const success = database.prepare(`
    UPDATE image_fingerprints SET sha256 = ?, difference_hash = ?,
      ${CHUNK_COLUMNS.map((column) => `${column} = ?`).join(', ')},
      hash_version = ?, fingerprint_error = 0
    WHERE path = ? AND size = ? AND mtime_ms = ? AND ctime_ms = ?
  `)
  const failure = database.prepare(`
    UPDATE image_fingerprints SET hash_version = ?, fingerprint_error = 1
    WHERE path = ? AND size = ? AND mtime_ms = ? AND ctime_ms = ?
  `)
  runTransaction(database, () => {
    for (const { image, result } of results) {
      const update = result
        ? success.run(result.sha256, result.differenceHash, ...result.chunks, HASH_VERSION, image.path, image.size, image.mtimeMs, image.ctimeMs)
        : failure.run(HASH_VERSION, image.path, image.size, image.mtimeMs, image.ctimeMs)
      const changedRows = Number(update.changes)
      if (changedRows) {
        completed += changedRows
        if (!result) failed += changedRows
      }
    }
  })
  return { completed, failed }
}

async function runWithConcurrency<T, R>(items: T[], concurrency: number, task: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length)
  let nextIndex = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = nextIndex++
      if (index >= items.length) return
      results[index] = await task(items[index])
    }
  }))
  return results
}

export function startImageIndexScan(discover: (shouldPause: () => boolean) => Promise<DiscoveredImage[]>, force = false) {
  const runtime = getRuntime()
  if (runtime.scanPromise) return
  const previous = readStatus()
  if (!force && previous?.status === 'paused') return
  if (!force && previous && previous.status !== 'scanning' && Date.now() - runtime.lastScanAt < SCAN_INTERVAL_MS) return

  runtime.pauseRequested = false
  runtime.lastScanAt = Date.now()
  saveStatus(makeStatus('scanning', 0, 0, 0, undefined, { sandbox: 0, staged: 0, destination: 0 }))
  runtime.scanPromise = (async () => {
    try {
      const files = await discover(() => runtime.pauseRequested)
      upsertDiscoveredImages(files)
      const discoveredCounts = {
        sandbox: files.filter((image) => image.scope === 'sandbox').length,
        staged: files.filter((image) => image.scope === 'staged').length,
        destination: files.filter((image) => image.scope === 'destination').length,
      }
      let progress = getIndexCounts()
      saveStatus(makeStatus('scanning', files.length, progress.processed, progress.failed, undefined, discoveredCounts))

      while (true) {
        if (runtime.pauseRequested) {
          progress = getIndexCounts()
          saveStatus(makeStatus('paused', files.length, progress.processed, progress.failed, undefined, discoveredCounts))
          return
        }
        const pending = getPendingImages(HASH_BATCH_SIZE)
        if (!pending.length) break
        const results = await runWithConcurrency(pending, HASH_CONCURRENCY, async (image) => {
          try {
            return { image, result: await fingerprintImage(image) }
          } catch {
            return { image, result: undefined }
          }
        })
        const updates = storeFingerprints(results)
        progress = {
          ...progress,
          total: files.length,
          processed: progress.processed + updates.completed,
          failed: progress.failed + updates.failed,
          scopeCounts: discoveredCounts,
        }
        saveStatus(makeStatus('scanning', files.length, progress.processed, progress.failed, undefined, discoveredCounts))
      }

      progress = getIndexCounts()
      saveStatus(makeStatus('ready', progress.total, progress.processed, progress.failed))
    } catch (error) {
      const counts = getIndexCounts()
      const message = error instanceof Error ? error.message : 'The image index could not be updated'
      saveStatus(makeStatus('error', counts.total, counts.processed, counts.failed, message))
    }
  })().finally(() => {
    runtime.pauseRequested = false
    runtime.lastScanAt = Date.now()
    runtime.scanPromise = undefined
  })
}

export function updateIndexedImagePath(sourcePath: string, destination: DiscoveredImage) {
  const database = getDatabase()
  database.prepare(`
    UPDATE image_fingerprints SET path = ?, scope = ?, id = ?, name = ?, size = ?, mtime_ms = ?, ctime_ms = ?
    WHERE path = ?
  `).run(destination.path, destination.scope, destination.id, destination.name, destination.size, destination.mtimeMs, destination.ctimeMs, sourcePath)
}

export function removeIndexedImagePath(filePath: string) {
  getDatabase().prepare('DELETE FROM image_fingerprints WHERE path = ?').run(filePath)
}
