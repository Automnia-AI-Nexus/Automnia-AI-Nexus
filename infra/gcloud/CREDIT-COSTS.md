# Hosted credit costs

Rates verified on December 13, 2026 against https://cloud.google.com/model-garden/pricing.
Production uses the global Vertex endpoint. Recheck rates before changing location, models, service priority or paid tool integrations.

| Product | Price | New allowance | Model cost at full use |
| --- | --- | --- | --- |
| Three day trial | $0 | 10,000 credits with Swift | $2.50 |
| Starter monthly | $19.99 | 36,000 credits | $9.00 |
| Pro monthly | $29.99 | 50,000 credits | $12.50 |
| Refill | $1 per unit | 1,600 credits | $0.40 per unit |
| BYOK | $29.99 one time | No hosted grant | Customer pays their provider |

Each new credit budgets $0.00025 of model usage. The ledger uses 1,000 integer units per credit.
All new trial, monthly and refill grants carry modelCreditUnits. Existing balances retain their original terms. Trial and Starter can use Swift only. Pro includes Swift, Balanced, Pro and Frontier.

| Model | Input dollars per million | Output including reasoning dollars per million | Credits per 1,000 input / output tokens |
| --- | --- | --- | --- |
| Flash through December 31, 2026 | $0.75 | $3.75 | 3 / 15 |
| Flash from January 1, 2027 | $1.50 | $7.50 | 6 / 30 |
| Hydrogen | $1.50 | $7.50 | 6 / 30 |
| Neon | $3.00 | $15.00 | 12 / 60 |
| Carbon | $4.00 | $20.00 | 16 / 80 |

At full-price billing, Starter leaves $10.99 and Pro leaves $17.49 before payment fees and other expenses.
Using a conservative planning reserve of 5% plus $0.30 per payment leaves about $9.69 and $15.69 respectively.
This fee reserve is an assumption, not the store's verified payment processor rate. Shopify lists US Basic card rates starting at 2.9% plus $0.30 at https://www.shopify.com/pricing.
The worst-case trial cost would reduce the first Starter month's amount after this reserve to about $7.19.
Discounted grants scale down after the same fee reserve, capped at the advertised full-price allowance.

These amounts are contribution toward hosting, fixed Shopify fees, support, taxes, refunds, chargebacks and acquisition costs. They are not a guarantee of net profit.
Existing legacy grants create additional model-cost exposure and are not silently reduced by this release.

The service counts provider input tokens and reserves wallet capacity transactionally before generation, including concurrent requests.
It meters successful responses including reasoning, charges usage from empty successful responses before fallback, restricts fallback models by tier and collects streaming usage after a client disconnects.
Unknown network failures or worker crashes can still leave provider usage requiring reconciliation. The reservation alone is not a provider spending cap.
The service caps requested generation output at 32,768 tokens. No grounding, paid search or other separately billed provider features are enabled by this change.

Release evidence includes 39 cloud-service tests, the credit display test, service smoke checks, a successful standalone build and 21 passing production health checks.
Cloud Run revision automnia-shopify-provisioner-swiftcredit1213 serves all production traffic.
