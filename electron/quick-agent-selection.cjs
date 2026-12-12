const { spawn } = require('node:child_process')
const path = require('node:path')

// Load UI Automation off the hook thread. Nothing is inspected until the hold
// completes. TextPattern works during selection without injecting keys or clicks.
const selectionScript = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class CursorSource { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); }'
$foreground = [CursorSource]::GetForegroundWindow()
$mode = [Console]::ReadLine()
if (!$mode -or !$foreground.ToInt64() -or $foreground -ne [CursorSource]::GetForegroundWindow()) { exit }
$root = [Windows.Automation.AutomationElement]::FromHandle($foreground)
$target = [Windows.Automation.AutomationElement]::FocusedElement
if ($target -and $target.Current.IsPassword) { exit }
if ($mode -eq 'selection') {
  $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
  for ($i=0; $target -and $i -lt 10; $i++) {
    if ($target.Current.IsPassword) { exit }
    $pattern = $null
    if ($target.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) {
      $text = ''
      foreach ($range in $pattern.GetSelection()) {
        if ($text.Length -ge 32000) { break }
        $part = $range.GetText(32000 - $text.Length)
        if ($part) { $text += $part + [Environment]::NewLine }
      }
      if ($text.Trim() -and $foreground -eq [CursorSource]::GetForegroundWindow()) {
        [Console]::Write((ConvertTo-Json -InputObject @{text=$text.TrimEnd()} -Compress))
        exit
      }
    }
    if ($target.Equals($root)) { break }
    $target = $walker.GetParent($target)
  }
}
if ($root.Current.ClassName -eq 'CabinetWClass') {
  $shell = New-Object -ComObject Shell.Application
  foreach ($window in $shell.Windows()) {
    if ([long]$window.HWND -ne $foreground.ToInt64()) { continue }
    $paths = @($window.Document.SelectedItems() | ForEach-Object { if ([IO.File]::Exists($_.Path)) { $_.Path } } | Select-Object -Unique -First 9)
    [Console]::Write((ConvertTo-Json -InputObject @{paths=$paths} -Compress))
    break
  }
}
`

function prepareSelection() {
  if (process.platform !== 'win32') return
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  let child
  try {
    child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-MTA', '-EncodedCommand', Buffer.from(selectionScript, 'utf16le').toString('base64')], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    })
  } catch { return }
  let output = ''
  const cancel = () => { if (child.exitCode == null && !child.killed) child.kill() }
  const result = new Promise((resolve) => {
    const deadline = setTimeout(cancel, 2800)
    child.stdin.on('error', cancel)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      output += chunk
      if (output.length > 200000) cancel()
    })
    child.on('error', () => resolve({}))
    child.on('close', () => {
      clearTimeout(deadline)
      try {
        const data = JSON.parse(output)
        const paths = Array.isArray(data.paths) ? data.paths.filter((p) => typeof p === 'string' && p.length <= 1024).slice(0, 9) : []
        resolve({ paths, text: typeof data.text === 'string' ? data.text.slice(0, 32000) : '' })
      } catch { resolve({}) }
    })
  })
  return {
    cancel,
    read(includeText) {
      child.stdin.end(includeText ? 'selection\n' : 'files\n')
      return result
    },
  }
}
module.exports = { prepareSelection, selectionScript }
