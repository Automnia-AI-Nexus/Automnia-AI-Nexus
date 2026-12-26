import express, { type Express } from 'express'
import { z } from 'zod'
import { apiFailure, apiSuccess } from '../controlPlaneHttp'
import { ControlFileConflict, controlFileRevision, type ControlFilesService } from '../services/controlFilesService'
import { readViewedImagePreview } from '../services/filesystem/viewedImagePreview'
import { readAgentArtifact, resolveAgentArtifact } from '../services/filesystem/agentArtifact'

type CommandConsoleFileRoutesOptions = {
  controlFiles: ControlFilesService
  persistCommandConsoleUpload: (bytes: Buffer, sourceName: string | undefined, rawMimeType: string | undefined) => Promise<unknown>
  cleanupExpiredUploads?: () => Promise<unknown>
  uploadLimitBytes: number
  resolveUploadedArtifact?: (id: string, verifyForDesktop: boolean) => Promise<{ file: string; digest: string }>
  resolveAgentArtifactWorkspace?: (agentId: string) => Promise<string | undefined>
}

const COMMAND_CONSOLE_UPLOAD_CONTENT_TYPES = [
  'image/*',
  'audio/*',
  'video/*',
  'text/*',
  'application/octet-stream',
  'application/pdf',
  'application/json',
  'application/x-ndjson',
  'application/xml',
  'application/yaml',
  'application/x-yaml',
  'application/msword',
  'application/rtf',
  'application/vnd.ms-powerpoint',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-word.document.macroEnabled.12',
  'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
  'application/vnd.ms-excel.sheet.macroEnabled.12',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.presentation',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/epub+zip',
]

export function registerCommandConsoleFileRoutes(app: Express, options: CommandConsoleFileRoutesOptions) {
  const { controlFiles } = options
  if (options.cleanupExpiredUploads) {
    void Promise.resolve(options.cleanupExpiredUploads()).catch(() => undefined)
  }

  app.get('/api/files', (_req, res) => {
    return apiSuccess(res, { files: controlFiles.files })
  })

  app.post('/api/files/viewed-image', async (req, res) => {
    const parsed = z.object({ path: z.string().min(1).max(4096) }).safeParse(req.body)
    if (!parsed.success) return apiFailure(res, 400, 'invalid_payload', 'Invalid image path.')
    try {
      const { bytes, mime } = await readViewedImagePreview(parsed.data.path)
      res.setHeader('Content-Type', mime)
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      return res.send(bytes)
    } catch {
      return apiFailure(res, 404, 'image_preview_unavailable', 'Image preview is unavailable.')
    }
  })

  const artifactRequest = z.object({ uploadId: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/) }).or(z.object({ agentId: z.string().regex(/^[a-z0-9-]+$/).max(100), path: z.string().min(1).max(4096) }))
  app.post('/api/files/agent-artifact/:operation', async (req, res) => {
    const parsed = artifactRequest.safeParse(req.body)
    if (!parsed.success || !['preview', 'resolve'].includes(req.params.operation)) return apiFailure(res, 400, 'invalid_payload', 'Invalid file request.')
    try {
      let file: string
      let digest: string | undefined
      if ('uploadId' in parsed.data) {
        const upload = await options.resolveUploadedArtifact?.(parsed.data.uploadId, req.params.operation === 'resolve')
        if (!upload) throw new Error('Upload unavailable')
        file = upload.file
        digest = upload.digest
      } else {
        const workspace = await options.resolveAgentArtifactWorkspace?.(parsed.data.agentId)
        if (!workspace) throw new Error('Workspace unavailable')
        file = await resolveAgentArtifact(parsed.data.path, workspace)
      }
      if (req.params.operation === 'resolve') return apiSuccess(res, { path: file })
      const { bytes, mime } = await readAgentArtifact(file, digest)
      res.setHeader('Content-Type', mime)
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      return res.send(bytes)
    } catch {
      return apiFailure(res, 404, 'filesystem_operation_failed', 'File preview is unavailable. Check that the file exists in the workspace or your home folder.')
    }
  })

  app.post('/api/files/upload', express.raw({
    type: COMMAND_CONSOLE_UPLOAD_CONTENT_TYPES,
    limit: options.uploadLimitBytes,
  }), async (req, res) => {
    try {
      const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
      const name = typeof req.query.name === 'string' ? req.query.name : undefined
      const mimeType =
        (typeof req.query.mimeType === 'string' ? req.query.mimeType : undefined) ||
        req.get('x-file-type') ||
        req.get('content-type') ||
        undefined
      const attachment = await options.persistCommandConsoleUpload(bytes, name, mimeType)
      return apiSuccess(res, { attachment })
    } catch (error) {
      return apiFailure(res, 400, 'file_upload_failed', 'Upload failed', error instanceof Error ? error.message : String(error))
    }
  })

  app.get('/api/files/:file', async (req, res) => {
    const file = req.params.file
    if (!controlFiles.isAllowedFile(file)) return apiFailure(res, 400, 'invalid_payload', 'File is not in allowed control list.')

    try {
      const content = await controlFiles.readFile(file)
      return apiSuccess(res, { file, content, revision: controlFileRevision(content) })
    } catch (error) {
      return apiFailure(res, 404, 'control_file_operation_failed', `Could not read ${file}`, String(error))
    }
  })

  app.put('/api/files/:file', async (req, res) => {
    const file = req.params.file
    if (!controlFiles.isAllowedFile(file)) return apiFailure(res, 400, 'invalid_payload', 'File is not in allowed control list.')

    const schema = z.object({
      content: z.string().max(2_000_000),
      expectedRevision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    })
    const parsed = schema.safeParse(req.body)
    if (!parsed.success) return apiFailure(res, 400, 'invalid_payload', 'Invalid payload', parsed.error.flatten())

    try {
      const revision = await controlFiles.writeFile(file, parsed.data.content, parsed.data.expectedRevision)
      return apiSuccess(res, { file, revision })
    } catch (error) {
      if (error instanceof ControlFileConflict) return apiFailure(res, 409, 'resource_conflict', error.message)
      return apiFailure(res, 500, 'control_file_operation_failed', `Could not write ${file}`, String(error))
    }
  })
}
