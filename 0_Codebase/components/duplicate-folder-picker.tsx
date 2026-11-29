'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { FolderOpen, Search, X } from 'lucide-react'
import { filterFolderTree, FolderTree, makeFolderTree } from '@/components/sort-workspace'

type DuplicateFolderPickerProps = {
  open: boolean
  destinationFolderName: string
  folders: string[]
  selectedFolder: string | null
  busy: boolean
  busyLabel?: string
  onSelect: (folder: string) => void
  onClose: () => void
  onScan: () => void
}

export function DuplicateFolderPicker({ open, destinationFolderName, folders, selectedFolder, busy, busyLabel = 'Starting scan…', onSelect, onClose, onScan }: DuplicateFolderPickerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [search, setSearch] = useState('')
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set())
  const tree = useMemo(() => makeFolderTree(folders), [folders])
  const filtered = useMemo(() => filterFolderTree(tree, search), [tree, search])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  const selectedPath = selectedFolder === '.'
    ? destinationFolderName
    : selectedFolder
      ? `${destinationFolderName}/${selectedFolder}`
      : ''

  return <dialog
    ref={dialogRef}
    aria-labelledby="duplicate-folder-title"
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
    className={`${open ? 'flex' : 'hidden'} m-auto max-h-[calc(100dvh-2rem)] w-[min(calc(100vw-2rem),42rem)] flex-col overflow-hidden rounded-xl border border-[#e5b84b]/25 bg-[#0d1b19] p-0 text-[#f7f4e9] shadow-2xl backdrop:bg-black/75 backdrop:backdrop-blur-sm`}
  >
    <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4 sm:px-6">
      <div className="flex items-start gap-3">
        <div className="rounded-lg border border-[#e5b84b]/20 bg-[#e5b84b]/10 p-2 text-[#e5b84b]"><FolderOpen size={18} aria-hidden="true" /></div>
        <div>
          <h2 id="duplicate-folder-title" className="text-base font-semibold">Choose a destination folder</h2>
          <p className="mt-1 max-w-lg text-xs leading-5 text-white/50">Duplicates scans the selected folder and every nested folder for exact SHA-256 matches, even when the selected folder has no images of its own. Choose the destination root to scan everything. After scanning, supported images are renumbered in natural filename order within each folder as Folder_1, Folder_2, and so on; extensions are preserved.</p>
        </div>
      </div>
      <button type="button" onClick={onClose} aria-label="Close folder selection" className="rounded-md p-1.5 text-white/55 transition hover:bg-white/10 hover:text-white"><X size={16} /></button>
    </div>

    <div className="flex min-h-0 flex-1 flex-col p-4 sm:p-5">
      <label className="mb-2 flex shrink-0 items-center gap-2 rounded-md border border-white/10 bg-[#071110] px-2.5 py-2 text-white/45 focus-within:border-[#e5b84b]/60">
        <Search size={14} aria-hidden="true" />
        <span className="sr-only">Search destination folders</span>
        <input autoFocus={open} type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search destination folders…" className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-white/35" />
      </label>

      <div className="min-h-40 flex-1 overflow-y-auto rounded-md border border-white/10 bg-[#071110] p-1.5">
        <button type="button" onClick={() => onSelect('.')} aria-pressed={selectedFolder === '.'} className={`mb-1 flex w-full items-center rounded px-2.5 py-2 text-left text-xs font-semibold transition ${selectedFolder === '.' ? 'bg-[#e5b84b]/15 text-[#f1ce68] ring-1 ring-[#e5b84b]/50' : 'text-white/65 hover:bg-white/5 hover:text-white'}`}>
          {destinationFolderName}<span className="ml-2 text-[10px] font-normal text-white/40">scan all folders</span>
        </button>
        {filtered.nodes.length ? <FolderTree nodes={filtered.nodes} depth={0} expanded={new Set([...expandedFolders, ...filtered.expandedPaths])} setExpanded={setExpandedFolders} folder={selectedFolder ?? ''} setFolder={onSelect} /> : <p className="px-3 py-2 text-xs text-white/45">{search ? 'No folders match that search.' : 'No subfolders found. You can scan the destination root above.'}</p>}
      </div>

      <div className="mt-4 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="min-w-0 truncate text-xs text-white/45">{selectedFolder === null ? 'Select a folder to continue.' : `Selected: ${selectedPath}`}</p>
        <div className="flex shrink-0 items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-white/10 px-3.5 py-2.5 text-xs font-medium text-white/65 transition hover:bg-white/5">Cancel</button>
          <button type="button" disabled={selectedFolder === null || busy} onClick={onScan} className="rounded-md bg-[#e5b84b] px-4 py-2.5 text-xs font-semibold text-[#071110] transition hover:bg-[#f1ce68] disabled:cursor-not-allowed disabled:opacity-40">
            {busy ? busyLabel : selectedFolder === '.' ? 'Scan entire destination' : 'Scan folder and subfolders'}
          </button>
        </div>
      </div>
    </div>
  </dialog>
}
