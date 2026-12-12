// Windows-only provider smoke. Use a private, non-activating WPF text
// control so the test never inspects the user's active window or clipboard.
const { spawn } = require('node:child_process')
const assert = require('node:assert/strict')
const { selectionScript } = require('../electron/quick-agent-selection.cjs')
const { once } = require('node:events')

function run(script, mode) {
  const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', mode, '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    windowsHide: true, timeout: 12000, stdio: ['pipe', 'pipe', 'pipe'],
  })
  child.stderr.resume()
  return child
}
async function check() {
  const fixture = run(`
    Add-Type -AssemblyName PresentationFramework
    $form = New-Object Windows.Window
    $form.ShowInTaskbar = $false
    $form.ShowActivated = $false
    $form.WindowStyle = 'None'
    $form.Opacity = 0
    $form.Left = -30000
    $form.Top = -30000
    $inputBox = New-Object Windows.Controls.TextBox
    $inputBox.Text = 'before Selected example after'
    $form.Content = $inputBox
    $form.Show()
    $inputBox.Select(7,16)
    $handle = [Windows.Interop.WindowInteropHelper]::new($form).Handle
    [Console]::WriteLine($handle.ToInt64())
    [Windows.Threading.Dispatcher]::Run()
  `, '-STA')
  try {
    const handle = String((await once(fixture.stdout, 'data'))[0]).trim()
    assert.match(handle, /^\d+$/)
    const reader = run(selectionScript
      .replaceAll('[CursorSource]::GetForegroundWindow()', '([IntPtr]::new([long]' + handle + '))')
      .replace('[Windows.Automation.AutomationElement]::FocusedElement', '$root.FindFirst([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Edit))'), '-MTA')
    let out = ''
    reader.stdout.on('data', chunk => { out += chunk })
    reader.stdin.end('selection\n')
    const [exit] = await once(reader, 'close')
    assert.equal(exit, 0)
    assert.equal(JSON.parse(out).text, 'Selected example')
    console.log('Native Windows selected text read correctly')
  } finally { fixture.kill() }
}
if (process.platform === 'win32') check().catch(error => { console.error(error); process.exitCode = 1 })
