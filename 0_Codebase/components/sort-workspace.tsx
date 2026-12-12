'use client'

import { useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ChevronDown, ExternalLink, FolderOpen, FolderPlus, Search, Trash2, X } from 'lucide-react'
import { matchingDestinationFolders } from '@/lib/sort-utils'

type SortImage = { id: string; name: string; scope: 'sandbox' | 'destination'; url: string; size: number; modifiedAt: string; historyKey: string }
export type FolderNode = { name: string; path: string; children: FolderNode[] }

const VISIBLE_IMAGE_LIMIT = 15

type SortWorkspaceProps = {
  images: SortImage[]
  folders: string[]
  folderModifiedAt: Record<string, number>
  sourceCount: number
  sourceLocationName: string
  destinationFolderName: string
  onChooseSourceFolder: () => void
  moveDisabled: boolean
  folder: string
  setFolder: (folder: string) => void
  selectedImages: Set<string>
  busy: boolean
  onToggleImage: (id: string) => void
  onToggleVisibleImages: (ids: string[]) => void
  onImageMissing: () => void
  onDeleteImage: (image: SortImage) => void
  onDeleteSelected: () => void
  onCreateFolder: (folder: string, name: string) => Promise<boolean>
  onDeleteFolder: (folder: string) => void
  onMove: (ids: string[], folder: string) => Promise<boolean>
}

export function filterFolderTree(nodes: FolderNode[], query: string): { nodes: FolderNode[]; expandedPaths: Set<string> } {
  const normalized = query.trim().toLocaleLowerCase()
  if (!normalized) return { nodes, expandedPaths: new Set() }
  const expandedPaths = new Set<string>()
  function visit(items: FolderNode[]): FolderNode[] {
    return items.flatMap((node) => {
      const children = visit(node.children)
      const matches = node.name.toLocaleLowerCase().includes(normalized) || node.path.toLocaleLowerCase().includes(normalized)
      if (!matches && !children.length) return []
      if (children.length) expandedPaths.add(node.path)
      return [{ ...node, children: matches ? node.children : children }]
    })
  }
  return { nodes: visit(nodes), expandedPaths }
}

