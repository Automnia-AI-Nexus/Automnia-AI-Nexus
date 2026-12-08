export async function copyText(text: string): Promise<void> {
  if (window.automniaDesktop?.copyText) {
    await window.automniaDesktop.copyText(text)
    return
  }
  await navigator.clipboard.writeText(text)
}
