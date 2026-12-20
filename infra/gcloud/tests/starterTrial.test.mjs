import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { starterTrial as plan, trialClaims, isTrialOrder } from '../service/starterTrial.js';
import { readFileSync } from 'node:fs';
import { randomUUID, createHmac } from 'node:crypto';
import { once } from 'node:events';

const hour = 3600000;
const start = Date.parse('2026-12-10T22:00:00Z');
const end = new Date(start + 72 * hour).toISOString();
const future = new Date(start + 72 * hour + 31 * 24 * hour).toISOString();
const product = { product_id: plan.productIds[0], variant_id: plan.variantIds[0], sku: plan.skus[0], quantity: 1, price: '0.00' };
const origin = { id: '5001', customer: { id: '10001' }, email: 'trial.user@gmail.com',
  financial_status: 'paid', currency: 'USD', total_price: '0.00', created_at: new Date(start).toISOString(), line_items: [product] };
const config = { ...plan, sellingPlanId: plan.sellingPlanIds[0] };

test('the introductory grant requires one new, verified, zero dollar Starter order', () => {
  assert.equal(isTrialOrder(origin, config, start), true);
  for (const change of [{test:true},{financial_status:'pending'},{cancelled_at:end},{currency:'EUR'},
    {total_price:'0.01'},{total_price:null},{line_items:[product,product]},{line_items:[{...product,quantity:2}]},
    {line_items:[{...product,sku:'AUTO-SUB-STARTER-MONTHLY'}]}]) {
    assert.equal(isTrialOrder({...origin,...change}, config, start),false);
  }
  for (const change of [{trialTokens:15000},{initialTokens:100000},{trialDays:30},{trialTokens:100000},{sellingPlanId:'1'},{initialTokens:10000}])
    assert.equal(isTrialOrder(origin,{...config,...change},start),false);
  assert.equal(isTrialOrder(origin,config,Date.parse(end)),false);
  assert.deepEqual(trialClaims(origin.email,10001), trialClaims('TrialUser+more@googlemail.com',10001));
});

