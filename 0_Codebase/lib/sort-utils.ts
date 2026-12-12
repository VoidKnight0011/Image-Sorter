export function matchingDestinationFolders(folders: string[], modifiedAt: Record<string, number>, query: string): string[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return []
  return folders.filter((folder) => {
    const normalizedFolder = folder.toLocaleLowerCase()
    const name = normalizedFolder.split('/').pop() ?? ''
    return terms.every((term) => normalizedFolder.includes(term)) && terms.some((term) => name.includes(term))
  })
    .sort((a, b) => (modifiedAt[b] ?? 0) - (modifiedAt[a] ?? 0) || a.localeCompare(b))
}

export function nextDestinationNumber(folderName: string, existingNames: string[]): number {
  const prefix = `${folderName}_`.toLowerCase()
  return existingNames.reduce((highest, name) => {
    if (!name.toLowerCase().startsWith(prefix)) return highest
    const match = /^(\d+)(?:\.[^.]+)?$/.exec(name.slice(prefix.length))
    return match ? Math.max(highest, Number(match[1])) : highest
  }, 0) + 1
}
