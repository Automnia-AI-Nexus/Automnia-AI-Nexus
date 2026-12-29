import type { DesktopUpdateState } from './desktopUpdate'

type UpdatePreferences = { autoDownload: boolean }
type CursorAgentDesktopSettings = { nuanceMode?: 'chat' | 'voice' | 'video'; orchestrate?: boolean; enabled: boolean; agentId: string; agentName?: string; agentPortrait?: string; agentRarity?: 'common' | 'rare' | 'epic' | 'legendary'; includeClipboard: boolean; appearance?: { whiteTheme?: boolean; motion: 'standard' | 'reduced'; highContrast: boolean } }
type CursorAgentDesktopStatus = { ok: boolean; supported: boolean; enabled: boolean; message?: string }
type QuickAgentAttachmentPayload = { sourcePath?: string; name: string; mimeType: string; size: number; data: ArrayBuffer }
type QuickAgentClipboardContext = {
  agentName?: string
  text?: string
  textSource?: 'clipboard' | 'selection' | 'selection+clipboard'
  image?: QuickAgentAttachmentPayload
  attachments?: QuickAgentAttachmentPayload[]
  popupOrigin?: { x: string; y: string }
  contextPending?: boolean
  message?: string
}
type QuickAgentSubmitRequest = {
  session: number
  team: boolean
  requestId: string
  agentId: string
  agentName: string
  prompt: string
  clipboardText?: string
  attachments: QuickAgentAttachmentPayload[]
}

declare global {
  interface Window {
    automniaDesktop?: {
      commandBar?: {
        update(state: Record<string, unknown> | null): void
        listen(handler: (input: { kind: string; text?: string; serial?: number; agentId: string; target: string; answer?: { id: string; values: string[][] }; questionId?: string }) => void): () => void
      }
      setTitleBarTheme?: (white: boolean) => void
      openWindowMenu?: (index: number, left: number, bottom: number) => Promise<void>
      onOpenHelp?: (listener: () => void) => () => void
      terminal?: {
        open(agent: string, cols: number, rows: number): Promise<{ id: string; cwd: string }>
        control(id: string, kind: 'input' | 'resize' | 'ack' | 'close', value?: string | number, rows?: number): void
        listen(listener: (packet: { id: string; data?: string; exitCode?: number }) => void): () => void
      }
      nuance?: import('../components/nuance/profile').NuanceDesktop
      copyText?: (text: string) => Promise<void>
      copyImageAt?: (x: number, y: number) => Promise<boolean>
      showNotificationWindow?: () => void
      requestMicrophoneAccess?: () => Promise<{ status: string; platform: string }>
      openCameraSettings?: () => Promise<boolean>
      openPointerSettings?: () => Promise<boolean>
      openMicrophoneSettings?: () => Promise<boolean>
      getPathForFile?: (file: File) => string | Promise<string>
      pickDirectory?: (options?: { startPath?: string }) => Promise<{ ok?: boolean; cancelled?: boolean; error?: string; detail?: string; path?: string | null }>
      openArtifact?: (input: { path: string; mode: 'editor' | 'default'; line?: number; column?: number }) => Promise<{ ok: boolean; error?: string }>
      bootstrapControlCenterSession?: () => Promise<string | null>
      cursorAgent?: {
        setSettings: (settings: CursorAgentDesktopSettings) => Promise<CursorAgentDesktopStatus>
      }
      quickAgentRuntime?: {
        live: (session: number, update: Record<string, unknown>) => void
        onControl: (listener: (event: { session: number; action: string; key?: string }) => void) => () => void
        onSubmit: (listener: (request: QuickAgentSubmitRequest) => void) => () => void
        complete: (requestId: string, result: { ok: boolean; message?: string }) => void
      }
      updates: {
        getState: () => Promise<DesktopUpdateState>
        check: () => Promise<DesktopUpdateState>
        download: () => Promise<DesktopUpdateState>
        install: () => Promise<DesktopUpdateState>
        defer: (hours?: number) => Promise<DesktopUpdateState>
        setPreferences: (preferences: UpdatePreferences) => Promise<DesktopUpdateState>
        openReleaseNotes: () => Promise<boolean>
        openManualDownload: () => Promise<boolean>
        onState: (listener: (state: DesktopUpdateState) => void) => () => void
      }
    }
    automniaQuickAgent?: {
      onOpen: (listener: (context: QuickAgentClipboardContext) => void) => () => void
      onContext: (listener: (context: QuickAgentClipboardContext) => void) => () => void
      onLogo: (listener: (dataUrl: string) => void) => () => void
      onCollapse: (listener: () => void) => () => void
      submit: (payload: { prompt: string; clipboardText?: string; clipboardImage?: QuickAgentAttachmentPayload; attachments: QuickAgentAttachmentPayload[] }) => Promise<{ ok: boolean; message?: string }>
      close: () => Promise<boolean>
      setFileDialogOpen: (open: boolean) => void
    }
  }
}

export {}
