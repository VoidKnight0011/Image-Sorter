import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, createReadStream, mkdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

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
  status: 'scanning' | 'paused' | 'stopped' | 'ready' | 'error'
  processed: number
  total: number
  failed: number
  percent: number
  scopeCounts: { sandbox: number; staged: number; destination: number }
  pauseRequested?: boolean
  stopRequested?: boolean
  error?: string
  indexedFolder?: string
  indexedScope?: 'source' | 'destination'
  finalizing?: boolean
  renamed?: number
}

export type IndexedDuplicatePair = { current: IndexedImage; match: IndexedImage; distance: number }

const HASH_VERSION = 1
const CHUNK_COLUMNS = Array.from({ length: 9 }, (_, index) => `chunk_${index}`)
const SCAN_INTERVAL_MS = 15_000
const HASH_BATCH_SIZE = 24
const HASH_CONCURRENCY = 4

type FingerprintedImage = { sha256: string }
type ScanRequest = {
  discover: (shouldPause: () => boolean) => Promise<DiscoveredImage[]>
  indexedFolder: string
  indexedScope: NonNullable<IndexStatus['indexedScope']>
  sourceRoot: string
  afterComplete?: (files: DiscoveredImage[]) => Promise<number> | number
  deepRefresh?: boolean
}
type IndexRuntime = { database?: DatabaseSync; scanPromise?: Promise<void>; pendingScan?: ScanRequest; lastScanAt: number; pauseRequested: boolean; stopRequested: boolean }
type GlobalWithImageIndex = typeof globalThis & { __imageSorterIndexRuntime?: IndexRuntime }

