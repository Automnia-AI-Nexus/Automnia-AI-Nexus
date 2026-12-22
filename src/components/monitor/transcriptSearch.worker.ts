import { openChatArchive, searchTranscripts } from '../../store/chatArchive'

self.onmessage = async ({ data }: MessageEvent<{ account: string; query: string }>) => {
  let db: IDBDatabase | undefined
  try {
    db = await openChatArchive(data.account)
    self.postMessage(await searchTranscripts(db, data.query, new AbortController().signal))
  } catch {
    self.postMessage(null)
  } finally {
    db?.close()
  }
}
