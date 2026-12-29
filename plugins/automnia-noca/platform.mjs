import { homedir, release } from 'node:os'
import path from 'node:path'

export const version = '0.0.2'
// NVIDIA release asset digests and the extracted computer controller digests.
const builds = {
  'win32-x64': ['windows', 82_556_425,
    '73fd1a38102a38001b18d332de8462431d3c8d9b6a5e16d65efc35ea933c7843',
    '363e6d1cc23cec7918e796fa38cc09407f7a282eb54327c1a6c5f8a3e6275597'],
  'linux-x64': ['linux-x86_64', 161_340_068,
    '204505b8146c257c6af668e6745c6daedfdc78b0c67ae1598ff4380d5613f5da',
    '95d6216a54c561ca750f51b4aebd1d664b17639cffe6b1a129a76508eec0c947'],
  'linux-arm64': ['linux-arm64', 155_485_356,
    '278c78b9a580411207b0c770d2b1d04e9fbd2f82260352e4dcf8b913475e7038',
    'fc4940c5e9e6992f943cef38c5efb17966e34a200094cb129690b0c1466016da'],
  'darwin-arm64': ['macos-arm64', 81_151_560,
    '63b3c825de632cabe83d98576e8634061e8f4c7c2b8ea2bdacc12f3aa6f70ce9',
    '17303041cbd6e11c41427e374f4edacb5d7bff22dbdfe52ab838786e2a1f8d0a'],
}

export function platformInfo(platform = process.platform, arch = process.arch, env = process.env, home = homedir(), kernel = '') {
  const windows = platform === 'win32'
  const mac = platform === 'darwin'
  const build = builds[platform + '-' + arch]
  if (!build) return { supported: false, version, issue: 'NVIDIA NOCA requires Windows x64, Linux x64 or ARM64, or the Apple Silicon build on macOS.' }
  const [target, size, archiveHash, executableHash] = build
  const join = windows ? path.win32.join : path.posix.join
  const base = windows ? join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Automnia', 'NOCA')
    : mac ? join(home, 'Library', 'Application Support', 'Automnia', 'NOCA')
      : join(path.posix.isAbsolute(env.XDG_DATA_HOME || '') ? env.XDG_DATA_HOME : join(home, '.local', 'share'), 'automnia', 'noca')
  const executable = windows ? 'computer_controller.exe' : 'computer_controller'
  const archive = 'noca-controllers-' + target + '-v' + version + (windows ? '.zip' : '.tar.gz')
  const hint = windows ? 'Unlock the Windows desktop and run apps at the same privilege level.'
    : mac ? 'In Privacy & Security, grant Screen Recording and Accessibility to computer_controller. Press ⌘⇧G in the file picker and enter ~/Library/Application Support/Automnia/NOCA/' + version + '.'
      : 'Use an unlocked X11 session with OpenSSL and a window manager. Enable D-Bus and AT-SPI for accessibility.'
  let issue
  // ScreenCaptureKit's SCScreenshotManager was introduced in macOS 14 (Darwin 23).
  if (mac && Number.parseInt(kernel, 10) < 23) issue = 'NVIDIA NOCA screen capture needs macOS 14 or later.'
  if (platform === 'linux') {
    const session = env.XDG_SESSION_TYPE?.toLowerCase()
    if (session === 'wayland' || (env.WAYLAND_DISPLAY && session !== 'x11')) {
      issue = 'NVIDIA NOCA requires X11. Log into an Xorg session and reopen Automnia. Wayland and XWayland are unsupported.'
    } else if (!env.DISPLAY) issue = 'NVIDIA NOCA needs an X11 display. Open Automnia from your desktop session.'
  }
  return {
    supported: true, version, size, archiveHash, executableHash, executable, installDir: join(base, version),
    release: 'https://github.com/NVIDIA/NOCA/releases/download/v' + version + '/' + archive,
    label: windows ? 'Windows' : mac ? 'macOS' : 'Linux', hint, issue,
  }
}

export const host = platformInfo(process.platform, process.arch, process.env, homedir(), release())