function getRuntime() {
  const root = globalThis as GlobalWithImageIndex
  if (!root.__imageSorterIndexRuntime) root.__imageSorterIndexRuntime = { lastScanAt: 0, pauseRequested: false, stopRequested: false }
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

function getIndexCounts(scannedScopes?: IndexedImage['scope'][], indexedFolder?: string) {
  const database = getDatabase()
  const scopeFilter = scannedScopes?.length ? `WHERE scope IN (${scannedScopes.map(() => '?').join(', ')})` : 'WHERE 1 = 1'
  const folderFilter = indexedFolder && indexedFolder !== '.' ? `AND (id = ? OR substr(id, 1, length(?) + 1) = ? || '/')` : ''
  const folderValues = indexedFolder && indexedFolder !== '.' ? [indexedFolder, indexedFolder, indexedFolder] : []
  const totals = database.prepare(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN hash_version = ? THEN 1 ELSE 0 END) AS processed,
      SUM(CASE WHEN fingerprint_error = 1 THEN 1 ELSE 0 END) AS failed
    FROM image_fingerprints
    ${scopeFilter} ${folderFilter}
  `).get(HASH_VERSION, ...(scannedScopes ?? []), ...folderValues) as { total: number; processed: number | null; failed: number | null }
  const scopes = database.prepare('SELECT scope, COUNT(*) AS count FROM image_fingerprints GROUP BY scope').all() as { scope: IndexedImage['scope']; count: number }[]
  const scopeCounts = {
    sandbox: scopes.find((row) => row.scope === 'sandbox')?.count ?? 0,
    staged: scopes.find((row) => row.scope === 'staged')?.count ?? 0,
    destination: scopes.find((row) => row.scope === 'destination')?.count ?? 0,
  }
  return { total: totals.total, processed: totals.processed ?? 0, failed: totals.failed ?? 0, scopeCounts }
}

function makeStatus(status: IndexStatus['status'], total: number, processed: number, failed: number, error?: string, scopeCounts = getIndexCounts().scopeCounts, indexedFolder?: string, indexedScope?: IndexStatus['indexedScope']): IndexStatus {
  return {
    status,
    total,
    processed,
    failed,
    scopeCounts,
    percent: total ? Math.round((processed / total) * 100) : status === 'ready' ? 100 : 0,
    ...(status === 'scanning' && getRuntime().pauseRequested ? { pauseRequested: true } : {}),
    ...(status === 'scanning' && getRuntime().stopRequested ? { stopRequested: true } : {}),
    ...(error ? { error } : {}),
    ...(indexedFolder ? { indexedFolder } : {}),
    ...(indexedScope ? { indexedScope } : {}),
  }
}

export function getImageIndexStatus() {
  const status = readStatus()
  return status ? { ...status, scopeCounts: getIndexCounts().scopeCounts } : makeStatus('ready', 0, 0, 0)
}

export function prepareImageIndexScan(indexedFolder: string, indexedScope: NonNullable<IndexStatus['indexedScope']> = 'destination') {
  const runtime = getRuntime()
  if (runtime.scanPromise) {
    const current = readStatus()
    return indexedScope === 'destination' && current?.indexedScope === 'source' && !runtime.pendingScan
  }
  const database = getDatabase()
  runTransaction(database, () => {
    database.prepare("DELETE FROM image_index_meta WHERE key = 'status'").run()
  })
  runtime.lastScanAt = 0
  runtime.pauseRequested = false
  runtime.stopRequested = false
  saveStatus(makeStatus('scanning', 0, 0, 0, undefined, { sandbox: 0, staged: 0, destination: 0 }, indexedFolder, indexedScope))
  return true
}

export function clearImageIndexForRebuild(indexedFolder = '.', indexedScope: NonNullable<IndexStatus['indexedScope']> = 'destination') {
  const runtime = getRuntime()
  if (runtime.scanPromise) return false
  const database = getDatabase()
  runTransaction(database, () => {
    if (indexedScope === 'source') {
      if (indexedFolder === '.') {
        database.prepare("DELETE FROM image_fingerprints WHERE scope IN ('sandbox', 'staged')").run()
      } else {
        database.prepare("DELETE FROM image_fingerprints WHERE scope IN ('sandbox', 'staged') AND (id = ? OR substr(id, 1, length(?) + 1) = ? || '/')").run(indexedFolder, indexedFolder, indexedFolder)
      }
    } else if (indexedFolder === '.') {
      database.prepare("DELETE FROM image_fingerprints WHERE scope = 'destination'").run()
    } else {
      database.prepare("DELETE FROM image_fingerprints WHERE scope = 'destination' AND (id = ? OR substr(id, 1, length(?) + 1) = ? || '/')").run(indexedFolder, indexedFolder, indexedFolder)
    }
    database.prepare("DELETE FROM image_index_meta WHERE key = 'status'").run()
  })
  runtime.lastScanAt = 0
  runtime.pauseRequested = false
  runtime.stopRequested = false
  saveStatus(makeStatus('scanning', 0, 0, 0, undefined, { sandbox: 0, staged: 0, destination: 0 }, indexedFolder, indexedScope))
  return true
}

export function hasCompletedSourceIndexScan(sourceRoot: string) {
  const row = getDatabase().prepare('SELECT value FROM image_index_meta WHERE key = ?').get('source_scan_complete') as { value: string } | undefined
  return row?.value === sourceRoot
}

function markSourceIndexScanComplete(sourceRoot: string) {
  getDatabase().prepare(`
    INSERT INTO image_index_meta (key, value) VALUES ('source_scan_complete', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(sourceRoot)
}

export function requestImageIndexPause() {
  const runtime = getRuntime()
  const status = readStatus()
  if (!runtime.scanPromise || status?.status !== 'scanning' || runtime.stopRequested) return false
  runtime.pauseRequested = true
  saveStatus({ ...status, pauseRequested: true })
  return true
}

export function requestImageIndexStop() {
  const runtime = getRuntime()
  const status = readStatus()
  if (!status || !['scanning', 'paused'].includes(status.status)) return false
  if (!runtime.scanPromise) {
    saveStatus({ ...status, status: 'stopped', pauseRequested: undefined, stopRequested: undefined })
    return true
  }
  runtime.pauseRequested = false
  runtime.stopRequested = true
  saveStatus({ ...status, status: 'scanning', pauseRequested: undefined, stopRequested: true })
  return true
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

export function listIndexedImages(scope: IndexedImage['scope'], limit?: number) {
  const query = `
    SELECT ${imageColumns} FROM image_fingerprints
    WHERE scope = ?
    ORDER BY mtime_ms ASC, name COLLATE NOCASE ASC
    ${limit === undefined ? '' : 'LIMIT ?'}
  `
  const rows = (limit === undefined ? getDatabase().prepare(query).all(scope) : getDatabase().prepare(query).all(scope, limit)) as Record<string, unknown>[]
  return rows.map(mapIndexedRow)
}

export function listFailedIndexedImages(scannedScopes?: IndexedImage['scope'][], indexedFolder?: string) {
  const scopeFilter = scannedScopes?.length ? `AND scope IN (${scannedScopes.map(() => '?').join(', ')})` : ''
  const folderFilter = indexedFolder && indexedFolder !== '.' ? `AND (id = ? OR substr(id, 1, length(?) + 1) = ? || '/')` : ''
  const folderValues = indexedFolder && indexedFolder !== '.' ? [indexedFolder, indexedFolder, indexedFolder] : []
  const rows = getDatabase().prepare(`
    SELECT path, scope, id, name FROM image_fingerprints
    WHERE fingerprint_error = 1 ${scopeFilter} ${folderFilter}
    ORDER BY scope, name COLLATE NOCASE ASC
  `).all(...(scannedScopes ?? []), ...folderValues) as { path: string; scope: IndexedImage['scope']; id: string; name: string }[]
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

export function findNextIndexedDuplicate(indexedFolder = '.', reviewedIds: string[] = []) {
  const database = getDatabase()
  const folderPattern = indexedFolder === '.' ? '' : `AND (current.id = ? OR substr(current.id, 1, length(?) + 1) = ? || '/') AND (candidate.id = ? OR substr(candidate.id, 1, length(?) + 1) = ? || '/')`
  const folderValues = indexedFolder === '.' ? [] : [indexedFolder, indexedFolder, indexedFolder, indexedFolder, indexedFolder, indexedFolder]
  const reviewed = [...new Set(reviewedIds)].slice(0, 30_000)
  const reviewedPattern = reviewed.length ? `AND current.id NOT IN (${reviewed.map(() => '?').join(', ')})` : ''
  const pair = database.prepare(`
    SELECT current.path AS current_path, candidate.path AS match_path
    FROM image_fingerprints AS current
    JOIN image_fingerprints AS candidate
      ON current.sha256 = candidate.sha256
    WHERE current.scope = 'destination' AND candidate.scope = 'destination'
      AND current.path <> candidate.path
      AND current.sha256 IS NOT NULL AND current.hash_version = ? AND current.fingerprint_error = 0
      AND candidate.hash_version = ? AND candidate.fingerprint_error = 0
      AND (current.ctime_ms > candidate.ctime_ms OR (current.ctime_ms = candidate.ctime_ms AND current.path > candidate.path))
      ${folderPattern}
      ${reviewedPattern}
    ORDER BY current.ctime_ms DESC, current.name COLLATE NOCASE DESC, current.path DESC,
      candidate.ctime_ms ASC, candidate.name COLLATE NOCASE ASC, candidate.path ASC
    LIMIT 1
  `).get(HASH_VERSION, HASH_VERSION, ...folderValues, ...reviewed) as { current_path: string; match_path: string } | undefined
  if (!pair) return undefined

  const currentRow = database.prepare(`SELECT ${imageColumns} FROM image_fingerprints WHERE path = ?`).get(pair.current_path) as Record<string, unknown> | undefined
  const matchRow = database.prepare(`SELECT ${imageColumns} FROM image_fingerprints WHERE path = ?`).get(pair.match_path) as Record<string, unknown> | undefined
  if (!currentRow || !matchRow) return undefined
  return { current: mapIndexedRow(currentRow), match: mapIndexedRow(matchRow), distance: 0 }
}

async function fingerprintImage(image: IndexedImage): Promise<FingerprintedImage> {
  const sha256 = createHash('sha256')
  for await (const chunk of createReadStream(image.path)) sha256.update(chunk)
  return { sha256: sha256.digest('hex') }
}

function upsertDiscoveredImages(files: DiscoveredImage[], scannedScopes: IndexedImage['scope'][], indexedFolder: string) {
  const database = getDatabase()
  const upsert = database.prepare(`
    INSERT INTO image_fingerprints (path, scope, id, name, size, mtime_ms, ctime_ms)
    VALUES (@path, @scope, @id, @name, @size, @mtimeMs, @ctimeMs)
    ON CONFLICT(path) DO UPDATE SET
      scope = CASE WHEN image_fingerprints.scope = 'staged' AND excluded.scope = 'sandbox' THEN 'staged' ELSE excluded.scope END,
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
  const existing = database.prepare(`SELECT path, id, size, mtime_ms, ctime_ms, hash_version FROM image_fingerprints WHERE scope IN (${scannedScopes.map(() => '?').join(', ')})`).all(...scannedScopes) as { path: string; id: string; size: number; mtime_ms: number; ctime_ms: number; hash_version: number }[]
  const folderRows = indexedFolder === '.' ? existing : existing.filter((row) => row.id === indexedFolder || row.id.startsWith(`${indexedFolder}/`))
  const byPath = new Map(existing.map((row) => [row.path, row]))
  const incomingPaths = new Set(files.map((file) => file.path))
  const changed = files.filter((file) => {
    const previous = byPath.get(file.path)
    return !previous || previous.size !== file.size || previous.mtime_ms !== file.mtimeMs || previous.ctime_ms !== file.ctimeMs || previous.hash_version !== HASH_VERSION
  })
  const stale = folderRows.filter((row) => !incomingPaths.has(row.path)).map((row) => row.path)

  for (let start = 0; start < changed.length; start += 500) {
    const batch = changed.slice(start, start + 500)
    runTransaction(database, () => batch.forEach((file) => upsert.run(file)))
  }
  for (let start = 0; start < stale.length; start += 500) {
    const batch = stale.slice(start, start + 500)
    runTransaction(database, () => batch.forEach((filePath) => remove.run(filePath)))
  }
}

function getPendingImages(limit: number, scannedScopes: IndexedImage['scope'][], indexedFolder: string) {
  const folderFilter = indexedFolder === '.' ? '' : `AND (id = ? OR substr(id, 1, length(?) + 1) = ? || '/')`
  const folderValues = indexedFolder === '.' ? [] : [indexedFolder, indexedFolder, indexedFolder]
  const rows = getDatabase().prepare(`
    SELECT ${imageColumns} FROM image_fingerprints
    WHERE hash_version <> ? AND scope IN (${scannedScopes.map(() => '?').join(', ')}) ${folderFilter}
    ORDER BY mtime_ms ASC, name COLLATE NOCASE ASC
    LIMIT ?
  `).all(HASH_VERSION, ...scannedScopes, ...folderValues, limit) as Record<string, unknown>[]
  return rows.map(mapIndexedRow)
}

function storeFingerprints(results: { image: IndexedImage; result?: FingerprintedImage }[]) {
  const database = getDatabase()
  let completed = 0
  let failed = 0
  const success = database.prepare(`
    UPDATE image_fingerprints SET sha256 = ?, difference_hash = NULL,
      ${CHUNK_COLUMNS.map((column) => `${column} = NULL`).join(', ')},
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
        ? success.run(result.sha256, HASH_VERSION, image.path, image.size, image.mtimeMs, image.ctimeMs)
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

async function runWithConcurrency<T, R>(items: T[], concurrency: number, task: (item: T) => Promise<R>, shouldStop: () => boolean = () => false) {
  const results: R[] = []
  let nextIndex = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!shouldStop()) {
      const index = nextIndex++
      if (index >= items.length) return
      results.push(await task(items[index]))
    }
  }))
  return results
}

export function startImageIndexScan(discover: (shouldPause: () => boolean) => Promise<DiscoveredImage[]>, indexedFolder: string, force = false, indexedScope: NonNullable<IndexStatus['indexedScope']> = 'destination', sourceRoot = '', afterComplete?: (files: DiscoveredImage[]) => Promise<number> | number, deepRefresh = false) {
  const runtime = getRuntime()
  if (runtime.scanPromise) {
    const current = readStatus()
    if (indexedScope === 'destination' && current?.indexedScope === 'source' && !runtime.pendingScan) {
      runtime.pendingScan = { discover, indexedFolder, indexedScope, sourceRoot, afterComplete, deepRefresh }
      requestImageIndexStop()
    }
    return
  }
  const previous = readStatus()
  if (!force && (previous?.status === 'paused' || previous?.status === 'stopped')) return
  if (!force && previous && previous.status !== 'scanning' && Date.now() - runtime.lastScanAt < SCAN_INTERVAL_MS) return

  runtime.pauseRequested = false
  runtime.stopRequested = false
  runtime.lastScanAt = Date.now()
    const scannedScopes: IndexedImage['scope'][] = indexedScope === 'source' ? ['sandbox', 'staged'] : ['destination']
  saveStatus(makeStatus('scanning', 0, 0, 0, undefined, getIndexCounts().scopeCounts, indexedFolder, indexedScope))
  runtime.scanPromise = (async () => {
    try {
      if (deepRefresh) {
        const folderFilter = indexedFolder === '.' ? '' : "AND (id = ? OR substr(id, 1, length(?) + 1) = ? || '/')"
        const folderValues = indexedFolder === '.' ? [] : [indexedFolder, indexedFolder, indexedFolder]
        getDatabase().prepare(`UPDATE image_fingerprints SET hash_version = 0, fingerprint_error = 0, sha256 = NULL WHERE scope IN (${scannedScopes.map(() => '?').join(', ')}) ${folderFilter}`).run(...scannedScopes, ...folderValues)
      }
      const files = await discover(() => runtime.pauseRequested || runtime.stopRequested)
      if (runtime.pauseRequested || runtime.stopRequested) {
        const progress = getIndexCounts(scannedScopes, indexedFolder)
        const status = runtime.stopRequested ? 'stopped' : 'paused'
        saveStatus(makeStatus(status, progress.total, progress.processed, progress.failed, undefined, getIndexCounts().scopeCounts, indexedFolder, indexedScope))
        return
      }
      upsertDiscoveredImages(files, scannedScopes, indexedFolder)
      let progress = getIndexCounts(scannedScopes, indexedFolder)
      const total = files.length
      saveStatus(makeStatus('scanning', total, progress.processed, progress.failed, undefined, getIndexCounts().scopeCounts, indexedFolder, indexedScope))

      while (true) {
        if (runtime.pauseRequested || runtime.stopRequested) {
          progress = getIndexCounts(scannedScopes, indexedFolder)
          const status = runtime.stopRequested ? 'stopped' : 'paused'
          saveStatus(makeStatus(status, total, progress.processed, progress.failed, undefined, getIndexCounts().scopeCounts, indexedFolder, indexedScope))
          return
        }
        const pending = getPendingImages(HASH_BATCH_SIZE, scannedScopes, indexedFolder)
        if (!pending.length) break
        const results = await runWithConcurrency(pending, HASH_CONCURRENCY, async (image) => {
          try {
            return { image, result: await fingerprintImage(image) }
          } catch {
            return { image, result: undefined }
          }
        }, () => runtime.pauseRequested || runtime.stopRequested)
        storeFingerprints(results)
        progress = getIndexCounts(scannedScopes, indexedFolder)
        saveStatus(makeStatus('scanning', total, progress.processed, progress.failed, undefined, getIndexCounts().scopeCounts, indexedFolder, indexedScope))
      }

      progress = getIndexCounts(scannedScopes, indexedFolder)
      let renamed: number | undefined
      if (afterComplete) {
        saveStatus({ ...makeStatus('scanning', progress.total, progress.processed, progress.failed, undefined, getIndexCounts().scopeCounts, indexedFolder, indexedScope), finalizing: true })
        renamed = await afterComplete(files)
        progress = getIndexCounts(scannedScopes, indexedFolder)
      }
      saveStatus({ ...makeStatus('ready', progress.total, progress.processed, progress.failed, undefined, getIndexCounts().scopeCounts, indexedFolder, indexedScope), ...(renamed !== undefined ? { renamed } : {}) })
      if (sourceRoot) markSourceIndexScanComplete(sourceRoot)
    } catch (error) {
      const counts = getIndexCounts(scannedScopes, indexedFolder)
      const message = error instanceof Error ? error.message : 'The image index could not be updated'
      saveStatus(makeStatus('error', counts.total, counts.processed, counts.failed, message, getIndexCounts().scopeCounts, indexedFolder, indexedScope))
    }
  })().finally(() => {
    runtime.pauseRequested = false
    runtime.stopRequested = false
    runtime.lastScanAt = Date.now()
    runtime.scanPromise = undefined
    const pendingScan = runtime.pendingScan
    runtime.pendingScan = undefined
    if (pendingScan) startImageIndexScan(pendingScan.discover, pendingScan.indexedFolder, true, pendingScan.indexedScope, pendingScan.sourceRoot, pendingScan.afterComplete, pendingScan.deepRefresh)
  })
}

export function updateIndexedImagePath(sourcePath: string, destination: DiscoveredImage) {
  const database = getDatabase()
  database.prepare(`
    UPDATE image_fingerprints SET path = ?, scope = ?, id = ?, name = ?, size = ?, mtime_ms = ?, ctime_ms = ?
    WHERE path = ?
  `).run(destination.path, destination.scope, destination.id, destination.name, destination.size, destination.mtimeMs, destination.ctimeMs, sourcePath)
}

export function updateIndexedImagePaths(updates: { sourcePath: string; destination: DiscoveredImage }[]) {
  if (!updates.length) return
  const database = getDatabase()
  const stagePath = database.prepare('UPDATE image_fingerprints SET path = ? WHERE path = ?')
  const updatePath = database.prepare(`
    UPDATE image_fingerprints SET path = ?, scope = ?, id = ?, name = ?, size = ?, mtime_ms = ?, ctime_ms = ?
    WHERE path = ?
  `)

  runTransaction(database, () => {
    const staged = updates.map(({ sourcePath, destination }) => {
      const temporaryPath = `${sourcePath}.image-sorter-${randomUUID()}`
      stagePath.run(temporaryPath, sourcePath)
      return { temporaryPath, destination }
    })
    for (const { temporaryPath, destination } of staged) {
      updatePath.run(destination.path, destination.scope, destination.id, destination.name, destination.size, destination.mtimeMs, destination.ctimeMs, temporaryPath)
    }
  })
}

export function restoreStagedImagesToSource() {
  const database = getDatabase()
  database.prepare("UPDATE image_fingerprints SET scope = 'sandbox' WHERE scope = 'staged'").run()
}

export function removeIndexedImagePath(filePath: string) {
  getDatabase().prepare('DELETE FROM image_fingerprints WHERE path = ?').run(filePath)
}
