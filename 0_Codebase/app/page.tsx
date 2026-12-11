'use client'

import { useEffect, useRef, useState } from 'react'
import useSWR from 'swr'
import { Check, Copy, ListFilter, LoaderCircle, Pause, Play, RefreshCw, Trash2, X } from 'lucide-react'
import { DuplicateFolderPicker } from '@/components/duplicate-folder-picker'
import { SortWorkspace } from '@/components/sort-workspace'
import { SortFolderPicker } from '@/components/sort-folder-picker'

type ImageScope = 'sandbox' | 'destination'
type SortScope = 'sandbox' | 'destination'
type LocalImage = { id: string; name: string; scope: ImageScope; url: string; size: number; modifiedAt: string; historyKey: string }
type DuplicatePair = { current: LocalImage; match: LocalImage; distance: number }
type IndexStatus = { status: 'scanning' | 'paused' | 'stopped' | 'ready' | 'error'; processed: number; total: number; failed: number; percent: number; scopeCounts: { sandbox: number; staged: number; destination: number }; indexedFolder?: string; indexedScope?: 'source' | 'destination'; pauseRequested?: boolean; stopRequested?: boolean; finalizing?: boolean; renamed?: number; error?: string }
type ImageData = { ready: boolean; error?: string; sortImages: LocalImage[]; counts: { sandbox: number; destination: number }; folders: string[]; sourceFolders: string[]; destinationFolders: string[]; folderModifiedAt: Record<string, number>; historyKeys: string[]; unreadableImages: { path: string; scope: ImageScope; id: string; name: string }[]; duplicatePairs: DuplicatePair[]; index: IndexStatus; sourceFolder?: string; destinationFolder?: string }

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
  const [mode, setMode] = useState<'duplicates' | 'sort'>('sort')
  const [sortLocation, setSortLocation] = useState<{ scope: SortScope; folder: string }>({ scope: 'sandbox', folder: '.' })
  const [showSortFolderPicker, setShowSortFolderPicker] = useState(false)
  const indexScanActive = useRef(false)
  const imageQuery = mode === 'duplicates'
    ? `/api/local-images?mode=${mode}`
    : `/api/local-images?mode=${mode}&scope=${sortLocation.scope}&folder=${encodeURIComponent(sortLocation.folder)}`
  const { data, error, isLoading, mutate } = useSWR<ImageData>(imageQuery, fetcher, { refreshInterval: 15000, revalidateOnFocus: true })
  const { data: liveIndex, mutate: mutateIndex } = useSWR<IndexStatus>('/api/local-images/index', statusFetcher, {
    refreshInterval: (latestStatus) => latestStatus?.status === 'scanning' ? 1500 : 5000,
    revalidateOnFocus: true,
    onSuccess: (status) => {
      if (!status) return
      if (status.status === 'scanning') {
        indexScanActive.current = true
      } else if (status.status === 'ready' && indexScanActive.current) {
        indexScanActive.current = false
        void mutate()
      } else if (status.status === 'paused' || status.status === 'stopped') {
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
  const [selectedDuplicateFolder, setSelectedDuplicateFolder] = useState<string | null>(null)
  const [showFolderPicker, setShowFolderPicker] = useState(false)
  const [startingScan, setStartingScan] = useState(false)
  const [duplicateScanRequested, setDuplicateScanRequested] = useState(false)
  const [selectedImages, setSelectedImages] = useState<Set<string>>(new Set())
  const [folder, setFolder] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<{ scope: ImageScope; image: LocalImage } | null>(null)
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState<{ scope: SortScope; ids: string[]; location: string } | null>(null)
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<string | null>(null)
  const [confirmRebuild, setConfirmRebuild] = useState(false)
  const [rebuilding, setRebuilding] = useState(false)
  const [indexControlAction, setIndexControlAction] = useState<'pause' | 'resume' | 'stop' | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')

  const selectedIndexStatus = selectedDuplicateFolder !== null && indexStatus?.indexedScope === 'destination' && indexStatus.indexedFolder === selectedDuplicateFolder ? indexStatus : undefined
  const dataIndex = data?.index
  const duplicateDataMatchesSelection = dataIndex?.status === 'ready' && dataIndex.indexedScope === 'destination' && dataIndex.indexedFolder === selectedDuplicateFolder
  const duplicatePair = selectedIndexStatus?.status === 'ready' && duplicateDataMatchesSelection ? data?.duplicatePairs?.[0] : undefined
  const nextDuplicate = duplicatePair?.current
  const duplicateMatch = duplicatePair?.match
  const currentSortImages = data?.sortImages ?? []
  const sourceFolderName = data?.sourceFolder ?? '1_Source'
  const destinationFolderName = data?.destinationFolder ?? '2_Destination'
  const sortRootName = sortLocation.scope === 'sandbox' ? sourceFolderName : destinationFolderName
  const sortLocationName = sortLocation.folder === '.' ? sortRootName : `${sortRootName}/${sortLocation.folder}`
  const deleteFolderPath = confirmDelete?.image.id.split('/').slice(0, -1).join('/')
  const deleteLocationName = confirmDelete
    ? `${confirmDelete.scope === 'destination' ? destinationFolderName : sourceFolderName}${deleteFolderPath ? `/${deleteFolderPath}` : ''}`
    : ''

  async function operate(body: Record<string, unknown>) {
    setBusy(true)
    setActionError('')
    try {
      const response = await fetch('/api/local-images/actions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'File operation failed')
      if (body.action === 'move') setSelectedImages(new Set())
      if (body.action === 'delete' && typeof body.id === 'string') {
        const deletedId = body.id
        setSelectedImages((previous) => { const next = new Set(previous); next.delete(deletedId); return next })
        await mutate((current) => current ? { ...current, sortImages: current.sortImages.filter((image) => image.id !== deletedId) } : current, { revalidate: false })
      }
      setConfirmDelete(null)
      setConfirmDeleteFolder(null)
      if (body.action === 'move' && Array.isArray(body.ids)) {
        const movedIds = new Set(body.ids.filter((id): id is string => typeof id === 'string'))
        await mutate((current) => current ? { ...current, sortImages: current.sortImages.filter((image) => !movedIds.has(image.id)) } : current, { revalidate: false })
      }
      void Promise.allSettled([mutate(), mutateIndex()])
      return true
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'File operation failed')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function deleteSelectedImages() {
    if (!confirmDeleteSelected || busy) return
    setBusy(true)
    setActionError('')
    const deleted = new Set<string>()
    const failed: string[] = []
    try {
      for (const id of confirmDeleteSelected.ids) {
        try {
          const response = await fetch('/api/local-images/actions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', scope: confirmDeleteSelected.scope, id }) })
          if (!response.ok) throw new Error('Delete failed')
          deleted.add(id)
        } catch {
          failed.push(id)
        }
      }
      setSelectedImages(new Set(failed))
      setConfirmDeleteSelected(null)
      await mutate((current) => current ? { ...current, sortImages: current.sortImages.filter((image) => !deleted.has(image.id)) } : current, { revalidate: false })
      void Promise.allSettled([mutate(), mutateIndex()])
      if (failed.length) setActionError(`Could not delete ${failed.length} ${failed.length === 1 ? 'image' : 'images'}. ${deleted.size} deleted. Refresh the folder before retrying; some files may already have been removed.`)
    } finally {
      setBusy(false)
    }
  }

  async function scanSelectedFolder(folderToScan = selectedDuplicateFolder) {
    if (folderToScan === null) return
    setDuplicateScanRequested(true)
    setStartingScan(true)
    setActionError('')
    try {
      const response = await fetch('/api/local-images/index', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'scan', folder: folderToScan }),
      })
      const result = await response.json() as IndexStatus & { error?: string }
      if (!response.ok) throw new Error(result.error || 'Could not scan the selected destination folder')
      setSelectedDuplicateFolder(folderToScan)
      indexScanActive.current = result.status === 'scanning'
      if (result.indexedScope === 'destination' && result.indexedFolder === folderToScan) setDuplicateScanRequested(false)
      setShowFolderPicker(false)
      await Promise.all([mutateIndex(result, false), mutate()])
    } catch (caught) {
      setDuplicateScanRequested(false)
      setActionError(caught instanceof Error ? caught.message : 'Could not scan the selected destination folder')
    } finally {
      setStartingScan(false)
    }
  }

  async function rebuildIndex() {
    if (selectedDuplicateFolder === null) return
    setRebuilding(true)
    setActionError('')
    try {
      const response = await fetch('/api/local-images/index', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rebuild', folder: selectedDuplicateFolder }),
      })
      const result = await response.json() as IndexStatus
      if (!response.ok) throw new Error((result as IndexStatus & { error?: string }).error || 'Could not rebuild the folder index')
      setConfirmRebuild(false)
      indexScanActive.current = true
      setShowFolderPicker(false)
      await Promise.all([mutateIndex(result, false), mutate()])
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'Could not rebuild the folder index')
    } finally {
      setRebuilding(false)
    }
  }

  async function controlIndex(action: 'pause' | 'resume' | 'stop') {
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

  useEffect(() => {
    if (duplicateScanRequested && selectedDuplicateFolder !== null && indexStatus?.indexedScope === 'destination' && indexStatus.indexedFolder === selectedDuplicateFolder) {
      setDuplicateScanRequested(false)
    }
  }, [duplicateScanRequested, indexStatus?.indexedScope, indexStatus?.indexedFolder, selectedDuplicateFolder])

  if (isLoading && !data) return <main className="workspace-backdrop flex h-screen items-center justify-center p-6 text-sm text-[var(--workspace-foreground)]"><div className="workspace-glass flex items-center gap-3 rounded-xl px-6 py-5"><LoaderCircle className="animate-spin text-[var(--workspace-accent)]" size={18} aria-hidden="true" /> Connecting to local image folders…</div></main>
  if (error && !data) return <SetupState message={error.message} />
  if (data && !data.ready) return <SetupState message={data.error || 'The expected image folders were not found.'} />

  return (
    <main className="workspace-backdrop h-screen overflow-hidden p-1.5 text-[var(--workspace-foreground)] selection:bg-[var(--workspace-accent)] selection:text-[var(--workspace-base)] sm:p-2">
      <div className="workspace-glass flex h-full flex-col overflow-hidden rounded-xl p-1.5 sm:p-2">
        <header className="mb-2 grid shrink-0 grid-cols-2 items-center gap-1 border-b border-[var(--workspace-accent)]/15 pb-2" aria-label="Workspace controls">
          <button type="button" onClick={() => setMode('sort')} aria-pressed={mode === 'sort'} className={`flex min-w-0 items-center justify-center gap-2 rounded-lg px-2 py-2.5 text-xs font-medium transition sm:px-3 sm:text-sm ${mode === 'sort' ? 'bg-[#3d71e8] text-white' : 'text-white/55 hover:bg-white/5 hover:text-white'}`}><ListFilter size={15} aria-hidden="true" /><span>Sort</span><span className="rounded bg-black/15 px-1.5 py-0.5 font-mono text-[10px]">{mode === 'sort' ? currentSortImages.length : (data?.counts?.sandbox ?? 0)}</span></button>
          <button type="button" onClick={() => { setMode('duplicates'); if (selectedDuplicateFolder === null) { if (indexStatus?.indexedScope === 'destination' && indexStatus.indexedFolder) setSelectedDuplicateFolder(indexStatus.indexedFolder); else setShowFolderPicker(true) } }} aria-pressed={mode === 'duplicates'} className={`flex min-w-0 items-center justify-center gap-2 rounded-lg px-2 py-2.5 text-xs font-medium transition sm:px-3 sm:text-sm ${mode === 'duplicates' ? 'bg-[#3d71e8] text-white' : 'text-white/55 hover:bg-white/5 hover:text-white'}`}><Copy size={15} aria-hidden="true" /><span>Duplicates</span><span className="rounded bg-black/15 px-1.5 py-0.5 font-mono text-[10px]">{selectedIndexStatus?.total.toLocaleString() ?? 0}</span></button>
        </header>

        {mode === 'sort' && sortLocation.scope === 'sandbox' && indexStatus?.indexedScope === 'source' && indexStatus.indexedFolder === sortLocation.folder && ['scanning', 'paused', 'stopped'].includes(indexStatus.status) && <IndexProgress index={indexStatus} folderRoot={sourceFolderName} controlAction={indexControlAction} onPause={() => void controlIndex('pause')} onResume={() => void controlIndex('resume')} onStop={() => void controlIndex('stop')} />}
        {mode === 'duplicates' && selectedIndexStatus && ['scanning', 'paused', 'stopped'].includes(selectedIndexStatus.status) && <IndexProgress index={selectedIndexStatus} folderRoot={destinationFolderName} controlAction={indexControlAction} onPause={() => void controlIndex('pause')} onResume={() => void controlIndex('resume')} onStop={() => void controlIndex('stop')} />}
        {mode === 'duplicates' && selectedIndexStatus?.status === 'error' && <div role="alert" className="mb-2 flex shrink-0 items-center justify-between gap-3 rounded-md border border-[var(--workspace-accent)]/40 bg-[var(--workspace-accent)]/10 px-3 py-2 text-xs text-[var(--workspace-accent-light)]"><span>The SHA-256 index for this folder could not be built: {selectedIndexStatus.error || 'unknown error'}.</span><button type="button" onClick={() => setConfirmRebuild(true)} disabled={rebuilding} title="Retry selected folder scan" aria-label="Retry selected folder scan" className="flex shrink-0 items-center gap-2 rounded-md border border-white/20 bg-[var(--workspace-foreground)] px-2.5 py-1.5 font-medium text-[var(--workspace-base)] hover:bg-white disabled:opacity-50"><RefreshCw size={13} /> Retry</button></div>}
        {mode === 'duplicates' && selectedIndexStatus?.status === 'ready' && selectedIndexStatus.failed > 0 && <div className="mb-2 flex shrink-0 items-start gap-2 rounded-md border border-[var(--workspace-accent)]/20 bg-[var(--workspace-accent)]/5 px-3 py-2 text-xs text-[var(--workspace-accent-light)]"><details className="min-w-0 flex-1"><summary className="cursor-pointer">{selectedIndexStatus.failed} unreadable image{selectedIndexStatus.failed === 1 ? '' : 's'} could not be indexed and were skipped — show files</summary><ul className="mt-2 max-h-28 space-y-1 overflow-y-auto text-white/65">{(data?.unreadableImages ?? []).map((image) => <li key={image.path} className="break-all"><span className="text-[var(--workspace-accent-light)]">{image.scope}</span> · {image.path}</li>)}</ul></details><button type="button" onClick={() => setConfirmRebuild(true)} disabled={rebuilding} title="Retry selected folder scan" aria-label="Retry selected folder scan" className="flex shrink-0 items-center gap-2 rounded-md border border-white/20 bg-[var(--workspace-foreground)] px-2.5 py-1.5 font-medium text-[var(--workspace-base)] hover:bg-white disabled:opacity-50"><RefreshCw size={13} /> Retry</button></div>}
        {actionError && <p role="alert" className="mb-2 shrink-0 rounded-md border border-[var(--workspace-accent)]/40 bg-[var(--workspace-accent)]/10 px-3 py-2 text-xs text-[var(--workspace-accent-light)]">{actionError}</p>}

        <section className="flex min-h-0 flex-1 flex-col">
          {mode === 'duplicates' ? (
            selectedDuplicateFolder !== null && selectedIndexStatus ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="mb-3 flex shrink-0 items-center justify-between gap-3 rounded-md border border-[var(--workspace-accent)]/20 bg-[var(--workspace-accent)]/5 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[var(--workspace-accent-light)]">{selectedIndexStatus.status === 'ready' ? 'Selected folder' : selectedIndexStatus.finalizing ? 'Renumbering folder' : 'Scanning folder'} · {selectedDuplicateFolder === '.' ? destinationFolderName : `${destinationFolderName}/${selectedDuplicateFolder}`}</p>
                  <p className="mt-0.5 text-[10px] text-white/45">{selectedIndexStatus.total.toLocaleString()} images · includes subfolders · exact SHA-256 matches only{selectedIndexStatus.status === 'ready' && selectedIndexStatus.renamed !== undefined ? ` · ${selectedIndexStatus.renamed.toLocaleString()} renamed` : ''}</p>
                </div>
                <button type="button" disabled={selectedIndexStatus.status === 'scanning' || startingScan} onClick={() => setShowFolderPicker(true)} className="shrink-0 rounded-md border border-white/10 px-2.5 py-1.5 text-[11px] font-medium text-white/65 hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40">Change folder</button>
              </div>
              {selectedIndexStatus.finalizing ? <EmptyState title="Renumbering folder images" detail="The scan is complete. Supported images are being renamed sequentially before duplicate results appear." /> : nextDuplicate && duplicateMatch ? <div className="grid min-h-0 flex-1 grid-cols-2 gap-3"><ImagePanel image={nextDuplicate} label="DUPLICATE CANDIDATE" tone="blue" onDelete={() => setConfirmDelete({ scope: 'destination', image: nextDuplicate })} onMissing={() => void mutate()} /><ImagePanel image={duplicateMatch} label="EXACT SHA-256 MATCH" tone="gold" onDelete={() => setConfirmDelete({ scope: 'destination', image: duplicateMatch })} onMissing={() => void mutate()} /></div> : selectedIndexStatus.status === 'ready' ? <EmptyState title="No duplicate images found" detail="No exact SHA-256 matches remain in this folder and its subfolders." /> : <EmptyState title="Preparing the folder index" detail="Only the selected destination folder and its subfolders are being scanned." />}
              <div className="mt-3 grid shrink-0 grid-cols-2 gap-3 border-t border-white/10 pt-3"><button disabled={!nextDuplicate || !duplicateMatch || selectedIndexStatus.status !== 'ready' || busy} onClick={() => nextDuplicate && setConfirmDelete({ scope: 'destination', image: nextDuplicate })} className="flex items-center justify-center gap-2 rounded-md border border-[var(--workspace-accent)]/50 px-3 py-3 text-sm font-medium text-[var(--workspace-accent-light)] transition hover:bg-[var(--workspace-accent)]/10 disabled:opacity-40"><Trash2 size={16} /> Delete duplicate</button><button disabled={!nextDuplicate || !duplicateMatch || selectedIndexStatus.status !== 'ready' || busy} onClick={() => nextDuplicate && operate({ action: 'keep', scope: 'destination', id: nextDuplicate.id })} className="flex items-center justify-center gap-2 rounded-md bg-[var(--workspace-accent)] px-3 py-3 text-sm font-semibold text-[var(--workspace-base)] transition hover:bg-[var(--workspace-accent-light)] disabled:opacity-40"><Check size={16} /> Keep</button></div>
            </div>
            ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4">
              <EmptyState title={duplicateScanRequested ? 'Waiting to scan destination folder' : selectedDuplicateFolder ? 'Destination folder selected' : 'Choose a destination folder'} detail={duplicateScanRequested ? 'The current Sort index will stop first; your selected folder will then be scanned in the background.' : selectedDuplicateFolder ? `Selected ${selectedDuplicateFolder === '.' ? destinationFolderName : `${destinationFolderName}/${selectedDuplicateFolder}`}. Choose a folder to start its duplicate scan.` : `Select a folder inside ${destinationFolderName}. Only that folder and its subfolders are checked for exact SHA-256 duplicates.`} />
              <button type="button" onClick={() => setShowFolderPicker(true)} className="shrink-0 rounded-md bg-[var(--workspace-accent)] px-4 py-2.5 text-xs font-semibold text-[var(--workspace-base)] transition hover:bg-[var(--workspace-accent-light)]">{selectedDuplicateFolder ? 'Choose another folder' : 'Choose folder'}</button>
            </div>
            )
          ) : (
            <SortWorkspace
              key={`${sortLocation.scope}:${sortLocation.folder}`}
              images={currentSortImages}
              folders={data?.folders ?? []}
              folderModifiedAt={data?.folderModifiedAt ?? {}}
              sourceCount={currentSortImages.length}
              sourceLocationName={sortLocationName}
              destinationFolderName={destinationFolderName}
              onChooseSourceFolder={() => setShowSortFolderPicker(true)}
              moveDisabled={sortLocation.scope === 'destination' && sortLocation.folder === (folder || '.')}
              folder={folder}
              setFolder={setFolder}
              selectedImages={selectedImages}
              busy={busy}
              onToggleImage={toggleImage}
              onToggleVisibleImages={(ids) => setSelectedImages((previous) => ids.every((id) => previous.has(id)) ? new Set() : new Set(ids))}
              onImageMissing={() => void mutate()}
              onDeleteImage={(image) => setConfirmDelete({ scope: image.scope, image })}
              onDeleteSelected={() => setConfirmDeleteSelected({ scope: sortLocation.scope, ids: [...selectedImages], location: sortLocationName })}
              onCreateFolder={(parent, name) => operate({ action: 'create-folder', folder: parent, name })}
              onDeleteFolder={setConfirmDeleteFolder}
              onMove={(ids, destination) => operate({ action: 'move', sourceScope: sortLocation.scope, ids, folder: destination })}
            />
          )}
        </section>
        {mode === 'sort' && <SortFolderPicker
          open={showSortFolderPicker}
          sourceFolderName={sourceFolderName}
          destinationFolderName={destinationFolderName}
          sourceFolders={data?.sourceFolders ?? []}
          destinationFolders={data?.destinationFolders ?? []}
          scope={sortLocation.scope}
          folder={sortLocation.folder}
          onConfirm={(scope, selectedFolder) => {
            setSortLocation({ scope, folder: selectedFolder })
            setSelectedImages(new Set())
            setShowSortFolderPicker(false)
          }}
          onClose={() => setShowSortFolderPicker(false)}
        />}
        {mode === 'duplicates' && <DuplicateFolderPicker
          open={showFolderPicker}
          destinationFolderName={destinationFolderName}
          folders={data?.destinationFolders ?? []}
          selectedFolder={selectedDuplicateFolder}
          busy={startingScan || (indexStatus?.indexedScope === 'destination' && indexStatus.status === 'scanning')}
          busyLabel={indexStatus?.indexedScope === 'destination' ? 'Indexing selected folder…' : 'Starting scan…'}
          onSelect={setSelectedDuplicateFolder}
          onClose={() => setShowFolderPicker(false)}
          onScan={() => void scanSelectedFolder()}
          onReorganizeAll={() => void scanSelectedFolder('.')}
          error={actionError}
        />}
      </div>
      {confirmDelete && <ConfirmImageDelete image={confirmDelete.image} location={deleteLocationName} busy={busy} error={actionError} onCancel={() => setConfirmDelete(null)} onConfirm={() => void operate({ action: 'delete', scope: confirmDelete.scope, id: confirmDelete.image.id })} />}
      {confirmDeleteSelected && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-5" role="presentation"><div role="dialog" aria-modal="true" aria-labelledby="delete-selected-title" aria-describedby="delete-selected-description" className="w-full max-w-sm rounded-xl border border-white/15 workspace-glass p-5 shadow-2xl"><h2 id="delete-selected-title" className="text-base font-semibold">Delete {confirmDeleteSelected.ids.length} selected {confirmDeleteSelected.ids.length === 1 ? 'image' : 'images'}?</h2><p id="delete-selected-description" className="mt-2 break-words text-sm text-white/60">The selected {confirmDeleteSelected.ids.length === 1 ? 'image' : 'images'} will be permanently deleted from {confirmDeleteSelected.location}, including any selected images in its subfolders.</p><div className="mt-5 grid grid-cols-2 gap-2"><button type="button" autoFocus disabled={busy} onClick={() => setConfirmDeleteSelected(null)} className="rounded-md border border-white/10 px-3 py-2.5 text-sm text-white/70 hover:bg-white/5 disabled:opacity-50">Cancel</button><button type="button" disabled={busy} onClick={() => void deleteSelectedImages()} className="rounded-md bg-[var(--workspace-accent)] px-3 py-2.5 text-sm font-semibold text-[var(--workspace-base)] hover:bg-[var(--workspace-accent-light)] disabled:opacity-50">{busy ? 'Deleting…' : 'Delete selected'}</button></div></div></div>}
      {confirmDeleteFolder && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-5" role="presentation"><div role="dialog" aria-modal="true" aria-labelledby="delete-folder-title" className="w-full max-w-sm rounded-xl border border-white/15 workspace-glass p-5 shadow-2xl"><h2 id="delete-folder-title" className="text-base font-semibold">Delete empty folder?</h2><p className="mt-2 break-all text-sm text-white/55">{confirmDeleteFolder} will be removed if it contains no files or subfolders.</p><div className="mt-5 grid grid-cols-2 gap-2"><button onClick={() => setConfirmDeleteFolder(null)} className="rounded-md border border-white/10 px-3 py-2.5 text-sm text-white/70 hover:bg-white/5">Cancel</button><button disabled={busy} onClick={() => { const folderToDelete = confirmDeleteFolder; if (folderToDelete) void operate({ action: 'delete-folder', folder: folderToDelete }).then((success) => { setConfirmDeleteFolder(null); if (success) setFolder('') }) }} className="rounded-md bg-[var(--workspace-accent)] px-3 py-2.5 text-sm font-semibold text-[var(--workspace-base)] hover:bg-[var(--workspace-accent-light)] disabled:opacity-50">Delete folder</button></div></div></div>}
      {confirmRebuild && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-5" role="presentation"><div role="dialog" aria-modal="true" aria-labelledby="rebuild-title" className="w-full max-w-sm rounded-xl border border-white/15 workspace-glass p-5 shadow-2xl"><h2 id="rebuild-title" className="text-base font-semibold">Rebuild the selected folder index?</h2><p className="mt-2 text-sm leading-5 text-white/60">This clears the cached SHA-256 fingerprints and scans only the selected folder and its subfolders again. After scanning, supported image files are renumbered by creation date within each folder; extensions are preserved.</p><div className="mt-5 grid grid-cols-2 gap-2"><button type="button" onClick={() => setConfirmRebuild(false)} disabled={rebuilding} className="rounded-md border border-white/10 px-3 py-2.5 text-sm text-white/70 hover:bg-white/5 disabled:opacity-50">Cancel</button><button type="button" onClick={() => void rebuildIndex()} disabled={rebuilding || selectedIndexStatus?.status === 'scanning'} className="flex items-center justify-center gap-2 rounded-md bg-[var(--workspace-foreground)] px-3 py-2.5 text-sm font-semibold text-[var(--workspace-base)] hover:bg-white disabled:opacity-50">{rebuilding ? <><RefreshCw size={14} className="animate-spin" /> Rebuilding…</> : 'Rebuild folder index'}</button></div></div></div>}
    </main>
  )
}

function ConfirmImageDelete({ image, location, busy, error, onCancel, onConfirm }: { image: LocalImage; location: string; busy: boolean; error: string; onCancel: () => void; onConfirm: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialogRef.current?.showModal() }, [])
  return <dialog ref={dialogRef} aria-labelledby="delete-title" aria-describedby="delete-description" onCancel={(event) => { event.preventDefault(); if (!busy) onCancel() }} className="m-auto w-[min(calc(100vw-2rem),24rem)] rounded-xl border border-white/15 workspace-glass p-5 text-[var(--workspace-foreground)] shadow-2xl backdrop:bg-black/70">
    <h2 id="delete-title" className="text-base font-semibold">Are you sure you want to delete this image?</h2>
    <p id="delete-description" className="mt-1 break-all text-sm text-white/55">{image.name} will be permanently deleted from {location}.</p>
    {error && <p role="alert" className="mt-2 text-sm text-[var(--workspace-accent-light)]">{error}</p>}
    <div className="mt-5 grid grid-cols-2 gap-2">
      <button type="button" autoFocus disabled={busy} onClick={onCancel} className="rounded-md border border-white/10 px-3 py-2.5 text-sm text-white/70 hover:bg-white/5 disabled:opacity-50">Cancel</button>
      <button type="button" disabled={busy} onClick={onConfirm} className="rounded-md bg-[var(--workspace-accent)] px-3 py-2.5 text-sm font-semibold text-[var(--workspace-base)] hover:bg-[var(--workspace-accent-light)] disabled:opacity-50">{busy ? 'Deleting…' : 'Delete image'}</button>
    </div>
  </dialog>
}

function IndexProgress({ index, folderRoot, controlAction, onPause, onResume, onStop }: { index: IndexStatus; folderRoot: string; controlAction: 'pause' | 'resume' | 'stop' | null; onPause: () => void; onResume: () => void; onStop: () => void }) {
  const selectedPath = index.indexedFolder === '.' ? folderRoot : `${folderRoot}/${index.indexedFolder || ''}`
  const detail = index.finalizing
    ? 'Scan complete; assigning sequential filenames…'
    : index.total
      ? `${index.processed.toLocaleString()} of ${index.total.toLocaleString()} images indexed`
      : index.status === 'stopped'
      ? 'Stopped before folder discovery completed'
      : index.status === 'paused'
        ? 'Folder discovery paused'
        : 'Finding images in the selected folder…'
  const paused = index.status === 'paused'
  const stopped = index.status === 'stopped'
  const resumable = paused || stopped
  const pausing = Boolean(index.pauseRequested) || controlAction === 'pause'
  const resuming = controlAction === 'resume'
  const stopping = Boolean(index.stopRequested) || controlAction === 'stop'
  const controlPending = pausing || resuming || stopping
  const stateLabel = index.finalizing ? 'Renumbering folder images' : stopping ? 'Stopping folder index' : paused ? 'Folder index paused' : stopped ? 'Folder index stopped' : 'Building SHA-256 index'

  return <section className="mb-2 shrink-0 rounded-lg border border-[var(--workspace-accent)]/20 bg-[var(--workspace-accent)]/5 px-3 py-2.5" aria-label="Selected folder SHA-256 index progress" aria-live="polite">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs">
      <span className="font-medium text-[var(--workspace-accent-light)]">{stateLabel} · {selectedPath}</span>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="font-mono text-white/55">{detail}</span>
        <button type="button" onClick={resumable ? onResume : onPause} disabled={controlPending || Boolean(index.finalizing)} aria-label={resumable ? 'Resume folder index' : 'Pause folder index'} className="flex items-center gap-1.5 rounded-md border border-[var(--workspace-accent)]/30 px-2 py-1 text-[11px] font-medium text-[var(--workspace-accent-light)] transition hover:bg-[var(--workspace-accent)]/10 disabled:cursor-wait disabled:opacity-60">
          {pausing || resuming ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : resumable ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
          {resuming ? 'Resuming…' : pausing ? 'Pausing…' : resumable ? 'Resume' : 'Pause'}
        </button>
        {index.status === 'scanning' && !index.finalizing && <button type="button" onClick={onStop} disabled={controlPending} aria-label={stopping ? 'Stopping folder index' : 'Stop folder index'} title="Stop indexing and keep completed work" className="flex items-center gap-1.5 rounded-md border border-[var(--workspace-accent)]/40 px-2 py-1 text-[11px] font-medium text-[var(--workspace-accent-light)] transition hover:bg-[var(--workspace-accent)]/10 disabled:cursor-wait disabled:opacity-60">
          {stopping ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : <X size={13} aria-hidden="true" />}
          {stopping ? 'Stopping…' : 'Stop'}
        </button>}
      </div>
    </div>
    <div className="h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Folder indexing progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={index.percent}>
      <div className="h-full rounded-full bg-[var(--workspace-accent)] transition-[width] duration-300" style={{ width: `${index.percent}%` }} />
    </div>
    <p className="mt-1.5 text-[10px] text-white/40">{index.indexedScope === 'source' ? 'The selected source folder and its subfolders are scanned without pulling in other folders. Unchanged images may be reused.' : 'New scans reread every image in the selected folder and its subfolders; resuming keeps completed work.'} {index.failed ? `${index.failed} unreadable image${index.failed === 1 ? '' : 's'} skipped.` : ''}</p>
  </section>
}

function ImagePanel({ image, label, tone, onDelete, onMissing }: { image: LocalImage; label: string; tone: 'blue' | 'gold'; onDelete?: () => void; onMissing: () => void }) {
  return <div className="relative min-h-0 overflow-hidden rounded-lg border border-white/10 bg-[var(--workspace-base)]"><img src={image.url} alt={`${image.name} ${label.toLowerCase()}`} onError={onMissing} className="size-full object-contain" /><span className={`absolute left-2 right-12 top-2 truncate rounded px-2 py-1 font-mono text-[9px] tracking-[0.12em] ${tone === 'blue' ? 'bg-[#3d71e8] text-white' : 'bg-[var(--workspace-accent)] text-[var(--workspace-base)]'}`}>{label} · {image.name}</span>{onDelete && <button type="button" aria-label={`Delete image ${image.name}`} onClick={onDelete} className="absolute right-2 top-2 rounded-md border border-[var(--workspace-accent)]/60 bg-[var(--workspace-base)]/85 p-2 text-[var(--workspace-accent-light)] transition hover:bg-[var(--workspace-accent)]/20"><Trash2 size={15} /></button>}</div>
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-white/15 bg-[var(--workspace-base)] px-6 text-center"><p className="text-sm font-semibold text-white/80">{title}</p><p className="mt-1 text-xs text-white/45">{detail}</p></div>
}

function SetupState({ message }: { message: string }) {
  return <main className="workspace-backdrop flex min-h-screen items-center justify-center p-6 text-[var(--workspace-foreground)]"><section className="w-full max-w-xl rounded-xl border border-white/10 workspace-glass p-6"><h1 className="text-lg font-semibold text-[var(--workspace-accent)]">Connect your local image folders</h1><p className="mt-2 text-sm leading-6 text-white/65">This app needs to run on your computer to access files. The project folder and the <code className="text-white">1_Source</code> and <code className="text-white">2_Destination</code> folders should all be inside the same Image Sorter folder.</p><p className="mt-3 rounded-md border border-[var(--workspace-accent)]/20 bg-[var(--workspace-accent)]/5 p-3 text-xs text-white/55">{message}</p><p className="mt-3 text-xs leading-5 text-white/45">Set <code>IMAGE_SORTER_ROOT</code> to the full path of the Image Sorter folder before starting the app. Supported images and GIFs are scanned recursively; video files are ignored. GIF previews use their first frame.</p></section></main>
}