export function makeFolderTree(paths: string[]): FolderNode[] {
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

export function SortWorkspace({ images, folders, folderModifiedAt, sourceCount, sourceLocationName, destinationFolderName, onChooseSourceFolder, moveDisabled, folder, setFolder, selectedImages, busy, onToggleImage, onToggleVisibleImages, onImageMissing, onDeleteImage, onDeleteSelected, onCreateFolder, onDeleteFolder, onMove }: SortWorkspaceProps) {
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set())
  const [collapsedSearchFolders, setCollapsedSearchFolders] = useState<Set<string>>(new Set())
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [folderSearch, setFolderSearch] = useState('')
  const folderSearchRef = useRef<HTMLInputElement>(null)
  const imageGridRef = useRef<HTMLElement>(null)
  const folderListRef = useRef<HTMLDivElement>(null)
  const moveButtonRef = useRef<HTMLButtonElement>(null)
  const visibleImages = images.slice(0, VISIBLE_IMAGE_LIMIT)
  const allVisibleSelected = visibleImages.length > 0 && visibleImages.every((image) => selectedImages.has(image.id))
  const tree = useMemo(() => makeFolderTree(folders), [folders])
  const searchResults = useMemo(() => matchingDestinationFolders(folders, folderModifiedAt, folderSearch), [folders, folderModifiedAt, folderSearch])
  const searchTree = useMemo(() => makeFolderTree(searchResults), [searchResults])
  const searchExpanded = useMemo(() => {
    const paths = new Set<string>()
    for (const path of searchResults) {
      const parts = path.split('/')
      for (let i = 1; i < parts.length; i++) paths.add(parts.slice(0, i).join('/'))
    }
    for (const path of collapsedSearchFolders) paths.delete(path)
    return paths
  }, [searchResults, collapsedSearchFolders])
  const firstFolderMatch = searchResults[0]

  function focusFolderOption(path: string) {
    window.requestAnimationFrame(() => {
      const options = folderListRef.current?.querySelectorAll<HTMLButtonElement>('[data-sort-folder-option]')
      const option = Array.from(options ?? []).find((candidate) => candidate.dataset.folderPath === path)
      option?.focus()
    })
  }

  function focusMoveButton() {
    window.requestAnimationFrame(() => moveButtonRef.current?.focus())
  }

  function updateFolderSearch(query: string) {
    setFolderSearch(query)
    setCollapsedSearchFolders(new Set())
    if (query.trim()) setFolder(matchingDestinationFolders(folders, folderModifiedAt, query)[0] ?? '')
  }

  function handleFolderSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
    event.preventDefault()
    if (firstFolderMatch) {
      setCollapsedSearchFolders(new Set())
      focusFolderOption(firstFolderMatch)
    }
  }

  async function moveSelectedImages() {
    const moved = await onMove([...selectedImages], folder)
    if (moved) {
      window.requestAnimationFrame(() => {
        const firstImageButton = imageGridRef.current?.querySelector<HTMLButtonElement>('[data-sort-image-select]')
        ;(firstImageButton ?? imageGridRef.current)?.focus()
      })
    }
  }

  async function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const created = await onCreateFolder(folder, folderName)
    if (created) {
      setCreatingFolder(false)
      setFolderName('')
    }
  }

  return <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(38rem,1fr)_minmax(18rem,1fr)] gap-2 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)] lg:grid-rows-1 lg:overflow-hidden">
    <section ref={imageGridRef} aria-label="Source images to sort" tabIndex={-1} className="flex min-h-0 min-w-0 flex-col focus:outline focus:outline-2 focus:outline-[var(--workspace-accent)]">
      <header className="mb-2 flex shrink-0 items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-2">
          <p className="min-w-0 truncate text-xs font-medium text-white/65">Images in <span className="text-white/85">{sourceLocationName}</span> <span className="ml-1 font-mono text-white/40">{sourceCount.toLocaleString()}</span></p>
          <button type="button" onClick={onChooseSourceFolder} aria-label={`Choose folder to sort; currently ${sourceLocationName}`} title="Select folder" className="flex shrink-0 items-center gap-1.5 rounded-md border border-white/10 px-2 py-1.5 text-[10px] font-semibold text-white/60 transition hover:border-[var(--workspace-accent)]/40 hover:text-[var(--workspace-accent)]"><FolderOpen size={14} aria-hidden="true" /><span>Select folder</span></button>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={() => { onToggleVisibleImages(visibleImages.map((image) => image.id)); if (!allVisibleSelected) { folderSearchRef.current?.focus(); folderSearchRef.current?.select() } }} disabled={!visibleImages.length || busy} aria-pressed={allVisibleSelected} aria-label={allVisibleSelected ? 'Deselect all images' : 'Select all shown images'} title={allVisibleSelected ? 'Deselect all images' : 'Select all shown images'} className="shrink-0 rounded-md border border-white/10 px-2 py-1.5 text-[10px] font-semibold text-white/60 transition hover:border-[var(--workspace-accent)]/50 hover:text-[var(--workspace-accent)] focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-[var(--workspace-accent)] disabled:cursor-not-allowed disabled:opacity-40">{allVisibleSelected ? 'Deselect all' : 'Select All'}</button>
          {selectedImages.size > 0 && <button type="button" onClick={onDeleteSelected} disabled={busy} aria-label={`Delete ${selectedImages.size} selected ${selectedImages.size === 1 ? 'image' : 'images'}`} className="flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--workspace-accent)]/60 px-2 py-1.5 text-[10px] font-semibold text-[var(--workspace-accent-light)] hover:bg-[var(--workspace-accent)]/10 focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-[var(--workspace-accent)] disabled:opacity-40"><Trash2 size={13} aria-hidden="true" /> Delete ({selectedImages.size})</button>}
        </div>
      </header>
      {images.length ? <div className="grid min-h-0 flex-1 grid-cols-3 grid-rows-5 gap-2 overflow-hidden lg:grid-cols-5 lg:grid-rows-3">
        {visibleImages.map((image) => {
          const selected = selectedImages.has(image.id)
          return <article key={image.id} className={`relative min-h-0 min-w-0 overflow-hidden rounded-md border bg-black/20 ${selected ? 'border-[var(--workspace-accent)] ring-2 ring-[var(--workspace-accent)]' : 'border-white/10 opacity-90'}`}>
            <button type="button" data-sort-image-select aria-label={`Select ${image.name}`} aria-pressed={selected} title="Click to select; right-click to open in a new tab" onContextMenu={(event) => { event.preventDefault(); window.open(image.url, '_blank', 'noopener,noreferrer') }} onClick={() => { onToggleImage(image.id); folderSearchRef.current?.focus(); folderSearchRef.current?.select() }} className="absolute inset-0 size-full focus:z-20 focus:outline focus:outline-2 focus:outline-offset-[-3px] focus:outline-[var(--workspace-accent)]">
              <img src={image.url} alt={image.name} loading="lazy" onError={onImageMissing} className="size-full object-contain" />
            </button>
            <a href={image.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${image.name} in a new tab`} title="Open image in a new tab" className="absolute left-1.5 top-1.5 z-10 rounded-md border border-white/20 bg-[var(--workspace-base)]/80 p-1.5 text-[var(--workspace-foreground)] transition hover:bg-[var(--workspace-surface)] focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-[var(--workspace-accent)]"><ExternalLink size={14} aria-hidden="true" /></a>
            {!selected && <button type="button" disabled={busy} aria-label={`Delete ${image.name}`} title={`Delete ${image.name}`} onClick={() => onDeleteImage(image)} className="absolute right-1.5 top-1.5 z-10 rounded-md border border-[var(--workspace-accent)]/60 bg-[var(--workspace-base)]/90 p-1.5 text-[var(--workspace-accent-light)] transition hover:bg-[var(--workspace-accent)]/20 focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-[var(--workspace-accent)] disabled:opacity-40"><Trash2 size={14} aria-hidden="true" /></button>}
            {selected && <span className="pointer-events-none absolute bottom-1.5 left-1.5 z-10 rounded bg-[var(--workspace-accent)] px-2 py-1 text-[10px] font-semibold text-[var(--workspace-base)]">Selected</span>}
          </article>
        })}
      </div> : <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-md border border-dashed border-white/15 px-4 text-center"><p className="text-sm font-semibold text-white/80">No images in this folder</p><p className="mt-1 text-xs text-white/45">Images and GIFs from this folder and its subfolders appear here.</p></div>}
    </section>

    <section aria-label="Destination folders" className="flex min-h-0 flex-col border-t border-[var(--workspace-accent)]/15 pt-2 lg:border-t-0 lg:border-l lg:pl-2 lg:pt-0">
      <div className="mb-2 flex shrink-0 items-center justify-between gap-3 px-1">
        <p className="text-sm font-medium">Move to:</p>
        <span className="truncate text-right text-sm font-semibold text-[var(--workspace-accent)]">{folder || destinationFolderName}</span>
      </div>
      <p className="mb-2 shrink-0 px-1 text-[10px] text-white/40">Moved files are named {folder ? folder.split('/').pop() : destinationFolderName}_N with the original extension.</p>
      <label className="mb-2 flex shrink-0 items-center gap-2 rounded-md border border-white/10 bg-[var(--workspace-base)]/60 px-2.5 py-2 text-white/45 focus-within:border-[var(--workspace-accent)]/60">
        <Search size={14} aria-hidden="true" />
        <span className="sr-only">Search destination folders</span>
        <input ref={folderSearchRef} type="search" value={folderSearch} onChange={(event) => updateFolderSearch(event.target.value)} onKeyDown={handleFolderSearchKeyDown} aria-describedby="folder-search-hint" placeholder="Search folders…" className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-white/35" />
      </label>
      <p id="folder-search-hint" className="sr-only">All search words must match. Folder branches are ordered by their most recently modified match. The newest matching folder is selected as you type. Press Enter to focus it, then activate it to focus the Move selected button.</p>
      <p className="sr-only" aria-live="polite">{folderSearch.trim() ? firstFolderMatch ? `Selected destination: ${folder || destinationFolderName}.` : 'No matching folders; the root folder is selected.' : ''}</p>
      <div ref={folderListRef} className="min-h-0 flex-1 overflow-y-auto rounded-md border border-white/10 bg-[var(--workspace-base)]/60 p-1.5">
        <button type="button" data-sort-folder-option data-folder-path="" onClick={() => { setFolder(''); focusMoveButton() }} aria-pressed={!folder} className={`mb-1 flex w-full items-center rounded px-2.5 py-2 text-left text-xs font-semibold transition focus:outline focus:outline-2 focus:outline-offset-1 focus:outline-white ${!folder ? 'bg-[var(--workspace-accent)]/15 text-[var(--workspace-accent-light)] ring-1 ring-[var(--workspace-accent)]/50' : 'text-white/65 hover:bg-white/5 hover:text-white'}`}>{destinationFolderName} <span className="ml-2 text-[10px] font-normal text-white/40">root</span></button>
        {folderSearch.trim() ? searchResults.length ? <FolderTree nodes={searchTree} depth={0} expanded={searchExpanded} setExpanded={(expanded) => {
          const collapsed = new Set<string>()
          function collect(nodes: FolderNode[]) {
            for (const node of nodes) {
              if (node.children.length && !expanded.has(node.path)) collapsed.add(node.path)
              collect(node.children)
            }
          }
          collect(searchTree)
          setCollapsedSearchFolders(collapsed)
        }} folder={folder} setFolder={setFolder} onFolderSelected={focusMoveButton} /> : <p className="px-3 py-2 text-xs text-white/45">No folders match that search.</p> : tree.length ? <FolderTree nodes={tree} depth={0} expanded={expandedFolders} setExpanded={setExpandedFolders} folder={folder} setFolder={setFolder} onFolderSelected={focusMoveButton} /> : <p className="px-3 py-2 text-xs text-white/45">No subfolders yet. The root folder is selected above.</p>}
      </div>
      {creatingFolder ? <form className="mt-2 flex shrink-0 gap-2" onSubmit={(event) => void createFolder(event)}>
        <input autoFocus aria-label="New folder name" value={folderName} onChange={(event) => setFolderName(event.target.value)} className="min-w-0 flex-1 rounded-md border border-white/15 bg-[var(--workspace-base)]/60 px-3 py-2 text-xs text-white outline-none focus:border-[var(--workspace-accent)]" placeholder="Folder name" />
        <button disabled={busy || !folderName.trim()} className="rounded-md bg-[var(--workspace-accent)] px-3 text-xs font-semibold text-[var(--workspace-base)] disabled:opacity-40">Create</button>
        <button type="button" onClick={() => { setCreatingFolder(false); setFolderName('') }} aria-label="Cancel folder creation" className="rounded-md border border-white/10 px-2 text-white/60"><X size={14} /></button>
      </form> : <div className="mt-2 grid shrink-0 grid-cols-2 gap-2">
        <button type="button" onClick={() => setCreatingFolder(true)} className="flex items-center justify-center gap-2 rounded-md border border-dashed border-white/15 px-3 py-2.5 text-xs text-white/45 hover:border-[var(--workspace-accent)]/50 hover:text-[var(--workspace-accent)]"><FolderPlus size={14} /> Create folder</button>
        <button type="button" disabled={!folder || busy} onClick={() => onDeleteFolder(folder)} className="flex items-center justify-center gap-2 rounded-md border border-[var(--workspace-accent)]/35 px-3 py-2.5 text-xs text-[var(--workspace-accent-light)] hover:bg-[var(--workspace-accent)]/10 disabled:cursor-not-allowed disabled:opacity-35"><Trash2 size={13} /> Delete folder</button>
      </div>}
      <button ref={moveButtonRef} type="button" disabled={!selectedImages.size || busy || sourceCount === 0 || moveDisabled} onClick={() => void moveSelectedImages()} className="mt-2 w-full shrink-0 rounded-md bg-[#3d71e8] px-8 py-2.5 text-sm font-semibold text-white transition hover:bg-[#5684ed] focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-[var(--workspace-accent)] disabled:cursor-not-allowed disabled:opacity-40">{busy ? 'Moving…' : moveDisabled ? 'Choose another destination folder' : selectedImages.size ? `Move ${selectedImages.size} selected` : 'Select images to move'}</button>
    </section>
  </div>
}

export function FolderTree({ nodes, depth, expanded, setExpanded, folder, setFolder, onFolderSelected }: { nodes: FolderNode[]; depth: number; expanded: Set<string>; setExpanded: (value: Set<string>) => void; folder: string; setFolder: (value: string) => void; onFolderSelected?: (value: string) => void }) {
  return <>{nodes.map((node) => {
    const hasChildren = node.children.length > 0
    const isExpanded = expanded.has(node.path)
    const shade = 'bg-[var(--workspace-accent)]/15 text-[var(--workspace-accent-light)]'
    return <div key={node.path}>
      <div className="flex items-center gap-1">
        <button type="button" data-sort-folder-option data-folder-path={node.path} onClick={() => { setFolder(node.path); onFolderSelected?.(node.path) }} aria-pressed={folder === node.path} aria-label={node.path} title={node.path} className={`min-w-0 flex-1 rounded px-2.5 py-2 text-left text-xs transition focus:outline focus:outline-2 focus:outline-offset-1 focus:outline-white ${folder === node.path ? `${shade} ring-1 ring-[var(--workspace-accent)]/50` : 'text-white/65 hover:bg-white/5 hover:text-white'}`} style={{ paddingLeft: `${10 + depth * 14}px` }}><span className="block truncate">{node.name}</span></button>
        {hasChildren && <button type="button" aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${node.name}`} aria-expanded={isExpanded} onClick={() => setExpanded(new Set(isExpanded ? [...expanded].filter((value) => value !== node.path) : [...expanded, node.path]))} className="rounded p-2 text-white/45 hover:bg-white/5 hover:text-white"><ChevronDown className={`transition ${isExpanded ? 'rotate-180' : ''}`} size={14} /></button>}
      </div>
      {hasChildren && isExpanded && <FolderTree nodes={node.children} depth={depth + 1} expanded={expanded} setExpanded={setExpanded} folder={folder} setFolder={setFolder} onFolderSelected={onFolderSelected} />}
    </div>
  })}</>
}
