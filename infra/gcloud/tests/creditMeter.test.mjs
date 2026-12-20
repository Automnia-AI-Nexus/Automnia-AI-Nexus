import {test} from 'node:test';
import assert from 'node:assert/strict';
import {modelRates, planTurn, settleTurn, discountedGrant, paidGrant} from '../service/creditMeter.js';

test('paid credit cost covers input and output for each model and January prices', () => {
  for (const [model, input, output] of [['gemini-4-hydrogen',1.5,7.5],['gemini-4-neon',3,15],['gemini-4-carbon',4,20]]) {
    const rates=modelRates(model);
    assert.equal(rates[0]/4,input);
    assert.equal(rates[1]/4,output);
    const hold=planTurn({raw:0,paid:36_000_000},{},100_000,32768,model);
    assert.ok(hold.paid<=36_000_000);
    assert.deepEqual(settleTurn(hold,101_000,100_000),{raw:0,paid:100_000*rates[0]+1_000*rates[1]});
  }
  assert.deepEqual(modelRates('gemini-3.8-flash',Date.UTC(2026,11,31)),[3,15]);
  assert.deepEqual(modelRates('gemini-3.8-flash',Date.UTC(2027,0,1)),[6,30]);
  assert.throws(()=>modelRates('unknown'));
});

test('concurrent reservations and raw balances cannot exceed available funds', () => {
  const now=Date.UTC(2026,11,13);
  const balance={raw:1000,paid:6000};
  const a=planTurn(balance,{},1000,200,'gemini-4-hydrogen',now);
  assert.throws(()=>planTurn(balance,{a},1,200,'gemini-4-hydrogen',now),{status:402});
  assert.deepEqual(settleTurn(a,1100,1000),{raw:1000,paid:3000});
});

test('discounted grants shrink after fee reserve and cannot exceed full allowance', () => {
  const plan={planPriceCents:1999,initialTokens:36_000_000};
  assert.equal(discountedGrant(plan,1999),36_000_000);
  assert.equal(discountedGrant(plan,3000),36_000_000);
  assert.equal(discountedGrant(plan,1),0);
  assert.ok(discountedGrant(plan,1000)<18_000_000);
});

test('a license in a mixed cart does not turn metered refills into raw tokens', () => {
  const license = { kind: 'license', initialTokens: 0 };
  const refill = { kind: 'topup', quantity: 2, initialTokens: 5000, meterByCost: true };
  assert.equal(paidGrant({ ...license, lines: [{plan:license},{plan:refill}] }), 10000);
});
