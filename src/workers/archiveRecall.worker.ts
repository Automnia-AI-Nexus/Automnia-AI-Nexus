import { archiveRecall, type ArchiveQuery } from '../store/archiveRecall'

// Read only the already-open archive. Never create a new database on a
// delayed request after logout, deletion, or an archive schema change.
self.onmessage = async ({ data }: MessageEvent<{ name: string; id: number; query: ArchiveQuery }>) => {
  let db: IDBDatabase | undefined
  try {
    db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(data.name)
      open.onupgradeneeded = () => open.transaction?.abort()
      open.onerror = () => reject(open.error)
      open.onsuccess = () => resolve(open.result)
    })
    const text = await archiveRecall(db, data.query)
    self.postMessage({ id: data.id, text })
  } catch {
    self.postMessage({ id: data.id })
  } finally {
    db?.close()
  }
}
