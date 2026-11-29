'use client'

import { useMemo, useRef, useState, type FormEvent } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, FolderOpen, FolderPlus, Search, Trash2, X } from 'lucide-react'

type SortImage = { id: string; name: string; scope: 'sandbox' | 'destination'; url: string; size: number; modifiedAt: string; historyKey: string }
export type FolderNode = { name: string; path: string; children: FolderNode[] }

const IMAGES_PER_PAGE = 9

type SortWorkspaceProps = {
  images: SortImage[]
  folders: string[]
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
  onImageMissing: () => void
  onDeleteImage: (image: SortImage) => void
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

export function SortWorkspace({ images, folders, sourceCount, sourceLocationName, destinationFolderName, onChooseSourceFolder, moveDisabled, folder, setFolder, selectedImages, busy, onToggleImage, onImageMissing, onDeleteImage, onCreateFolder, onDeleteFolder, onMove }: SortWorkspaceProps) {
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set())
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [folderSearch, setFolderSearch] = useState('')
  const folderSearchRef = useRef<HTMLInputElement>(null)
  const [sourcePage, setSourcePage] = useState(0)
  const pageCount = Math.max(1, Math.ceil(images.length / IMAGES_PER_PAGE))
  const currentPage = Math.min(sourcePage, pageCount - 1)
  const visibleImages = images.slice(currentPage * IMAGES_PER_PAGE, currentPage * IMAGES_PER_PAGE + IMAGES_PER_PAGE)
  const tree = useMemo(() => makeFolderTree(folders), [folders])
  const folderFilter = useMemo(() => filterFolderTree(tree, folderSearch), [tree, folderSearch])

  async function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const created = await onCreateFolder(folder, folderName)
    if (created) {
      setCreatingFolder(false)
      setFolderName('')
    }
  }

  return <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(18rem,0.9fr)_minmax(18rem,1fr)] gap-3 overflow-y-auto sm:grid-cols-[minmax(0,1.04fr)_minmax(0,1fr)] sm:grid-rows-1 sm:overflow-hidden">
    <section aria-label="Source images to sort" className="flex min-h-0 flex-col rounded-lg border border-white/10 bg-[#091513] p-2">
      <header className="mb-2 flex shrink-0 items-center justify-between gap-2 px-1">
        <p className="min-w-0 truncate text-xs font-medium text-white/65">Images in <span className="text-white/85">{sourceLocationName}</span> <span className="ml-1 font-mono text-white/40">{sourceCount.toLocaleString()}</span></p>
        <button type="button" onClick={onChooseSourceFolder} aria-label={`Choose folder to sort; currently ${sourceLocationName}`} title="Choose folder to sort" className="shrink-0 rounded-md border border-white/10 p-1.5 text-white/60 transition hover:border-[#e5b84b]/40 hover:text-[#e5b84b]"><FolderOpen size={14} aria-hidden="true" /></button>
        {images.length > IMAGES_PER_PAGE && <div className="flex items-center gap-1">
          <span className="mr-1 text-[10px] text-white/40">{currentPage + 1} / {pageCount}</span>
          <button type="button" aria-label="Show previous nine images" disabled={currentPage === 0} onClick={() => setSourcePage(Math.max(0, currentPage - 1))} className="rounded border border-white/10 p-1 text-white/65 hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-35"><ChevronLeft size={14} /></button>
          <button type="button" aria-label="Show next nine images" disabled={currentPage >= pageCount - 1} onClick={() => setSourcePage(Math.min(pageCount - 1, currentPage + 1))} className="rounded border border-white/10 p-1 text-white/65 hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-35"><ChevronRight size={14} /></button>
        </div>}
      </header>
      {images.length ? <div className="grid min-h-0 flex-1 grid-cols-3 grid-rows-3 gap-2 overflow-hidden">
        {visibleImages.map((image) => {
          const selected = selectedImages.has(image.id)
          return <article key={image.id} className={`relative min-h-0 min-w-0 overflow-hidden rounded-md border bg-black/20 ${selected ? 'border-[#56c28c] ring-2 ring-[#56c28c]' : 'border-white/10 opacity-90'}`}>
            <button type="button" aria-label={`Select ${image.name}`} aria-pressed={selected} onClick={() => { onToggleImage(image.id); folderSearchRef.current?.focus(); folderSearchRef.current?.select() }} className="absolute inset-0 size-full">
              <img src={image.url} alt={image.name} loading="lazy" onError={onImageMissing} className="size-full object-contain" />
            </button>
            <button type="button" aria-label={`Delete ${image.name}`} onClick={() => onDeleteImage(image)} className="absolute right-1.5 top-1.5 z-10 rounded-md border border-[#e06a5f]/60 bg-[#071110]/85 p-1.5 text-[#f28b80] hover:bg-[#e06a5f]/20"><Trash2 size={13} /></button>
            {selected && <span className="pointer-events-none absolute bottom-1.5 left-1.5 z-10 rounded bg-[#56c28c] px-2 py-1 text-[10px] font-semibold text-[#071110]">Selected</span>}
          </article>
        })}
      </div> : <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-md border border-dashed border-white/15 px-4 text-center"><p className="text-sm font-semibold text-white/80">No images in this folder</p><p className="mt-1 text-xs text-white/45">Images and GIFs from this folder and its subfolders appear here.</p></div>}
    </section>

    <section aria-label="Destination folders" className="flex min-h-0 flex-col rounded-lg border border-white/10 bg-[#091513] p-2">
      <div className="mb-2 flex shrink-0 items-center justify-between gap-3 px-1">
        <p className="text-sm font-medium">Move to:</p>
        <span className="truncate text-right text-sm font-semibold text-[#e5b84b]">{folder || destinationFolderName}</span>
      </div>
      <p className="mb-2 shrink-0 px-1 text-[10px] text-white/40">Moved files are named {folder ? folder.split('/').pop() : destinationFolderName}_N with the original extension.</p>
      <label className="mb-2 flex shrink-0 items-center gap-2 rounded-md border border-white/10 bg-[#071110] px-2.5 py-2 text-white/45 focus-within:border-[#e5b84b]/60">
        <Search size={14} aria-hidden="true" />
        <span className="sr-only">Search destination folders</span>
        <input ref={folderSearchRef} type="search" value={folderSearch} onChange={(event) => setFolderSearch(event.target.value)} placeholder="Search folders…" className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-white/35" />
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto rounded-md border border-white/10 bg-[#071110] p-1.5">
        <button type="button" onClick={() => setFolder('')} aria-pressed={!folder} className={`mb-1 flex w-full items-center rounded px-2.5 py-2 text-left text-xs font-semibold transition ${!folder ? 'bg-[#e5b84b]/15 text-[#f1ce68] ring-1 ring-[#e5b84b]/50' : 'text-white/65 hover:bg-white/5 hover:text-white'}`}>{destinationFolderName} <span className="ml-2 text-[10px] font-normal text-white/40">root</span></button>
        {folderFilter.nodes.length ? <FolderTree nodes={folderFilter.nodes} depth={0} expanded={new Set([...expandedFolders, ...folderFilter.expandedPaths])} setExpanded={setExpandedFolders} folder={folder} setFolder={setFolder} /> : <p className="px-3 py-2 text-xs text-white/45">{folderSearch ? 'No folders match that search.' : 'No subfolders yet. The root folder is selected above.'}</p>}
      </div>
      {creatingFolder ? <form className="mt-2 flex shrink-0 gap-2" onSubmit={(event) => void createFolder(event)}>
        <input autoFocus aria-label="New folder name" value={folderName} onChange={(event) => setFolderName(event.target.value)} className="min-w-0 flex-1 rounded-md border border-white/15 bg-[#071110] px-3 py-2 text-xs text-white outline-none focus:border-[#e5b84b]" placeholder="Folder name" />
        <button disabled={busy || !folderName.trim()} className="rounded-md bg-[#e5b84b] px-3 text-xs font-semibold text-[#071110] disabled:opacity-40">Create</button>
        <button type="button" onClick={() => { setCreatingFolder(false); setFolderName('') }} aria-label="Cancel folder creation" className="rounded-md border border-white/10 px-2 text-white/60"><X size={14} /></button>
      </form> : <div className="mt-2 grid shrink-0 grid-cols-2 gap-2">
        <button type="button" onClick={() => setCreatingFolder(true)} className="flex items-center justify-center gap-2 rounded-md border border-dashed border-white/15 px-3 py-2.5 text-xs text-white/45 hover:border-[#e5b84b]/50 hover:text-[#e5b84b]"><FolderPlus size={14} /> Create folder</button>
        <button type="button" disabled={!folder || busy} onClick={() => onDeleteFolder(folder)} className="flex items-center justify-center gap-2 rounded-md border border-[#e06a5f]/35 px-3 py-2.5 text-xs text-[#f28b80] hover:bg-[#e06a5f]/10 disabled:cursor-not-allowed disabled:opacity-35"><Trash2 size={13} /> Delete folder</button>
      </div>}
      <button type="button" disabled={!selectedImages.size || busy || sourceCount === 0 || moveDisabled} onClick={() => void onMove([...selectedImages], folder)} className="mt-2 w-full shrink-0 rounded-md bg-[#3d71e8] px-8 py-2.5 text-sm font-semibold text-white transition hover:bg-[#5684ed] disabled:cursor-not-allowed disabled:opacity-40">{busy ? 'Moving…' : moveDisabled ? 'Choose another destination folder' : selectedImages.size ? `Move ${selectedImages.size} selected` : 'Select images to move'}</button>
    </section>
  </div>
}

export function FolderTree({ nodes, depth, expanded, setExpanded, folder, setFolder }: { nodes: FolderNode[]; depth: number; expanded: Set<string>; setExpanded: (value: Set<string>) => void; folder: string; setFolder: (value: string) => void }) {
  return <>{nodes.map((node) => {
    const hasChildren = node.children.length > 0
    const isExpanded = expanded.has(node.path)
    const shade = depth === 0 ? 'bg-[#e5b84b]/15 text-[#f1ce68]' : depth === 1 ? 'bg-[#a57f2f]/15 text-[#d8b65b]' : depth === 2 ? 'bg-[#705a2d]/20 text-[#c6a957]' : 'bg-[#4e4328]/20 text-[#b8a66e]'
    return <div key={node.path}>
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => setFolder(node.path)} aria-pressed={folder === node.path} className={`min-w-0 flex-1 rounded px-2.5 py-2 text-left text-xs transition ${folder === node.path ? `${shade} ring-1 ring-[#e5b84b]/50` : 'text-white/65 hover:bg-white/5 hover:text-white'}`} style={{ paddingLeft: `${10 + depth * 14}px` }}><span className="block truncate">{node.name}</span></button>
        {hasChildren && <button type="button" aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${node.name}`} aria-expanded={isExpanded} onClick={() => setExpanded(new Set(isExpanded ? [...expanded].filter((value) => value !== node.path) : [...expanded, node.path]))} className="rounded p-2 text-white/45 hover:bg-white/5 hover:text-white"><ChevronDown className={`transition ${isExpanded ? 'rotate-180' : ''}`} size={14} /></button>}
      </div>
      {hasChildren && isExpanded && <FolderTree nodes={node.children} depth={depth + 1} expanded={expanded} setExpanded={setExpanded} folder={folder} setFolder={setFolder} />}
    </div>
  })}</>
}
