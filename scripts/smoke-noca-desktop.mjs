// Explicit, interactive desktop qualification. Only act on our uniquely titled form.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import plugin from '../plugins/automnia-noca/index.mjs'

const title = 'Automnia fixture ' + randomUUID()
const dir = await mkdtemp(path.join(tmpdir(), 'noca-test-'))
const config = {
  agents: { entries: { fixture: { tools: { allow: ['noca_computer'] } } } },
  plugins: { entries: { 'automnia-noca': { enabled: true } } },
}
process.env.OPENCLAW_CONFIG_PATH = path.join(dir, 'config.json')
await writeFile(process.env.OPENCLAW_CONFIG_PATH, JSON.stringify(config))
let tool
plugin.register({ config, registerTool(factory) { tool = factory({ agentId: 'fixture', sessionKey: 'fixture' }) } })
const run = params => tool.execute(randomUUID(), params)
const data = async params => JSON.parse((await run(params)).content[0].text).data
const args = process.platform === 'linux' ? ['python3', ['-u', '-c', String.raw`
import ctypes as c, os
gtk = c.CDLL("libgtk-3.so.0")
ptr = c.c_void_p
def obj(fn, *args):
    fn.restype = ptr
    return ptr(fn(*args))
gtk.gtk_init(None, None)
window = obj(gtk.gtk_window_new, 0)
gtk.gtk_window_set_title(window, os.environb[b"FIXTURE_TITLE"])
gtk.gtk_window_set_default_size(window, 540, 160)
entry = obj(gtk.gtk_entry_new)
gtk.atk_object_set_name(obj(gtk.gtk_widget_get_accessible, entry), b"Automnia test field")
gtk.gtk_container_add(window, entry)
gtk.gtk_widget_show_all(window)
gtk.gtk_window_present(window)
gtk.gtk_widget_grab_focus(entry)
gtk.gtk_entry_get_text.restype = c.c_char_p
@c.CFUNCTYPE(c.c_int, ptr)
def verify(_):
    if gtk.gtk_entry_get_text(entry) == b"NOCA verified":
        print("confirmed")
        return 0
    return 1
gtk.g_timeout_add(100, verify, None)
print("ready")
gtk.gtk_main()
`]] : process.platform === 'darwin' ? ['/usr/bin/swift', ['-', 'fixture']] : ['powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', String.raw`
Add-Type -AssemblyName System.Windows.Forms
$form = New-Object Windows.Forms.Form
$form.Text = $env:FIXTURE_TITLE
$form.Width = 540
$form.Height = 170
$form.StartPosition = 'CenterScreen'
$box = New-Object Windows.Forms.TextBox
$box.AccessibleName = 'Automnia test field'
$box.Multiline = $true
$box.Dock = 'Fill'
$form.Controls.Add($box)
$form.Add_Shown({ $form.Show(); $form.Activate(); $box.Focus() | Out-Null; [Console]::WriteLine('ready') })
$timer = New-Object Windows.Forms.Timer
$deadline = (Get-Date).AddMinutes(1)
$timer.Interval = 100
$timer.Add_Tick({
  if ($box.Text -eq 'NOCA verified') { [Console]::WriteLine('confirmed'); $timer.Stop() }
  if ((Get-Date) -gt $deadline) { $form.Close() }
})
$timer.Start()
[Windows.Forms.Application]::Run($form)
`]]
const child = spawn(...args, { windowsHide: true, env: { ...process.env, FIXTURE_TITLE: title }, stdio: ['pipe', 'pipe', 'inherit'] })
if (process.platform === 'darwin') child.stdin.end(String.raw`
import AppKit
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let window = NSWindow(contentRect: NSMakeRect(0, 0, 540, 160), styleMask: [.titled], backing: .buffered, defer: false)
window.title = ProcessInfo.processInfo.environment["FIXTURE_TITLE"]!
let field = NSTextField(frame: NSMakeRect(10, 55, 520, 50))
field.setAccessibilityLabel("Automnia test field")
window.contentView!.addSubview(field)
window.center()
window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps: true)
window.makeFirstResponder(field)
Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { timer in
  if field.stringValue == "NOCA verified" { print("confirmed"); fflush(stdout); timer.invalidate() }
}
print("ready")
fflush(stdout)
app.run()
`)
let stdout = ''
child.stdout.on('data', bytes => { stdout += bytes.toString() })
try {
  for (let i = 0; i < 150 && !stdout.includes('ready'); i++) await delay(200)
  assert.match(stdout, /ready/)
  let roots = []
  for (let i = 0; i < 10; i++) {
    roots = (await data({ action: 'windows', options: JSON.stringify({ pid: child.pid }) })).roots
    if (roots.some(r => r.pid === child.pid && r.title === title && r.capabilities.includes('semantic_observe'))) break
    await delay(300)
  }
  const own = roots.filter(root => root.title === title && root.pid === child.pid)
  console.log('Fixture capabilities', own.map(root => root.capabilities))
  const visual = own.find(root => root.capabilities.includes('visual_observe'))
  const semantic = own.find(root => root.capabilities.includes('semantic_observe'))
  assert.ok(visual, 'Missing visual fixture root')
  assert.ok(semantic, 'Missing semantic fixture root')
  const capture = async () => {
    const screenshot = await run({ action: 'screenshot', root_id: visual.root_id })
    assert.ok(screenshot.content[1].data.length > 100 && screenshot.content[1].type === 'image')
    return JSON.parse(screenshot.content[0].text).data
  }
  const { geometry, state_id } = await capture()
  const snapshot = () => data({ action: 'snapshot', root_id: semantic.root_id })
  if (process.argv.includes('--visual-input')) {
    assert.ok(visual.active && visual.focused, 'Test window must be in the foreground')
    const click = await data({ action: 'act', op: 'click', state_id,
      x: Math.floor(geometry.image_width_px / 2), y: Math.floor(geometry.image_height_px / 2) })
    assert.equal(click.results[0].execution, 'dispatched', JSON.stringify(click))
    const keyboard = await data({ action: 'act', op: 'type_text', state_id: (await capture()).state_id, text: 'Visual input' })
    assert.equal(keyboard.results[0].execution, 'dispatched', JSON.stringify(keyboard))
    assert.ok((await snapshot()).nodes.some(n => n.value === 'Visual input' || n.text === 'Visual input'))
    console.log('NOCA verified a window-relative click and keyboard input.')
  }
  const before = await snapshot()
  const field = before.nodes.find(node => node.name === 'Automnia test field')
  assert.ok(field, 'Missing fixture field')
  const op = field.actions.includes('set_text') ? 'set_text' : 'set_value'
  assert.ok(field.actions.includes(op), 'Missing edit capability: ' + field.actions)
  const result = await data({ action: 'act', op, state_id: before.state_id, ref: field.ref, text: 'NOCA verified' })
  assert.equal(result.results[0].execution, 'dispatched', JSON.stringify(result))
  const after = await snapshot()
  assert.ok(after.nodes.some(n => n.value === 'NOCA verified' || n.text === 'NOCA verified'))
  for (let i = 0; i < 20 && !stdout.includes('confirmed'); i++) await delay(100)
  assert.match(stdout, /confirmed/)
  console.log('NOCA verified discovery, image, accessibility input and independent readback.')
} finally {
  if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited }
  await run({ action: 'stop' })
  await rm(dir, { recursive: true, force: true })
}
