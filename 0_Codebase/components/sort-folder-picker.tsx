'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { FolderOpen, Search, X } from 'lucide-react'
import { filterFolderTree, FolderTree, makeFolderTree } from '@/components/sort-workspace'

type SortScope = 'sandbox' | 'destination'
function getExpandedAncestors(folder: string) {
  const segments = folder === '.' ? [] : folder.split('/')
  return new Set(segments.slice(0, -1).map((_, index) => segments.slice(0, index + 1).join('/')))
}

type SortFolderPickerProps = {
  open: boolean
  sourceFolderName: string
  destinationFolderName: string
  sourceFolders: string[]
  destinationFolders: string[]
  scope: SortScope
  folder: string
  onConfirm: (scope: SortScope, folder: string) => void
  onClose: () => void
}

export function SortFolderPicker({ open, sourceFolderName, destinationFolderName, sourceFolders, destinationFolders, scope, folder, onConfirm, onClose }: SortFolderPickerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [activeScope, setActiveScope] = useState<SortScope>(scope)
  const [selectedFolder, setSelectedFolder] = useState(folder)
  const [search, setSearch] = useState('')
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set())
  const folderPaths = activeScope === 'sandbox' ? sourceFolders : destinationFolders
  const tree = useMemo(() => makeFolderTree(folderPaths), [folderPaths])
  const filtered = useMemo(() => filterFolderTree(tree, search), [tree, search])
  const rootName = activeScope === 'sandbox' ? sourceFolderName : destinationFolderName

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      setActiveScope(scope)
      setSelectedFolder(folder)
      setSearch('')
      setExpandedFolders(getExpandedAncestors(folder))
      dialog.showModal()
    }
    if (!open && dialog.open) dialog.close()
  }, [open, scope, folder])

  function changeScope(nextScope: SortScope) {
    setActiveScope(nextScope)
    setSelectedFolder('.')
    setSearch('')
    setExpandedFolders(new Set())
  }

  return <dialog
    ref={dialogRef}
    aria-labelledby="sort-folder-title"
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
    className={`${open ? 'flex' : 'hidden'} m-auto max-h-[calc(100dvh-2rem)] w-[min(calc(100vw-2rem),38rem)] flex-col overflow-hidden rounded-xl workspace-glass p-0 text-[var(--workspace-foreground)] backdrop:bg-black/50 backdrop:backdrop-blur-sm`}
  >
    <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4 sm:px-6">
      <div className="flex items-start gap-3">
        <div className="rounded-lg border border-[var(--workspace-accent)]/20 bg-[var(--workspace-accent)]/10 p-2 text-[var(--workspace-accent)]"><FolderOpen size={18} aria-hidden="true" /></div>
        <div>
          <h2 id="sort-folder-title" className="text-base font-semibold">Choose a folder to sort</h2>
          <p className="mt-1 max-w-lg text-xs leading-5 text-white/50">Browse either image root. Images in the selected folder and its nested folders will appear in Sort.</p>
        </div>
      </div>
      <button type="button" onClick={onClose} aria-label="Close folder selection" className="rounded-md p-1.5 text-white/55 transition hover:bg-white/10 hover:text-white"><X size={16} /></button>
    </div>

    <div className="flex min-h-0 flex-1 flex-col p-4 sm:p-5">
      <div className="mb-3 grid shrink-0 grid-cols-2 gap-2" role="group" aria-label="Image folder root">
        <button type="button" aria-pressed={activeScope === 'sandbox'} onClick={() => changeScope('sandbox')} className={`rounded-md border px-3 py-2.5 text-left text-xs font-semibold transition ${activeScope === 'sandbox' ? 'border-[var(--workspace-accent)]/45 bg-[var(--workspace-accent)]/10 text-[var(--workspace-accent-light)]' : 'border-white/10 text-white/55 hover:bg-white/5 hover:text-white'}`}>{sourceFolderName}</button>
        <button type="button" aria-pressed={activeScope === 'destination'} onClick={() => changeScope('destination')} className={`rounded-md border px-3 py-2.5 text-left text-xs font-semibold transition ${activeScope === 'destination' ? 'border-[var(--workspace-accent)]/45 bg-[var(--workspace-accent)]/10 text-[var(--workspace-accent-light)]' : 'border-white/10 text-white/55 hover:bg-white/5 hover:text-white'}`}>{destinationFolderName}</button>
      </div>

      <label className="mb-2 flex shrink-0 items-center gap-2 rounded-md border border-white/10 bg-[var(--workspace-base)] px-2.5 py-2 text-white/45 focus-within:border-[var(--workspace-accent)]/60">
        <Search size={14} aria-hidden="true" />
        <span className="sr-only">Search folders</span>
        <input autoFocus={open} type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search folders…" className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-white/35" />
      </label>

      <div className="min-h-40 flex-1 overflow-y-auto rounded-md border border-white/10 bg-[var(--workspace-base)] p-1.5">
        <button type="button" onClick={() => setSelectedFolder('.')} aria-pressed={selectedFolder === '.'} className={`mb-1 flex w-full items-center rounded px-2.5 py-2 text-left text-xs font-semibold transition ${selectedFolder === '.' ? 'bg-[var(--workspace-accent)]/15 text-[var(--workspace-accent-light)] ring-1 ring-[var(--workspace-accent)]/50' : 'text-white/65 hover:bg-white/5 hover:text-white'}`}>
          {rootName}<span className="ml-2 text-[10px] font-normal text-white/40">root</span>
        </button>
        {filtered.nodes.length ? <FolderTree nodes={filtered.nodes} depth={0} expanded={new Set([...expandedFolders, ...filtered.expandedPaths])} setExpanded={setExpandedFolders} folder={selectedFolder} setFolder={setSelectedFolder} /> : <p className="px-3 py-2 text-xs text-white/45">{search ? 'No folders match that search.' : 'No subfolders found. The root folder is selected above.'}</p>}
      </div>

      <div className="mt-4 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="min-w-0 truncate text-xs text-white/45">Selected: {selectedFolder === '.' ? rootName : `${rootName}/${selectedFolder}`}</p>
        <div className="flex shrink-0 items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-white/10 px-3.5 py-2.5 text-xs font-medium text-white/65 transition hover:bg-white/5">Cancel</button>
          <button type="button" onClick={() => onConfirm(activeScope, selectedFolder)} className="rounded-md bg-[var(--workspace-accent)] px-4 py-2.5 text-xs font-semibold text-[var(--workspace-base)] transition hover:bg-[var(--workspace-accent-light)]">Use this folder</button>
        </div>
      </div>
    </div>
  </dialog>
}
