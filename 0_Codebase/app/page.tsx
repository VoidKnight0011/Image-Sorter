'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { Check, ChevronDown, Copy, FolderPlus, ListFilter, LoaderCircle, Trash2, X } from 'lucide-react'

type ImageScope = 'sandbox' | 'staged' | 'destination'
type LocalImage = { id: string; name: string; scope: ImageScope; url: string; size: number; modifiedAt: string; historyKey: string }
type FolderNode = { name: string; path: string; children: FolderNode[] }
type DuplicatePair = { current: LocalImage; match: LocalImage; distance: number }
type IndexStatus = { status: 'scanning' | 'ready' | 'error'; processed: number; total: number; failed: number; percent: number; error?: string }
type ImageData = { ready: boolean; error?: string; sandbox: LocalImage[]; staged: LocalImage[]; counts: { sandbox: number; staged: number; destination: number }; folders: string[]; historyKeys: string[]; duplicatePairs: DuplicatePair[]; index: IndexStatus; sourceFolder?: string }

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

function makeFolderTree(paths: string[]): FolderNode[] {
  const roots: FolderNode[] = []
  for (const folderPath of paths) {
    let children = roots
    let parentPath = ''
    for (const name of folderPath.split('/')) {
      parentPath = parentPath ? `${parentPath}/${name}` : name
      let node = children.find((item) => item.name === name)
      if (!node) {
        node = { name, path: parentPath, children: [] }
        children.push(node)
      }
      children = node.children
    }
  }
  return roots
}

