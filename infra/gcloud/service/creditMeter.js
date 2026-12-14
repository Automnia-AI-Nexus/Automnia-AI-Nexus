// One paid credit is 1,000 ledger units and budgets $0.00025 of model
// inference. These are integer units per token at global list prices.
// Legacy balances keep their original raw token value. New grants use model cost.
export function modelRates(model, now = Date.now()) {
  switch (model) {
    case 'gemini-3.8-flash':
      return now < Date.UTC(2027, 0, 1) ? [3, 15] : [6, 30];
    case 'gemini-4-hydrogen': return [6, 30];
    case 'gemini-4-neon': return [12, 60];
    case 'gemini-4-carbon': return [16, 80];
    default: throw new Error('Unpriced hosted model');
  }
}

export function paidGrant(plan) {
  if (plan.introductoryGrant) return plan.initialTokens;
  if (plan.kind !== 'subscription' && !plan.meterByCost) return 0;
  // A mixed cart may contain raw-token packs in addition to the subscription.
  return (plan.lines || [{plan}]).reduce((sum, {plan: item}) =>
    sum + (item.kind === 'subscription' ? item.initialTokens : item.meterByCost ? item.initialTokens * (item.quantity || 1) : 0), 0);
}

// Scale discounted purchases after a conservative payment-fee reserve.
// Full-price purchases keep their advertised allowance.
export function discountedGrant(plan, paidCents) {
  const full = Number(plan.planPriceCents);
  const net = cents => Math.max(0, cents * 0.95 - 30);
  if (!(full > 0) || !Number.isFinite(paidCents)) return 0;
  return Math.floor(plan.initialTokens * Math.min(1, net(paidCents) / net(full)));
}

export function splitBalance(source, total) {
  const paid = Math.min(total, Math.max(0, Math.floor(Number(source?.modelCreditUnits) || 0)));
  return {raw:total - paid, paid};
}

// Allocate raw tokens first, including any remaining trial or refill.
export function priceTurn(input, output, raw, rates) {
  const rawInput = Math.min(raw, input);
  const rawOutput = Math.min(raw - rawInput, output);
  return {
    raw:rawInput + rawOutput,
    paid:(input - rawInput) * rates[0] + (output - rawOutput) * rates[1],
  };
}

export function planTurn(balance, holds, input, maximum, model, now = Date.now()) {
  const rates = modelRates(model, now);
  let {raw, paid} = balance;
  for (const hold of Object.values(holds)) {
    if (hold.expiresAt > now) { raw -= hold.raw; paid -= hold.paid; }
  }
  raw = Math.max(0, raw);
  paid = Math.max(0, paid);
  const prompt = priceTurn(input, 0, raw, rates);
  const output = Math.min(maximum, raw - prompt.raw + Math.floor((paid - prompt.paid) / rates[1]));
  if (!Number.isSafeInteger(input) || input < 0 || !Number.isSafeInteger(output) || output < 1 || prompt.paid > paid) {
    throw Object.assign(new Error('Insufficient hosted budget'), {
      status:402, publicType:'insufficient_quota',
      publicMessage:'This request exceeds your available balance. Try a shorter conversation, upgrade or refill.',
    });
  }
  return {...priceTurn(input, output, raw, rates), input, output, rates, model, expiresAt:now + 900_000};
}

export function settleTurn(hold, total, promptTokens) {
  if (!hold) return {raw:total, paid:0};
  const input = Math.min(total, Math.max(0, Math.floor(Number(promptTokens) || hold.input)));
  const cost = priceTurn(input, total - input, hold.raw, hold.rates);
  // Never charge more than the authorized reservation.
  return {raw:cost.raw, paid:Math.min(cost.paid, hold.paid)};
}

