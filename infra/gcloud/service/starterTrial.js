import {createHash} from 'node:crypto';

// Only retire a trial after an independently paid monthly contract has
// replaced it on the same license. Never cancel on a click or an abandoned cart.
const contractQuery = `query VerifyUpgrade($id: ID!) { subscriptionContract(id: $id) { status nextBillingDate originOrder { id } customer { id } lines(first: 2) { nodes { variantId sellingPlanId quantity currentPrice { amount currencyCode } } } } }`;
const cancelMutation = `mutation RetireTrial($id: ID!) { subscriptionContractCancel(subscriptionContractId: $id) { contract { status } userErrors { message } } }`;
const contractGid = id => 'gid://shopify/SubscriptionContract/' + id;
const numericId = gid => String(gid || '').split('/').pop();

export async function verifyEarlyUpgrade(record, plan, order, contractId, graphql) {
  if (!record?.trialContractId || record.trialConvertedAt || plan.kind !== 'subscription' || plan.trialDays) return null;
  if (record.trialContractId !== record.subscriptionContractId || record.trialContractId === contractId ||
      !['starter','pro'].includes(plan.tier) || !record.customerId || record.customerId !== String(order.customer?.id) ||
      !/^\d+$/.test(contractId) || order.currency !== 'USD' || order.financial_status !== 'paid' ||
      order.test || order.cancelled_at || Math.round(Number(order.total_price) * 100) < plan.planPriceCents ||
      !Number.isFinite(Number(order.total_price))) throw new Error('Invalid trial upgrade order.');
  const c = (await graphql(contractQuery, {id:contractGid(contractId)})).data?.subscriptionContract;
  const line = c?.lines?.nodes?.[0];
  if (c?.status !== 'ACTIVE' || numericId(c.originOrder?.id) !== String(order.id) ||
      numericId(c.customer?.id) !== record.customerId || !(Date.parse(c.nextBillingDate) > Date.now()) ||
      c.lines.nodes.length !== 1 || line.quantity !== 1 || !plan.variantIds.includes(numericId(line.variantId)) ||
      !plan.sellingPlanIds.includes(numericId(line.sellingPlanId)) || line.currentPrice.currencyCode !== 'USD' ||
      Math.round(Number(line.currentPrice.amount) * 100) !== plan.planPriceCents) {
    throw new Error('Paid replacement contract not verified.');
  }
  return c.nextBillingDate;
}

export async function retireReplacedTrial(record, graphql) {
  if (!record?.trialRetirementPending) return;
  const old = record.trialContractId;
  if (!record.trialConvertedAt || !old || !record.subscriptionContractId || old === record.subscriptionContractId) {
    throw new Error('Unsafe trial retirement.');
  }
  const id = contractGid(old);
  const c = (await graphql(contractQuery, {id})).data?.subscriptionContract;
  const line = c?.lines?.nodes?.[0];
  if (!c || numericId(c.customer?.id) !== record.customerId || numericId(c.originOrder?.id) !== record.orderId ||
      c.lines.nodes.length !== 1 || !starterTrial.variantIds.includes(numericId(line?.variantId)) ||
      !starterTrial.sellingPlanIds.includes(numericId(line?.sellingPlanId))) throw new Error('Original trial not verified.');
  if (!['CANCELLED','EXPIRED','FAILED'].includes(c.status)) {
    const result = (await graphql(cancelMutation, {id})).data?.subscriptionContractCancel;
    if (result?.contract?.status !== 'CANCELLED') throw new Error('Trial retirement not confirmed.');
  }
  const update = {trialRetirementPending:false, trialRetiredAt:new Date().toISOString()};
  if (record._ref) await record._ref.update(update);
  Object.assign(record, update);
}

// This offer is deliberately separate from Starter Monthly. A free order,
// discount, refill, or a missing selling plan must never activate a trial.
export const starterTrial = Object.freeze({
  tier: 'starter', kind: 'subscription', mode: 'hosted_credits',
  trialDays: 3, trialTokens: 10_000_000, initialTokens: 36_000_000, planPriceCents: 1999,
  productIds: ['15580631990550'], variantIds: ['68333481230614'],
  sellingPlanIds: ['11368825110'], skus: ['AUTO-SUB-STARTER-TRIAL-3D'],
});

export function trialClaims(email, customerId) {
  const fields = String(email).trim().toLowerCase().split('@');
  if (fields.length !== 2 || !fields[0] || !fields[1] || !/^\d+$/.test(String(customerId))) return [];
  let [local, host] = fields;
  if (host === 'googlemail.com') host = 'gmail.com';
  if (host === 'gmail.com') local = local.split('+')[0].replaceAll('.', '');
  if (!local) return [];
  return ['email:' + local + '@' + host, 'customer:' + customerId]
    .map(value => createHash('sha256').update('automnia-starter-trial-v1:' + value).digest('hex'));
}

export function isTrialOrder(order, plan, now = Date.now()) {
  const item = order?.line_items?.[0];
  const start = Date.parse(order?.created_at);
  const spec = starterTrial;
  return order?.line_items?.length === 1 && Number(item.quantity) === 1 &&
    order.test !== true && !order.cancelled_at && order.financial_status === 'paid' &&
    order.currency === 'USD' && /^0(?:\.0+)?$/.test(String(order.total_price)) &&
    Number.isFinite(start) && start <= now + 60_000 && start + 72 * 3600_000 > now &&
    plan?.tier === spec.tier && plan.kind === spec.kind && plan.mode === spec.mode &&
    plan.trialDays === spec.trialDays && plan.trialTokens === spec.trialTokens &&
    plan.initialTokens === spec.initialTokens && plan.planPriceCents === spec.planPriceCents &&
    spec.productIds.includes(String(item.product_id)) && spec.variantIds.includes(String(item.variant_id)) &&
    spec.skus.includes(item.sku) && spec.sellingPlanIds.includes(String(plan.sellingPlanId));
}

export function trialConversionAllowed(record, plan, contract, order, now = Date.now()) {
  return Boolean(record?.trialEndsAt && !record.trialConvertedAt &&
    Date.parse(record.trialEndsAt) <= now && record.status !== 'revoked' &&
    ['trialing','active','payment_failed','payment_challenged'].includes(record.subscriptionStatus) &&
    record.subscriptionContractId === String(contract) &&
    record.customerId === String(order.customer?.id) &&
    plan.trialDays === 3 && plan.initialTokens === starterTrial.initialTokens &&
    plan.kind === 'subscription' && order.currency === 'USD' &&
    order.line_items?.length === 1 && Number(order.line_items[0].quantity) === 1 &&
    String(order.line_items[0].variant_id) === starterTrial.variantIds[0] &&
    Number(order.total_price) >= 19.99 && Number(order.line_items[0].price) === 19.99 &&
    !Number(order.line_items[0].total_discount || 0) && !order.line_items[0].discount_allocations?.length &&
    order.financial_status === 'paid' && !order.test && !order.cancelled_at);
}


export function trialAllowanceLabel(record) {
  const tokens = record?.onboarding?.initialTokens || starterTrial.trialTokens;
  return record?.trialCreditMeter ? (Number(tokens) / 1000).toLocaleString('en-US') + ' trial credits' : Number(tokens).toLocaleString('en-US') + ' AI tokens';
}
