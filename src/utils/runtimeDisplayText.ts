// Format runtime notices at the display boundary. Keep commands, paths, IDs,
// successful agent replies and the original diagnostic payload intact.
export function runtimeDisplayText(text: string) {
  if (/^Automation has no recorded inference account\b/i.test(text.trim())) {
    return 'This automation needs a model account. Check the model and connected account in Automnia, then save the schedule and try again.'
  }
  return text.replace(/(?<![\w./@\\-])openclaw(?![\w/\\-]|\.\w|\s+(?:doctor|plugins|automations|config|gateway)\s+--)/gi, 'Automnia')
}