test('signed Shopify events, expiry, cancellation, billing retry limits and conversion', async t => {
  const secret = randomUUID();
  const mappings = JSON.parse(readFileSync(new URL('../shopify-plan-mappings.json', import.meta.url)));
  Object.assign(process.env, {LOCAL_IN_MEMORY_LICENSES:'true', SHOPIFY_WEBHOOK_SECRETS:secret, ADMIN_API_TOKEN: randomUUID(),
    SHOPIFY_ADMIN_API_TOKEN:'fixture', SHOPIFY_STORE_DOMAIN:'example.myshopify.com',
    AUTOMNIA_DOWNLOAD_BASE_URL:'https://example.test', AUTOMNIA_TEST_EMAIL_DELIVERY:'stub', EMAIL_SENDER:'licenses@example.test', MIGRATION_WRITE_MODE:'active',
    SHOPIFY_PLAN_MAPPINGS: JSON.stringify(mappings)});
  const hooks = registerHooks({load(url, ctx, next) {
    const mod = next(url,ctx);
    if (!url.endsWith('/service/server.js')) return mod;
    return {...mod,source: String(mod.source).replace('app.listen(port,', "export const listener = app.listen(0,'127.0.0.1',")+
      '\nexport { findLicenseBySubscriptionId, isEntitlementActive, claimDueSubscriptionBillingAttempt, billingRetryAtFor, claimBillingRetry, deductCredits, sendTrialNotices, licenseEmailMimeMessage, trialNoticeDue, pagedDocuments, signHelpSession, verifiedHelpSession, claimHostedRequest, trialControls, retryTrialRetirements };'};
  }});
  let now = start;
  t.mock.method(Date,'now',()=>now);
  const request = globalThis.fetch;
  const calls = [];
  let current = origin;
  let badDate = false;
  let liveStatus = 'CANCELLED';
  const contracts = new Map();
  const retired = [];
  let outage = true;
  t.mock.method(globalThis,'fetch', async (url,options) => {
    assert.match(url,/^https:\/\/example\.myshopify\.com\/admin\/api\/[^/]+\/graphql.json$/);
    const {query,variables:v} = JSON.parse(options.body);
    const op=query.split('(')[0].trim().split(' ').at(-1);
    calls.push(op);
    if (op === 'VerifyUpgrade') return Response.json({data:{subscriptionContract:contracts.get(v.id.split('/').pop())}});
    if (op === 'RetireTrial') {
      if (outage) return Response.json({}, {status:503});
      retired.push(v.id.split('/').pop());
      return Response.json({data:{subscriptionContractCancel:{contract:{status:'CANCELLED'}}}});
    }
    const price = {amount:'19.99',currencyCode:'USD'};
    const line={id:'gid://shopify/SubscriptionLine/123',quantity:1,variantId:product.variant_id,sellingPlanId:plan.sellingPlanIds[0],currentPrice:{...price,amount:'0.00'}};
    const contract={status:'ACTIVE',originOrder:{id:current.id},currencyCode:'USD',customer:current.customer,customerPaymentMethod:{id:'fixture'},
      billingPolicy:{interval:'MONTH',intervalCount:1}, lines:{nodes:[line]}};
    const data = { VerifyStarter:{subscriptionContract:contract}, GetSubscriptionContractLines:{subscriptionContract:contract},
      TrialNotice:{subscriptionContract:{...contract, status:liveStatus, nextBillingDate:end, customer:origin.customer,
        originOrder:{id:origin.id,test:false},orders:{nodes:[{id:origin.id}]},lines:{nodes:[{...line,currentPrice:price}]}}},
      ScheduleStarterTrial:{subscriptionBillingCycleScheduleEdit:{billingCycle:{cycleIndex:1,billingAttemptExpectedDate:badDate?future:end}}},
      StarterNextDate:{subscriptionContractSetNextBillingDate:{contract:{nextBillingDate:end}}},
      SetStarterRecurringPrice:{subscriptionContractProductChange:{lineUpdated:{currentPrice:price}}},
      CancelStarterTrial:{subscriptionContractCancel:{contract:{status:'CANCELLED'}}},
      CancelDuplicateTrial:{subscriptionContractCancel:{contract:{status:'CANCELLED'}}} }[op];
    if (op==='ScheduleStarterTrial') assert.equal(v.input.billingDate,end);
    if (op==='SetStarterRecurringPrice') assert.equal(v.currentPrice,'19.99');
    assert.ok(data,op);
    return Response.json({data});
  });
  const service = await import('../service/server.js');
  hooks.deregister();
  t.after(()=>service.listener.close());
  if (!service.listener.listening) await once(service.listener,'listening');
  const post = async (path,payload,expected=200) => {
    const body=JSON.stringify(payload);
    const res=await request('http://127.0.0.1:'+service.listener.address().port+'/shopify/webhooks/'+path,{
      method:'POST',headers:{'content-type':'application/json','x-shopify-shop-domain':'example.myshopify.com',
        'x-shopify-topic':path.replace(/-([^-]+)$/, '/$1').replaceAll('-', '_'),
        'x-shopify-webhook-id':randomUUID(),'x-shopify-hmac-sha256':createHmac('sha256',secret).update(body).digest('base64')},body});
    const data=await res.json();
    assert.equal(res.status,expected,JSON.stringify(data));
    return data.action;
  };
  const create=(id,order=origin,status=200)=>{
    current=order;
    return post('subscription-contracts-create',{id,origin_order:order,status:'active'},status);
  };
  assert.equal(await post('orders-paid',origin),'trial_requires_contract');
  assert.equal(await create('701'),'trial_provisioned');
  assert.equal(await create('701'),'subscription_contract_already_linked');
  assert.equal(await post('orders-paid',origin),'trial_requires_contract');
  const wallet=await service.findLicenseBySubscriptionId('701');
  const prefix = 'projects/fixture/engines/test/sessions/';
  const session = service.signHelpSession(prefix+'123','customer1');
  assert.equal(service.verifiedHelpSession(session,prefix,'customer1'),prefix+'123');
  assert.equal(service.verifiedHelpSession(session,prefix,'customer2'),null);
  assert.equal(service.verifiedHelpSession(prefix+'123',prefix,'customer1'),null);
  const release = await service.claimHostedRequest(wallet,'demo');
  assert.equal(await service.claimHostedRequest(wallet,'demo'),null);
  await release();
  await (await service.claimHostedRequest(wallet,'demo'))();
  assert.equal(wallet.tokenBalance,5_000_000);
  assert.equal(wallet.creditBalance,5000);
  assert.equal(wallet.trialEndsAt,end);
  assert.equal(wallet.nextBillingAt,end);
  assert.equal(wallet.onboarding.initialTokens,5_000_000);
  assert.equal(service.isEntitlementActive(wallet,Date.parse(end)-1),true);
  assert.equal(service.isEntitlementActive(wallet,Date.parse(end)),false);
  assert.equal(await create('702',{...origin,id:'5002',email:'trialuser+again@gmail.com',customer:{id:'20001'}}),'trial_already_used');
  assert.equal(await create('703',{...origin,id:'5003',email:'other@example.test'}),'trial_already_used');
  assert.equal(calls.filter(x=>x==='ScheduleStarterTrial').length,1);
  assert.equal(calls.filter(x=>x==='CancelDuplicateTrial').length,2);
  for (const [index,tier] of ['starter','pro'].entries()) {
    const trialId=String(810+index), replacement=String(910+index);
    const order={...origin,id:String(7100+index),email:tier+'@example.test',customer:{id:String(3100+index)}};
    assert.equal(await create(trialId,order),'trial_provisioned');
    const original=await service.findLicenseBySubscriptionId(trialId);
    const key=original.licenseKey;
    const page=service.trialControls(original,{o:order.id,t:'private'});
    assert.match(page,/products\/automnia-starter/);
    assert.match(page,/products\/automnia-pro/);
    assert.match(page,/cancel-trial/);
    const monthly=mappings.find(p=>p.tier===tier && !p.trialDays);
    const amount=(monthly.planPriceCents/100).toFixed(2);
    const paidOrder={...order,id:String(7200+index),subscription_contract_id:replacement,total_price:amount,
      next_billing_date:end,line_items:[{variant_id:monthly.variantIds[0],quantity:1,price:amount}]};
    const contract=(id,p)=>({status:'ACTIVE',customer:order.customer,originOrder:{id},nextBillingDate:future,
      lines:{nodes:[{quantity:1,variantId:p.variantIds[0],sellingPlanId:p.sellingPlanIds[0],
        currentPrice:{amount,currencyCode:'USD'}}]}});
    contracts.set(trialId,contract(order.id,plan));
    contracts.set(replacement,contract(paidOrder.id,monthly));
    await post('orders-paid',{...paidOrder,customer:{id:'99999'}},503);
    assert.equal(original.tokenBalance,5_000_000);
    assert.equal(await post('orders-paid',paidOrder),'subscription_updated');
    assert.equal(await post('orders-paid',paidOrder),'duplicate_ignored');
    const upgraded=await service.findLicenseBySubscriptionId(replacement);
    assert.equal(upgraded.trialRetirementPending,outage);
    outage=false;
    await service.retryTrialRetirements();
    await service.retryTrialRetirements();
    assert.equal(retired.filter(id=>id===trialId).length,1);
    assert.equal(retired.includes(replacement),false);
    assert.equal(await post('subscription-contracts-cancel',{id:trialId,status:'cancelled'}),'ignored');
    assert.equal(await create(trialId,order),'trial_already_converted');
    assert.equal(upgraded.licenseKey,key);
    assert.equal(upgraded.tier,tier);
    assert.equal(upgraded.nextBillingAt,future);
    assert.equal(upgraded.tokenBalance,5_000_000+monthly.initialTokens);
    assert.equal(service.trialControls(upgraded,{}),'');
    assert.equal(service.isEntitlementActive(upgraded),true);
    assert.equal(await service.claimDueSubscriptionBillingAttempt(upgraded,end),null);
  }
  const second={...origin,id:'5004',email:'second@example.test',customer:{id:'20002'}};
  assert.equal(await create('704',second),'trial_provisioned');
  const other=await service.findLicenseBySubscriptionId('704');
  const token=new URL(other.downloadAccessUrl).searchParams.get('t');
  const cancel = t => request('http://127.0.0.1:'+service.listener.address().port+'/download/cancel-trial',{
    method:'POST',body:new URLSearchParams({o:'5004',t,decision:'cancel'})});
  assert.equal((await cancel('invalid')).status,404);
  assert.equal((await cancel(token)).status,200);
  assert.equal((await cancel(token)).status,200);
  assert.equal(calls.filter(x=>x==='CancelStarterTrial').length,1);
  await post('subscription-contracts-cancel',{id:'704',status:'cancelled'});
  const cancelled=await service.findLicenseBySubscriptionId('704');
  assert.equal(service.isEntitlementActive(cancelled),false);
  assert.equal(await service.claimDueSubscriptionBillingAttempt(cancelled,end),null);
  badDate=true;
  await create('705',{...origin,id:'5005',email:'late@example.test',customer:{id:'20003'}},503);
  assert.equal(await service.findLicenseBySubscriptionId('705'),null);
  badDate=false;
  now=start+47*hour;
  assert.deepEqual(await service.sendTrialNotices(),{attempted:0,sent:0});
  now=start+48*hour;
  const beforeNotice = {...wallet.emailDelivery};
  const reminder = service.licenseEmailMimeMessage(wallet,{trialReminder:true});
  assert.ok(reminder.includes(new Date(end).toUTCString()) && reminder.includes('$19.99') && reminder.includes(wallet.downloadAccessUrl));
  assert.ok(!reminder.includes(wallet.licenseKey));
  assert.equal(service.trialNoticeDue({...wallet,trialConvertedAt:end}),false);
  assert.equal(service.trialNoticeDue({...wallet,subscriptionStatus:'paused'}),false);
  assert.equal(service.trialNoticeDue(wallet,Date.parse(end)),false);
  assert.deepEqual(await service.sendTrialNotices(),{attempted:1,sent:0});
  liveStatus='ACTIVE';
  now+=hour;
  const sweeps = await Promise.all([service.sendTrialNotices(), service.sendTrialNotices()]);
  assert.equal(sweeps.reduce((n,r)=>n+r.sent,0),1);
  assert.deepEqual(await service.sendTrialNotices(),{attempted:0,sent:0});
  assert.deepEqual(wallet.emailDelivery,beforeNotice);
  const docs = Array.from({length:201},(_,id)=>({id}));
  const page = (offset=0)=>({limit:n=>({get:async()=>({docs:docs.slice(offset,offset+n),size:Math.min(n,docs.length-offset)})}),
    startAfter:doc=>page(doc.id+1)});
  assert.deepEqual(await Array.fromAsync(service.pagedDocuments(page())),docs);
  const result=await service.deductCredits(wallet,500_000,'demo',{input:0,raw:0,paid:5_000_000,rates:[10,10]},0);
  assert.equal(await service.claimHostedRequest(wallet,'demo'),null);
  assert.equal(result.remainingTokens,0);
  assert.equal(await service.claimDueSubscriptionBillingAttempt(wallet,new Date(start+71*hour).toISOString()),null);
  now=Date.parse(end);
  const claim=await service.claimDueSubscriptionBillingAttempt(wallet,end);
  assert.equal(claim.billingAttemptMode,'initial');
  assert.equal(await service.claimDueSubscriptionBillingAttempt(wallet,end),null);
  for(const retryCount of [0,1,2,3]){
    const retry=service.billingRetryAtFor({topic:'subscription_billing_attempts/failure',failureCode:'INSUFFICIENT_FUNDS',retryCount,now:end});
    assert.equal(retry,retryCount<3?new Date(now+24*hour).toISOString():null);
  }
  assert.equal(service.billingRetryAtFor({topic:'subscription_billing_attempts/failure',failureCode:'INVALID_PAYMENT_METHOD',retryCount:0,now:end}),null);
  const retryFor = nextBillingAt => service.claimBillingRetry({subscriptionContractId:'701',subscriptionStatus:'payment_failed',
    billingRetryAt: end, billingFailureCode:'INSUFFICIENT_FUNDS', nextBillingAt},end);
  assert.equal((await retryFor(end)).billingRetryIdempotencyKey,(await retryFor(end)).billingRetryIdempotencyKey);
  assert.notEqual((await retryFor(end)).billingRetryIdempotencyKey,(await retryFor(future)).billingRetryIdempotencyKey);
  await post('subscription-billing-attempts-success',{subscription_contract_id:'701',next_billing_date:future});
  assert.equal(service.isEntitlementActive(wallet),false);
  const paid={...origin,id:'6001',subscription_contract_id:'gid://shopify/SubscriptionContract/701',total_price:'19.99',next_billing_date:future,line_items:[{...product,price:'19.99'}]};
  assert.equal(await post('orders-paid',paid),'subscription_updated');
  assert.equal(await post('orders-paid',paid),'duplicate_ignored');
  const updated=await service.findLicenseBySubscriptionId('701');
  assert.equal(updated.tokenBalance,23_400_000);
  assert.equal(updated.creditBalance,23_400);
  assert.equal(updated.licenseKey,wallet.licenseKey);
  assert.equal(service.isEntitlementActive(updated),true);
  await post('subscription-contracts-update',{id:'701',status:'paused',updated_at:'2026-05-03T09:00:00Z'});
  await post('subscription-contracts-update',{id:'701',status:'active',updated_at:'2026-05-03T08:00:00Z'});
  assert.equal(updated.subscriptionStatus,'paused', 'a delayed active event must not undo a pause');
});
