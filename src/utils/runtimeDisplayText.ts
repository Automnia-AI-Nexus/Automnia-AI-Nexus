// Format runtime notices at the display boundary. Keep commands, paths, IDs,
// successful agent replies and the original diagnostic payload intact.
export function runtimeDisplayText(text: string) {
  if (/^(?:⚠️?\s*)?The AI service needs a short break\.(?: Please try again in a few minutes\.)?$/i.test(text.trim())) {
    return 'The selected provider account has reached a usage limit. Check the account in Settings or wait for the limit to reset.'
  }
  if (/^Automation has no recorded inference account\b/i.test(text.trim())) {
    return 'This automation needs a model account. Check the model and connected account in Automnia, then save the schedule and try again.'
  }
  return text.replace(/(?<![\w./@\\-])openclaw(?![\w/\\-]|\.\w|\s+(?:doctor|plugins|automations|config|gateway)\s+--)/gi, 'Automnia')
}