export default function Page() {
  const { data, error, isLoading, mutate } = useSWR<ImageData>('/api/local-images', fetcher, { revalidateOnFocus: true })
  const { data: liveIndex } = useSWR<IndexStatus>('/api/local-images/index', statusFetcher, {
    refreshInterval: (latestStatus) => latestStatus?.status === 'scanning' ? 1500 : 30000,
    revalidateOnFocus: true,
    onSuccess: (status) => { if (status.status === 'ready') void mutate() },
  })
  const indexStatus = liveIndex ?? data?.index
  const [mode, setMode] = useState<'duplicates' | 'sort'>('duplicates')
  const [selectedImages, setSelectedImages] = useState<Set<string>>(new Set())
  const [folder, setFolder] = useState('')
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set())
  const [confirmDelete, setConfirmDelete] = useState<{ scope: ImageScope; image: LocalImage; historyScope?: ImageScope; historyId?: string } | null>(null)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')

  const sandbox = data?.sandbox ?? []
  const staged = data?.staged ?? []
  const duplicatePair = data?.duplicatePairs?.[0]
  const nextDuplicate = sandbox[0]
  const duplicateMatch = duplicatePair?.current.id === nextDuplicate?.id ? duplicatePair?.match : undefined
  const selectedCount = selectedImages.size
  const currentSortImages = useMemo(() => staged.slice(0, 5), [staged])
  const tree = useMemo(() => makeFolderTree(data?.folders ?? []), [data?.folders])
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
      await mutate()
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'File operation failed')
    } finally {
      setBusy(false)
    }
  }

  function toggleImage(id: string) {
    setSelectedImages((previous) => {
      const next = new Set(previous)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  const duplicateStats = data?.ready ? <><span>Files: <strong className="text-white/75">{data.counts.sandbox}</strong></span><span>Staged: <strong className="text-[#56c28c]">{data.counts.staged}</strong></span><span>Completion: <strong className="text-[#e5b84b]">{completionPercent}%</strong></span></> : null

  if (isLoading && !data) return <main className="flex h-screen items-center justify-center bg-[#071110] text-sm text-white/60"><LoaderCircle className="mr-2 animate-spin" size={16} /> Connecting to local image folders…</main>
  if (error && !data) return <SetupState message={error.message} />
  if (data && !data.ready) return <SetupState message={data.error || 'The expected image folders were not found.'} />

  return (
    <main className="h-screen overflow-hidden bg-[#071110] text-[#f7f4e9] selection:bg-[#e5b84b] selection:text-[#071110]">
      <div className="mx-auto flex h-full max-w-[1500px] flex-col px-5 py-5 lg:px-8 lg:py-6">
        <div className="mb-3 grid shrink-0 grid-cols-2 rounded-lg border border-white/10 bg-[#10201d] p-1" role="tablist" aria-label="Workspace mode">
          <button onClick={() => setMode('duplicates')} role="tab" aria-selected={mode === 'duplicates'} className={`flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition ${mode === 'duplicates' ? 'bg-[#e5b84b] text-[#071110]' : 'text-white/55 hover:text-white'}`}><Copy size={15} />Duplicates <span className="rounded bg-black/15 px-1.5 py-0.5 font-mono text-[10px]">{data?.counts?.sandbox ?? 0}</span></button>
          <button onClick={() => setMode('sort')} role="tab" aria-selected={mode === 'sort'} className={`flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition ${mode === 'sort' ? 'bg-[#3d71e8] text-white' : 'text-white/55 hover:text-white'}`}><ListFilter size={15} />Sort <span className="rounded bg-black/15 px-1.5 py-0.5 font-mono text-[10px]">{data?.counts?.staged ?? 0}</span></button>
        </div>

        {mode === 'duplicates' && data?.ready && <div className="mb-3 flex shrink-0 items-center justify-center gap-4 rounded-lg border border-white/10 bg-[#0d1b19] px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-white/45">{duplicateStats}</div>}
        {indexStatus?.status === 'scanning' && <IndexProgress index={indexStatus} />}
        {indexStatus?.status === 'error' && <p role="alert" className="mb-2 shrink-0 rounded-md border border-[#e06a5f]/40 bg-[#e06a5f]/10 px-3 py-2 text-xs text-[#f28b80]">The image index could not be refreshed: {indexStatus.error || 'unknown error'}. The app will retry automatically.</p>}
        {indexStatus?.status === 'ready' && indexStatus.failed > 0 && <p role="status" className="mb-2 shrink-0 rounded-md border border-[#e5b84b]/20 bg-[#e5b84b]/5 px-3 py-2 text-xs text-[#f1ce68]">{indexStatus.failed} unreadable image{indexStatus.failed === 1 ? '' : 's'} could not be indexed and were skipped.</p>}
        {actionError && <p role="alert" className="mb-2 shrink-0 rounded-md border border-[#e06a5f]/40 bg-[#e06a5f]/10 px-3 py-2 text-xs text-[#f28b80]">{actionError}</p>}

        <section className="flex min-h-0 flex-1 flex-col rounded-xl border border-white/10 bg-[#0d1b19] p-3 sm:p-4">
          {mode === 'duplicates' ? (
            <>
              {nextDuplicate ? <div className="grid min-h-0 flex-1 grid-cols-2 gap-3"><ImagePanel image={nextDuplicate} label="CURRENT" tone="blue" />{indexStatus?.status !== 'ready' ? <div className="flex min-h-0 items-center justify-center rounded-lg border border-dashed border-white/15 bg-[#091513] px-6 text-center text-sm text-white/50">Duplicate results are available after the image index finishes.</div> : duplicateMatch ? <ImagePanel image={duplicateMatch} label={`POSSIBLE MATCH${data?.historyKeys.includes(duplicateMatch.historyKey) ? ' · REVIEWED BEFORE' : ''} · ${duplicatePair?.distance}/64`} tone="gold" /> : <div className="flex min-h-0 items-center justify-center rounded-lg border border-dashed border-white/15 bg-[#091513] px-6 text-center text-sm text-white/50">No similar image found in the indexed folders.</div>}</div> : indexStatus?.status === 'ready' ? <EmptyState title="No images left to review" detail={`Your ${data?.sourceFolder || 'sandbox'} folder has no supported images.`} /> : <EmptyState title="Preparing the image index" detail="The first scan is finding and fingerprinting your images. You can use Sort while it runs." />}
              <div className="mt-3 grid shrink-0 grid-cols-2 gap-3 border-t border-white/10 pt-3"><button disabled={!nextDuplicate || !duplicateMatch || indexStatus?.status !== 'ready' || busy} onClick={() => nextDuplicate && setConfirmDelete({ scope: 'sandbox', image: nextDuplicate, historyScope: duplicateMatch?.scope, historyId: duplicateMatch?.id })} className="flex items-center justify-center gap-2 rounded-md border border-[#e06a5f]/50 px-3 py-3 text-sm font-medium text-[#f28b80] transition hover:bg-[#e06a5f]/10 disabled:opacity-40"><Trash2 size={16} /> Delete duplicate</button><button disabled={!nextDuplicate || busy} onClick={() => nextDuplicate && operate({ action: 'stage', ids: [nextDuplicate.id] })} className="flex items-center justify-center gap-2 rounded-md bg-[#56c28c] px-3 py-3 text-sm font-semibold text-[#071110] transition hover:bg-[#6ed39f] disabled:opacity-40"><Check size={16} /> Keep & stage</button></div>
            </>
          ) : (
            <>
              <div className="flex min-h-0 flex-1 items-stretch gap-2 overflow-hidden rounded-lg bg-[#091513] p-2">{currentSortImages.length ? currentSortImages.map((image) => { const selected = selectedImages.has(image.id); return <article key={image.id} className={`relative min-w-0 flex-1 overflow-hidden rounded-md border ${selected ? 'ring-4 ring-[#56c28c]' : 'border-white/10 opacity-80'}`}><button type="button" aria-label={`Select ${image.name}`} aria-pressed={selected} onClick={() => toggleImage(image.id)} className="absolute inset-0 size-full"><img src={image.url} alt={image.name} className="size-full object-cover" /></button><button type="button" aria-label={`Delete ${image.name}`} onClick={() => setConfirmDelete({ scope: 'staged', image })} className="absolute right-2 top-2 z-10 rounded-md border border-[#e06a5f]/60 bg-[#071110]/85 p-2 text-[#f28b80] hover:bg-[#e06a5f]/20"><Trash2 size={15} /></button>{selected && <span className="pointer-events-none absolute bottom-2 left-2 z-10 rounded bg-[#56c28c] px-2 py-1 text-[10px] font-semibold text-[#071110]">Selected</span>}</article> }) : <EmptyState title="Staging is empty" detail="Review sandbox images in Duplicates to add them here." />}</div>
              <div className="mt-3 shrink-0 border-t border-white/10 pt-3"><div className="mb-2 flex items-center justify-between gap-3"><p className="text-sm font-medium">Move to:</p><span className="truncate text-right text-sm font-semibold text-[#e5b84b]">{folder || '2_Destination'}</span></div><p className="mb-2 text-[10px] text-white/40">Moved files are named {folder ? folder.split('/').pop() : '2_Destination'}_N with the original extension.</p><div className="max-h-28 overflow-y-auto rounded-md border border-white/10 bg-[#091513] p-1.5">{tree.length ? <FolderTree nodes={tree} depth={0} expanded={expandedFolders} setExpanded={setExpandedFolders} folder={folder} setFolder={setFolder} /> : <p className="px-3 py-2 text-xs text-white/45">No destination folders yet. Create one below.</p>}</div>
                {creatingFolder ? <form className="mt-2 flex gap-2" onSubmit={(event) => { event.preventDefault(); void operate({ action: 'create-folder', folder, name: folderName }).then(() => { setCreatingFolder(false); setFolderName('') }) }}><input autoFocus aria-label="New folder name" value={folderName} onChange={(event) => setFolderName(event.target.value)} className="min-w-0 flex-1 rounded-md border border-white/15 bg-[#091513] px-3 py-2 text-xs text-white outline-none focus:border-[#e5b84b]" placeholder="Folder name" /><button disabled={busy || !folderName.trim()} className="rounded-md bg-[#e5b84b] px-3 text-xs font-semibold text-[#071110] disabled:opacity-40">Create</button><button type="button" onClick={() => { setCreatingFolder(false); setFolderName('') }} className="rounded-md border border-white/10 px-2 text-white/60"><X size={14} /></button></form> : <button onClick={() => setCreatingFolder(true)} className="mt-2 flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-white/15 px-3 py-2.5 text-xs text-white/45 hover:border-[#e5b84b]/50 hover:text-[#e5b84b]"><FolderPlus size={14} /> Create folder</button>}
                <button disabled={!selectedCount || busy || (data?.counts?.staged ?? 0) === 0} onClick={() => void operate({ action: 'move', ids: [...selectedImages], folder })} className="mt-2 w-full rounded-md bg-[#3d71e8] px-8 py-2.5 text-sm font-semibold text-white transition hover:bg-[#5684ed] disabled:cursor-not-allowed disabled:opacity-40">{busy ? 'Moving…' : selectedCount ? `Move ${selectedCount} selected` : 'Select images to move'}</button>
              </div>
            </>
          )}
        </section>
      </div>
      {confirmDelete && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-5" role="presentation"><div role="dialog" aria-modal="true" aria-labelledby="delete-title" className="w-full max-w-sm rounded-xl border border-white/15 bg-[#10201d] p-5 shadow-2xl"><div className="flex items-start justify-between gap-4"><div><h2 id="delete-title" className="text-base font-semibold">Are you sure you want to delete this image?</h2><p className="mt-1 break-all text-sm text-white/55">{confirmDelete.image.name} will be permanently deleted from {confirmDelete.scope}.</p>{confirmDelete.historyScope === 'sandbox' && <p className="mt-2 text-xs leading-5 text-[#56c28c]">The matching original will be moved to staged automatically.</p>}</div><button onClick={() => setConfirmDelete(null)} aria-label="Close delete confirmation" className="rounded-md p-1.5 text-white/50 hover:bg-white/10 hover:text-white"><X size={16} /></button></div><div className="mt-5 grid grid-cols-2 gap-2"><button onClick={() => setConfirmDelete(null)} className="rounded-md border border-white/10 px-3 py-2.5 text-sm text-white/70 hover:bg-white/5">Cancel</button><button disabled={busy} onClick={() => confirmDelete && void operate({ action: 'delete', scope: confirmDelete.scope, id: confirmDelete.image.id, historyScope: confirmDelete.historyScope, historyId: confirmDelete.historyId })} className="rounded-md bg-[#e06a5f] px-3 py-2.5 text-sm font-semibold text-white hover:bg-[#ef7b70] disabled:opacity-50">Delete image</button></div></div></div>}
    </main>
  )
}

function FolderTree({ nodes, depth, expanded, setExpanded, folder, setFolder }: { nodes: FolderNode[]; depth: number; expanded: Set<string>; setExpanded: (value: Set<string>) => void; folder: string; setFolder: (value: string) => void }) {
  return <>{nodes.map((node) => { const hasChildren = node.children.length > 0; const isExpanded = expanded.has(node.path); const shade = depth === 0 ? 'bg-[#e5b84b]/15 text-[#f1ce68]' : depth === 1 ? 'bg-[#a57f2f]/15 text-[#d8b65b]' : depth === 2 ? 'bg-[#705a2d]/20 text-[#c6a957]' : 'bg-[#4e4328]/20 text-[#b8a66e]'; return <div key={node.path}><button onClick={() => { if (hasChildren) setExpanded(new Set(isExpanded ? [...expanded].filter((value) => value !== node.path) : [...expanded, node.path])) }} onDoubleClick={() => setFolder(node.path)} aria-pressed={folder === node.path} className={`flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs transition ${folder === node.path ? `${shade} ring-1 ring-[#e5b84b]/50` : 'text-white/65 hover:bg-white/5 hover:text-white'}`} style={{ paddingLeft: `${10 + depth * 14}px` }}><span>{node.name}</span>{hasChildren && <ChevronDown className={`transition ${isExpanded ? 'rotate-180' : ''}`} size={14} />}</button>{hasChildren && isExpanded && <FolderTree nodes={node.children} depth={depth + 1} expanded={expanded} setExpanded={setExpanded} folder={folder} setFolder={setFolder} />}</div> })}</>
}

function IndexProgress({ index }: { index: IndexStatus }) {
  const detail = index.total
    ? `${index.processed.toLocaleString()} of ${index.total.toLocaleString()} images indexed`
    : 'Discovering images in your folders…'

  return <section className="mb-2 shrink-0 rounded-lg border border-[#e5b84b]/20 bg-[#e5b84b]/5 px-3 py-2.5" aria-label="Image index progress" aria-live="polite">
    <div className="mb-2 flex items-center justify-between gap-3 text-xs">
      <span className="font-medium text-[#f1ce68]">Building the local image index</span>
      <span className="font-mono text-white/55">{detail}</span>
    </div>
    <div className="h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Image indexing progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={index.percent}>
      <div className="h-full rounded-full bg-[#e5b84b] transition-[width] duration-300" style={{ width: `${index.percent}%` }} />
    </div>
    <p className="mt-1.5 text-[10px] text-white/40">Unchanged images are reused on later scans. {index.failed ? `${index.failed} unreadable image${index.failed === 1 ? '' : 's'} skipped.` : 'Duplicate review unlocks when this scan completes.'}</p>
  </section>
}

function ImagePanel({ image, label, tone }: { image: LocalImage; label: string; tone: 'blue' | 'gold' }) {
  return <div className="relative min-h-0 overflow-hidden rounded-lg border border-white/10 bg-[#091513]"><img src={image.url} alt={`${image.name} ${label.toLowerCase()}`} className="size-full object-contain" /><span className={`absolute left-2 top-2 max-w-[90%] truncate rounded px-2 py-1 font-mono text-[9px] tracking-[0.12em] ${tone === 'blue' ? 'bg-[#3d71e8] text-white' : 'bg-[#e5b84b] text-[#071110]'}`}>{label} · {image.name}</span></div>
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-white/15 bg-[#091513] px-6 text-center"><p className="text-sm font-semibold text-white/80">{title}</p><p className="mt-1 text-xs text-white/45">{detail}</p></div>
}

function SetupState({ message }: { message: string }) {
  return <main className="flex min-h-screen items-center justify-center bg-[#071110] p-6 text-[#f7f4e9]"><section className="w-full max-w-xl rounded-xl border border-white/10 bg-[#0d1b19] p-6"><h1 className="text-lg font-semibold text-[#e5b84b]">Connect your local image folders</h1><p className="mt-2 text-sm leading-6 text-white/65">This app needs to run on your computer to access files. The project folder and the <code className="text-white">1_Source</code> and <code className="text-white">2_Destination</code> folders should all be inside the same Image Sorter folder.</p><p className="mt-3 rounded-md border border-[#e5b84b]/20 bg-[#e5b84b]/5 p-3 text-xs text-white/55">{message}</p><p className="mt-3 text-xs leading-5 text-white/45">Set <code>IMAGE_SORTER_ROOT</code> to the full path of the Image Sorter folder before starting the app. The source folder defaults to <code>sandbox</code>; set <code>IMAGE_SORTER_SOURCE_FOLDER</code> to another folder name, such as <code>raw</code>, to change it. Only common still images are scanned; video files are ignored. GIF previews use their first frame.</p></section></main>
}
