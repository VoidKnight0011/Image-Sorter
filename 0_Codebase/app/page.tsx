'use client'

import { useRef, useState } from 'react'
import useSWR from 'swr'
import { Check, Copy, ListFilter, LoaderCircle, Pause, Play, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react'
import { SortWorkspace } from '@/components/sort-workspace'

type ImageScope = 'sandbox' | 'staged' | 'destination'
type LocalImage = { id: string; name: string; scope: ImageScope; url: string; size: number; modifiedAt: string; historyKey: string }
type DuplicatePair = { current: LocalImage; match: LocalImage; distance: number }
type IndexStatus = { status: 'scanning' | 'paused' | 'ready' | 'error'; processed: number; total: number; failed: number; percent: number; scopeCounts: { sandbox: number; staged: number; destination: number }; pauseRequested?: boolean; error?: string }
type ImageData = { ready: boolean; error?: string; sandbox: LocalImage[]; staged: LocalImage[]; counts: { sandbox: number; staged: number; destination: number }; folders: string[]; historyKeys: string[]; unreadableImages: { path: string; scope: ImageScope; id: string; name: string }[]; duplicatePairs: DuplicatePair[]; index: IndexStatus; sourceFolder?: string }

const fetcher = async (url: string): Promise<ImageData> => {
  const response = await fetch(url, { cache: 'no-store' })
  const payload = await response.json()
  if (!response.ok && response.status !== 503) throw new Error(payload.error || 'Unable to load local images')
  return payload
}

const statusFetcher = async (url: string): Promise<IndexStatus> => {
  const response = await fetch(url, { cache: 'no-store' })
  const payload = await response.json()
  if (!response.ok && response.status !== 503) throw new Error(payload.error || 'Unable to load index status')
  return payload
}

export default function Page() {
  const indexScanActive = useRef(false)
  const { data, error, isLoading, mutate } = useSWR<ImageData>('/api/local-images', fetcher, { refreshInterval: 15000, revalidateOnFocus: true })
  const { data: liveIndex, mutate: mutateIndex } = useSWR<IndexStatus>('/api/local-images/index', statusFetcher, {
    refreshInterval: (latestStatus) => latestStatus?.status === 'scanning' ? 1500 : 5000,
    revalidateOnFocus: true,
    onSuccess: (status) => {
      if (status.status === 'scanning') {
        indexScanActive.current = true
      } else if (status.status === 'ready' && indexScanActive.current) {
        indexScanActive.current = false
        void mutate()
      } else if (status.status === 'paused') {
        if (indexScanActive.current) {
          indexScanActive.current = false
          void mutate()
        }
      } else if (status.status === 'error') {
        indexScanActive.current = false
      }
    },
  })
  const indexStatus = liveIndex ?? data?.index
  const [mode, setMode] = useState<'duplicates' | 'sort'>('duplicates')
  const [selectedImages, setSelectedImages] = useState<Set<string>>(new Set())
  const [folder, setFolder] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<{ scope: ImageScope; image: LocalImage; historyScope?: ImageScope; historyId?: string } | null>(null)
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<string | null>(null)
  const [confirmRestore, setConfirmRestore] = useState(false)
  const [confirmRebuild, setConfirmRebuild] = useState(false)
  const [rebuilding, setRebuilding] = useState(false)
  const [indexControlAction, setIndexControlAction] = useState<'pause' | 'resume' | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')

  const sandbox = data?.sandbox ?? []
  const staged = data?.staged ?? []
  const duplicatePair = data?.duplicatePairs?.[0]
  const nextDuplicate = sandbox[0]
  const duplicateMatch = duplicatePair?.current.id === nextDuplicate?.id ? duplicatePair?.match : undefined
  const currentSortImages = staged
  const completionTotal = (data?.counts?.sandbox ?? 0) + (data?.counts?.staged ?? 0)
  const completionPercent = completionTotal ? Math.round(((data?.counts?.staged ?? 0) / completionTotal) * 100) : 100

  async function operate(body: Record<string, unknown>) {
    setBusy(true)
    setActionError('')
    try {
      const response = await fetch('/api/local-images/actions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'File operation failed')
      setSelectedImages(new Set())
      setConfirmDelete(null)
      setConfirmDeleteFolder(null)
      setConfirmRestore(false)
      await mutate()
      return true
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'File operation failed')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function rebuildIndex() {
    setRebuilding(true)
    setActionError('')
    try {
      const response = await fetch('/api/local-images/index', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rebuild' }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not rebuild the image index')
      setConfirmRebuild(false)
      await Promise.all([mutateIndex(), mutate()])
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'Could not rebuild the image index')
    } finally {
      setRebuilding(false)
    }
  }

  async function controlIndex(action: 'pause' | 'resume') {
    setIndexControlAction(action)
    setActionError('')
    try {
      const response = await fetch('/api/local-images/index', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || `Could not ${action} image indexing`)
      await Promise.all([mutateIndex(), mutate()])
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : `Could not ${action} image indexing`)
    } finally {
      setIndexControlAction(null)
    }
  }

  function toggleImage(id: string) {
    setSelectedImages((previous) => {
      const next = new Set(previous)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  const duplicateStats = data?.ready ? <><span>Raw: <strong className="text-white/75">{data.counts.sandbox.toLocaleString()}</strong></span><span>Staged: <strong className="text-[#56c28c]">{data.counts.staged.toLocaleString()}</strong></span><span>Sorted: <strong className="text-[#e5b84b]">{completionPercent}%</strong></span></> : null

  if (isLoading && !data) return <main className="flex h-screen items-center justify-center bg-[#071110] text-sm text-white/60"><LoaderCircle className="mr-2 animate-spin" size={16} /> Connecting to local image folders…</main>
  if (error && !data) return <SetupState message={error.message} />
  if (data && !data.ready) return <SetupState message={data.error || 'The expected image folders were not found.'} />

  return (
    <main className="h-screen overflow-hidden bg-[#071110] text-[#f7f4e9] selection:bg-[#e5b84b] selection:text-[#071110]">
      <div className="mx-auto flex h-full max-w-[1500px] flex-col px-4 py-4 sm:px-5 lg:px-8 lg:py-6">
        <header className="mb-3 grid shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 rounded-xl border border-white/10 bg-[#10201d] p-1.5" aria-label="Workspace controls">
          <button type="button" onClick={() => setMode('duplicates')} aria-pressed={mode === 'duplicates'} className={`flex min-w-0 items-center justify-center gap-2 rounded-lg px-2 py-2.5 text-xs font-medium transition sm:px-3 sm:text-sm ${mode === 'duplicates' ? 'bg-[#e5b84b] text-[#071110]' : 'text-white/55 hover:bg-white/5 hover:text-white'}`}><Copy size={15} aria-hidden="true" /><span>Duplicates</span><span className="rounded bg-black/15 px-1.5 py-0.5 font-mono text-[10px]">{data?.counts?.sandbox ?? 0}</span></button>
          <button type="button" onClick={() => setConfirmRestore(true)} disabled={busy || (data?.counts?.staged ?? 0) === 0} title="Return all staged images to raw" aria-label="Return all staged images to raw" className="flex h-10 items-center justify-center gap-2 rounded-lg border border-white/10 px-2.5 text-xs font-medium text-white/55 transition hover:border-[#56c28c]/50 hover:bg-[#56c28c]/10 hover:text-[#56c28c] disabled:cursor-not-allowed disabled:opacity-30 sm:px-3"><RotateCcw size={15} aria-hidden="true" /></button>
          <button type="button" onClick={() => setMode('sort')} aria-pressed={mode === 'sort'} className={`flex min-w-0 items-center justify-center gap-2 rounded-lg px-2 py-2.5 text-xs font-medium transition sm:px-3 sm:text-sm ${mode === 'sort' ? 'bg-[#3d71e8] text-white' : 'text-white/55 hover:bg-white/5 hover:text-white'}`}><ListFilter size={15} aria-hidden="true" /><span>Sort</span><span className="rounded bg-black/15 px-1.5 py-0.5 font-mono text-[10px]">{data?.counts?.staged ?? 0}</span></button>
        </header>

        {mode === 'duplicates' && data?.ready && <div className="mb-3 flex shrink-0 flex-wrap items-center justify-center gap-x-5 gap-y-1 rounded-lg border border-white/10 bg-[#0d1b19] px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-white/45">{duplicateStats}</div>}
        {(indexStatus?.status === 'scanning' || indexStatus?.status === 'paused') && <IndexProgress index={indexStatus} controlAction={indexControlAction} onPause={() => void controlIndex('pause')} onResume={() => void controlIndex('resume')} />}
        {indexStatus?.status === 'error' && <div role="alert" className="mb-2 flex shrink-0 items-center justify-between gap-3 rounded-md border border-[#e06a5f]/40 bg-[#e06a5f]/10 px-3 py-2 text-xs text-[#f28b80]"><span>The image index could not be refreshed: {indexStatus.error || 'unknown error'}.</span><button type="button" onClick={() => setConfirmRebuild(true)} disabled={rebuilding} title="Rebuild image index from scratch" aria-label="Rebuild image index" className="flex shrink-0 items-center gap-2 rounded-md border border-white/20 bg-[#f7f4e9] px-2.5 py-1.5 font-medium text-[#071110] hover:bg-white disabled:opacity-50"><RefreshCw size={13} /> Retry</button></div>}
        {indexStatus?.status === 'ready' && indexStatus.failed > 0 && <div className="mb-2 flex shrink-0 items-start gap-2 rounded-md border border-[#e5b84b]/20 bg-[#e5b84b]/5 px-3 py-2 text-xs text-[#f1ce68]"><details className="min-w-0 flex-1"><summary className="cursor-pointer">{indexStatus.failed} unreadable image{indexStatus.failed === 1 ? '' : 's'} could not be indexed and were skipped — show files</summary><ul className="mt-2 max-h-28 space-y-1 overflow-y-auto text-white/65">{(data?.unreadableImages ?? []).map((image) => <li key={image.path} className="break-all"><span className="text-[#f1ce68]">{image.scope}</span> · {image.path}</li>)}</ul></details><button type="button" onClick={() => setConfirmRebuild(true)} disabled={rebuilding} title="Rebuild image index from scratch" aria-label="Rebuild image index" className="flex shrink-0 items-center gap-2 rounded-md border border-white/20 bg-[#f7f4e9] px-2.5 py-1.5 font-medium text-[#071110] hover:bg-white disabled:opacity-50"><RefreshCw size={13} /> Retry</button></div>}
        {actionError && <p role="alert" className="mb-2 shrink-0 rounded-md border border-[#e06a5f]/40 bg-[#e06a5f]/10 px-3 py-2 text-xs text-[#f28b80]">{actionError}</p>}

        <section className="flex min-h-0 flex-1 flex-col rounded-xl border border-white/10 bg-[#0d1b19] p-3 sm:p-4">
          {mode === 'duplicates' ? (
            <>
              {nextDuplicate ? <div className="grid min-h-0 flex-1 grid-cols-2 gap-3"><ImagePanel image={nextDuplicate} label="CURRENT" tone="blue" onDelete={() => setConfirmDelete({ scope: 'sandbox', image: nextDuplicate })} onMissing={() => void mutate()} />{indexStatus?.status !== 'ready' ? <div className="flex min-h-0 items-center justify-center rounded-lg border border-dashed border-white/15 bg-[#091513] px-6 text-center text-sm text-white/50">Duplicate results are available after the image index finishes.</div> : duplicateMatch ? <ImagePanel image={duplicateMatch} label={`POSSIBLE MATCH${data?.historyKeys.includes(duplicateMatch.historyKey) ? ' · REVIEWED BEFORE' : ''} · ${duplicatePair?.distance}/64`} tone="gold" onMissing={() => void mutate()} /> : <div className="flex min-h-0 items-center justify-center rounded-lg border border-dashed border-white/15 bg-[#091513] px-6 text-center text-sm text-white/50">No similar image found in the indexed folders.</div>}</div> : indexStatus?.status === 'ready' ? <EmptyState title="No images left to review" detail={`Your ${data?.sourceFolder || 'sandbox'} folder has no supported images.`} /> : <EmptyState title="Preparing the image index" detail="The first scan is finding and fingerprinting your images. You can use Sort while it runs." />}
              <div className="mt-3 grid shrink-0 grid-cols-2 gap-3 border-t border-white/10 pt-3"><button disabled={!nextDuplicate || !duplicateMatch || indexStatus?.status !== 'ready' || busy} onClick={() => nextDuplicate && setConfirmDelete({ scope: 'sandbox', image: nextDuplicate, historyScope: duplicateMatch?.scope, historyId: duplicateMatch?.id })} className="flex items-center justify-center gap-2 rounded-md border border-[#e06a5f]/50 px-3 py-3 text-sm font-medium text-[#f28b80] transition hover:bg-[#e06a5f]/10 disabled:opacity-40"><Trash2 size={16} /> Delete duplicate</button><button disabled={!nextDuplicate || busy} onClick={() => nextDuplicate && operate({ action: 'stage', ids: [nextDuplicate.id] })} className="flex items-center justify-center gap-2 rounded-md bg-[#56c28c] px-3 py-3 text-sm font-semibold text-[#071110] transition hover:bg-[#6ed39f] disabled:opacity-40"><Check size={16} /> Keep & stage</button></div>
            </>
          ) : (
            <SortWorkspace
              images={currentSortImages}
              folders={data?.folders ?? []}
              stagedCount={data?.counts?.staged ?? 0}
              folder={folder}
              setFolder={setFolder}
              selectedImages={selectedImages}
              busy={busy}
              onToggleImage={toggleImage}
              onDeleteImage={(image) => { const stagedImage = staged.find((item) => item.id === image.id); if (stagedImage) setConfirmDelete({ scope: 'staged', image: stagedImage }) }}
              onCreateFolder={(parent, name) => operate({ action: 'create-folder', folder: parent, name })}
              onDeleteFolder={setConfirmDeleteFolder}
              onMove={(ids, destination) => operate({ action: 'move', ids, folder: destination })}
            />
          )}
        </section>
      </div>
      {confirmDelete && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-5" role="presentation"><div role="dialog" aria-modal="true" aria-labelledby="delete-title" className="w-full max-w-sm rounded-xl border border-white/15 bg-[#10201d] p-5 shadow-2xl"><div className="flex items-start justify-between gap-4"><div><h2 id="delete-title" className="text-base font-semibold">Are you sure you want to delete this image?</h2><p className="mt-1 break-all text-sm text-white/55">{confirmDelete.image.name} will be permanently deleted from {confirmDelete.scope}.</p>{confirmDelete.historyScope === 'sandbox' && <p className="mt-2 text-xs leading-5 text-[#56c28c]">The matching original will be moved to staged automatically.</p>}</div><button onClick={() => setConfirmDelete(null)} aria-label="Close delete confirmation" className="rounded-md p-1.5 text-white/50 hover:bg-white/10 hover:text-white"><X size={16} /></button></div><div className="mt-5 grid grid-cols-2 gap-2"><button onClick={() => setConfirmDelete(null)} className="rounded-md border border-white/10 px-3 py-2.5 text-sm text-white/70 hover:bg-white/5">Cancel</button><button disabled={busy} onClick={() => confirmDelete && void operate({ action: 'delete', scope: confirmDelete.scope, id: confirmDelete.image.id, historyScope: confirmDelete.historyScope, historyId: confirmDelete.historyId })} className="rounded-md bg-[#e06a5f] px-3 py-2.5 text-sm font-semibold text-white hover:bg-[#ef7b70] disabled:opacity-50">Delete image</button></div></div></div>}
      {confirmDeleteFolder && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-5" role="presentation"><div role="dialog" aria-modal="true" aria-labelledby="delete-folder-title" className="w-full max-w-sm rounded-xl border border-white/15 bg-[#10201d] p-5 shadow-2xl"><h2 id="delete-folder-title" className="text-base font-semibold">Delete empty folder?</h2><p className="mt-2 break-all text-sm text-white/55">{confirmDeleteFolder} will be removed if it contains no files or subfolders.</p><div className="mt-5 grid grid-cols-2 gap-2"><button onClick={() => setConfirmDeleteFolder(null)} className="rounded-md border border-white/10 px-3 py-2.5 text-sm text-white/70 hover:bg-white/5">Cancel</button><button disabled={busy} onClick={() => { const folderToDelete = confirmDeleteFolder; if (folderToDelete) void operate({ action: 'delete-folder', folder: folderToDelete }).then((success) => { setConfirmDeleteFolder(null); if (success) setFolder('') }) }} className="rounded-md bg-[#e06a5f] px-3 py-2.5 text-sm font-semibold text-white hover:bg-[#ef7b70] disabled:opacity-50">Delete folder</button></div></div></div>}
      {confirmRestore && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-5" role="presentation"><div role="dialog" aria-modal="true" aria-labelledby="restore-title" className="w-full max-w-sm rounded-xl border border-white/15 bg-[#10201d] p-5 shadow-2xl"><h2 id="restore-title" className="text-base font-semibold">Return staged images to raw?</h2><p className="mt-2 text-sm leading-5 text-white/60">This will move all {data?.counts?.staged?.toLocaleString() ?? 0} staged images back to <span className="text-white">1_Source/{data?.sourceFolder || 'sandbox'}</span>. If any filename already exists in raw, the restore will stop rather than overwrite files.</p><div className="mt-5 grid grid-cols-2 gap-2"><button onClick={() => setConfirmRestore(false)} className="rounded-md border border-white/10 px-3 py-2.5 text-sm text-white/70 hover:bg-white/5">Cancel</button><button disabled={busy || (data?.counts?.staged ?? 0) === 0} onClick={() => { void operate({ action: 'restore-all' }).then((success) => { if (!success) setConfirmRestore(false) }) }} className="rounded-md bg-[#56c28c] px-3 py-2.5 text-sm font-semibold text-[#071110] hover:bg-[#6ed39f] disabled:opacity-50">{busy ? 'Restoring…' : 'Restore all'}</button></div></div></div>}
      {confirmRebuild && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-5" role="presentation"><div role="dialog" aria-modal="true" aria-labelledby="rebuild-title" className="w-full max-w-sm rounded-xl border border-white/15 bg-[#10201d] p-5 shadow-2xl"><h2 id="rebuild-title" className="text-base font-semibold">Rebuild the image index from scratch?</h2><p className="mt-2 text-sm leading-5 text-white/60">This clears saved image fingerprints and rebuilds the index from the raw folder only. Staged and destination images are not indexed. Image files will not be changed.</p><div className="mt-5 grid grid-cols-2 gap-2"><button type="button" onClick={() => setConfirmRebuild(false)} disabled={rebuilding} className="rounded-md border border-white/10 px-3 py-2.5 text-sm text-white/70 hover:bg-white/5 disabled:opacity-50">Cancel</button><button type="button" onClick={() => void rebuildIndex()} disabled={rebuilding || indexStatus?.status === 'scanning'} className="flex items-center justify-center gap-2 rounded-md bg-[#f7f4e9] px-3 py-2.5 text-sm font-semibold text-[#071110] hover:bg-white disabled:opacity-50">{rebuilding ? <><RefreshCw size={14} className="animate-spin" /> Rebuilding…</> : 'Rebuild index'}</button></div></div></div>}
    </main>
  )
}

function IndexProgress({ index, controlAction, onPause, onResume }: { index: IndexStatus; controlAction: 'pause' | 'resume' | null; onPause: () => void; onResume: () => void }) {
  const detail = index.total
    ? `${index.processed.toLocaleString()} of ${index.total.toLocaleString()} raw images indexed`
    : 'Discovering images in the raw folder…'
  const paused = index.status === 'paused'
  const pausing = Boolean(index.pauseRequested) || controlAction === 'pause'
  const resuming = controlAction === 'resume'
  const controlPending = pausing || resuming

  return <section className="mb-2 shrink-0 rounded-lg border border-[#e5b84b]/20 bg-[#e5b84b]/5 px-3 py-2.5" aria-label="Raw image index progress" aria-live="polite">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs">
      <span className="font-medium text-[#f1ce68]">{paused ? 'Raw-folder image index paused' : 'Building the raw-folder image index'}</span>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="font-mono text-white/55">{detail}</span>
        <button type="button" onClick={paused ? onResume : onPause} disabled={controlPending} aria-label={paused ? 'Resume image index' : 'Pause image index'} className="flex items-center gap-1.5 rounded-md border border-[#e5b84b]/30 px-2 py-1 text-[11px] font-medium text-[#f1ce68] transition hover:bg-[#e5b84b]/10 disabled:cursor-wait disabled:opacity-60">
          {controlPending ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
          {resuming ? 'Resuming…' : pausing ? 'Pausing…' : paused ? 'Resume' : 'Pause'}
        </button>
      </div>
    </div>
    <div className="h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Raw image indexing progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={index.percent}>
      <div className="h-full rounded-full bg-[#e5b84b] transition-[width] duration-300" style={{ width: `${index.percent}%` }} />
    </div>
    <p className="mt-1.5 text-[10px] text-white/40">Only {index.scopeCounts.sandbox.toLocaleString()} raw images are indexed. Staged and destination images are excluded. {index.failed ? `${index.failed} unreadable image${index.failed === 1 ? '' : 's'} skipped.` : 'Unchanged raw images are reused on later scans.'}</p>
  </section>
}

function ImagePanel({ image, label, tone, onDelete, onMissing }: { image: LocalImage; label: string; tone: 'blue' | 'gold'; onDelete?: () => void; onMissing: () => void }) {
  return <div className="relative min-h-0 overflow-hidden rounded-lg border border-white/10 bg-[#091513]"><img src={image.url} alt={`${image.name} ${label.toLowerCase()}`} onError={onMissing} className="size-full object-contain" /><span className={`absolute left-2 top-2 max-w-[90%] truncate rounded px-2 py-1 font-mono text-[9px] tracking-[0.12em] ${tone === 'blue' ? 'bg-[#3d71e8] text-white' : 'bg-[#e5b84b] text-[#071110]'}`}>{label} · {image.name}</span>{onDelete && <button type="button" aria-label={`Delete source image ${image.name}`} onClick={onDelete} className="absolute right-2 top-2 rounded-md border border-[#e06a5f]/60 bg-[#071110]/85 p-2 text-[#f28b80] transition hover:bg-[#e06a5f]/20"><Trash2 size={15} /></button>}</div>
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-white/15 bg-[#091513] px-6 text-center"><p className="text-sm font-semibold text-white/80">{title}</p><p className="mt-1 text-xs text-white/45">{detail}</p></div>
}

function SetupState({ message }: { message: string }) {
  return <main className="flex min-h-screen items-center justify-center bg-[#071110] p-6 text-[#f7f4e9]"><section className="w-full max-w-xl rounded-xl border border-white/10 bg-[#0d1b19] p-6"><h1 className="text-lg font-semibold text-[#e5b84b]">Connect your local image folders</h1><p className="mt-2 text-sm leading-6 text-white/65">This app needs to run on your computer to access files. The project folder and the <code className="text-white">1_Source</code> and <code className="text-white">2_Destination</code> folders should all be inside the same Image Sorter folder.</p><p className="mt-3 rounded-md border border-[#e5b84b]/20 bg-[#e5b84b]/5 p-3 text-xs text-white/55">{message}</p><p className="mt-3 text-xs leading-5 text-white/45">Set <code>IMAGE_SORTER_ROOT</code> to the full path of the Image Sorter folder before starting the app. The source folder defaults to <code>sandbox</code>; set <code>IMAGE_SORTER_SOURCE_FOLDER</code> to another folder name, such as <code>raw</code>, to change it. Only common still images are scanned; video files are ignored. GIF previews use their first frame.</p></section></main>
}
