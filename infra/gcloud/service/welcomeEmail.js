import {trialAllowanceLabel} from './starterTrial.js';
import { AUTOMNIA_DESKTOP_VERSION } from './releaseMetadata.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
export const automniaLogoUrl = 'https://automnia.app/cdn/shop/t/15/assets/an-automnia-lockup.png';

function privatePage(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? escapeHtml(parsed.href) : '';
  } catch {
    return '';
  }
}

function messageFrame(preview, content) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;background:#eff3f2;font:16px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;color:#172827">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preview)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#eff3f2"><tr><td align="center" style="padding:24px 10px">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:580px;text-align:left;background:#fff;border:1px solid #d9e1de;border-radius:16px;border-spacing:0">
<tr><td style="background:#12191b;border-radius:15px 15px 0 0;padding:26px 6%">
<a href="https://automnia.app" style="color:#a2f2dc;text-decoration:none"><img src="${automniaLogoUrl}" alt="Automnia" width="182" style="display:block;width:182px;height:auto;max-width:100%"></a>
</td></tr>
<tr><td style="padding:28px 6%;overflow-wrap:anywhere">${content}</td></tr>
<tr><td style="padding:20px 6%;border-top:1px solid #dce6e2;color:#516463;font-size:14px">
Need help? <a href="mailto:support@automnia.app" style="color:#106655">Contact Automnia support</a>
</td></tr></table></td></tr></table></body></html>`;
}

function actionButton(url, label) {
  const href = privatePage(url);
  return href ? `<a href="${href}" style="display:inline-block;border-radius:9px;padding:13px 20px;background:#13372f;color:#aff6df;text-decoration:none;font-weight:600">${escapeHtml(label)}</a>` : '';
}

export function buildTrialReminderHtml(record, message, action) {
  return messageFrame('Review your renewal date and manage your Starter trial.', `
    <h1 style="font-size:25px;line-height:1.25;margin:0 0 16px">Your Starter trial ends soon</h1>
    <p>${escapeHtml(message)}</p><p>${escapeHtml(action)}</p>
    ${actionButton(record.downloadAccessUrl, 'Manage or cancel your trial')}`);
}

function accessDescription(record) {
  if (record?.mode === 'byok') return 'BYOK access is active. You can connect your own provider from Automnia Settings.';
  if (record?.permanentAccess) return 'Permanent Automnia access is active for this account.';
  return 'Automnia Cloud credits are available for this account.';
}

function onboardingInstructions(record, context = {}) {
  const instructions = Array.isArray(record?.onboarding?.instructions) ? record.onboarding.instructions : [];
  return context.isAccountUpdate
    ? [
      'Open the Automnia AI Nexus app and choose Account & License.',
      'Use the purchase email and license key in this message to link or recover your existing account.',
      'Sign in with your Automnia password. Google sign-in is optional.',
      'Your account keeps the same license key across plan changes.',
    ]
    : instructions.length
    ? instructions
    : [
      'Open the Automnia AI Nexus app.',
      'Choose Link your Automnia purchase or Account & License.',
      'Enter the purchase email and license key from this message.',
      'Create or sign in with your Automnia password. Google sign-in is optional.',
    ];
}

export function buildLicenseEmailHtml(record, context = {}) {
  const name = escapeHtml(record?.onboarding?.customerName || 'there');
  const email = escapeHtml(record?.email || '');
  const licenseKey = escapeHtml(record?.licenseKey || '');
  const tier = escapeHtml(record?.tier || 'Automnia access');
  const purchasePlan = escapeHtml(context.purchasePlan || '');
  const access = escapeHtml(accessDescription(record));
  const downloadAccessUrl = String(record?.downloadAccessUrl || '').trim();
  const greeting = name === 'there' ? 'Welcome to Automnia.' : `Welcome, ${name}.`;
  const heading = context.zeroValueOrder ? 'Your existing license key'
    : context.isAccountUpdate ? 'Your account is updated' : greeting;
  const introduction = record.trialEndsAt && !record.trialConvertedAt && !context.isAccountUpdate
    ? 'Your Starter trial with ' + trialAllowanceLabel(record) + ' ends at ' + escapeHtml(record.trialEndsAt.replace('T',' ').replace('.000Z',' UTC')) + '. After that, Starter costs $19.99 per month for 36,000 hosted credits until canceled. Open your private download page to upgrade early with the same email or choose Cancel trial before renewal.'
    : context.zeroValueOrder
    ? 'This $0 order did not add plan access or credits. This message contains the license key for your existing account, which remains available to you.'
    : context.isAccountUpdate
    ? 'Your new plan order is linked to your existing Automnia account. Keep using the same license key below to access your account.'
    : 'Thank you for choosing Automnia AI Nexus. Your purchase has been provisioned and your account is ready to link.';
  const download = privatePage(downloadAccessUrl) ? `
    <p style="margin:24px 0 8px">${actionButton(downloadAccessUrl, 'Download Automnia v' + AUTOMNIA_DESKTOP_VERSION)}</p>
    <div style="font-size:13px;color:#50635f">Your secure download · v${AUTOMNIA_DESKTOP_VERSION} · Keep this link private.</div>` : '';
  const instructions = onboardingInstructions(record, context)
    .map(text => `<li style="margin-bottom:8px">${escapeHtml(text)}</li>`).join('');
  return messageFrame(context.isAccountUpdate ? 'Review your plan and access your installers.' : 'Your license and a private link to your desktop app.', `
    <h1 style="font-size:26px;line-height:1.25;letter-spacing:-.5px;margin:0 0 12px">${heading}</h1>
    <p style="margin:0 0 22px;color:#435754">${introduction}</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;background:#f1f8f5;border:1px solid #cee4db;border-radius:12px">
    <tr><td style="padding:18px;word-break:break-word">
      <div style="font-size:13px;color:#236953;font-weight:600">Your secure access details</div>
      <div style="margin:8px 0 4px;overflow-wrap:anywhere">${email}</div>
      <div style="color:#4a605c;font-size:14px">${purchasePlan || tier} · ${access}</div>
      <div style="font-size:13px;margin:16px 0 5px;font-weight:600">License key</div>
      <div style="font:600 16px/1.6 Consolas,monospace;letter-spacing:.3px;word-break:break-all;color:#103a30">${licenseKey}</div>
    </td></tr></table>
    ${download}
    <h2 style="font-size:18px;margin:26px 0 12px">${context.isAccountUpdate ? 'Use your existing account' : 'Get started'}</h2>
    <ol style="margin:0;padding-left:22px;font-size:15px;color:#435754">${instructions}</ol>
    <p style="margin:24px 0 0;font-size:13px;color:#50635f">Keep this message private. Automnia support will never ask you to post your license key publicly.</p>`);
}
