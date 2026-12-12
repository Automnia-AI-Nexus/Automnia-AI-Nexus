# Shopify monthly subscription setup

Automnia offers two paid monthly subscriptions and a three-day Starter
trial for new customers checking out in USD.

| Plan | Monthly price | SKU | Initial hosted credits |
| --- | ---: | --- | ---: |
| Starter trial | $0 for 72 hours, then $19.99/month | `AUTO-SUB-STARTER-TRIAL-3D` | 10,000 |
| Starter | $19.99 | `AUTO-SUB-STARTER-MONTHLY` | 100,000 |
| Pro | $29.99 | `AUTO-SUB-PRO-MONTHLY` | 500,000 |

The ledger uses 1,000 metered tokens per credit. Store 10,000,000 trial tokens, 100,000,000 Starter tokens and 500,000,000 Pro tokens. Refill quantities remain unchanged.

Pro is a recurring subscription. It does not grant permanent access. Cancelling
or otherwise ending the Shopify subscription must end the hosted entitlement.
The Admin API client credentials and webhook signing secret must belong to the
new Shopify app and destination store.

## How the Starter trial works

The trial uses a separate unlisted product on the main store. Its selling
plan has a 100% initial discount and a $19.99 recurring price after cycle 1.
Shopify initially creates a monthly contract. The provisioner must move
cycle 1 and the contract's next billing date to 72 hours after the origin
order, then verify the USD renewal price before granting access.

- Keep the IDs in `infra/gcloud/service/starterTrial.js`, the plan map and
  the theme in sync. The regular catalog bootstrap leaves the trial alone.
- The contract webhook checks the origin order, payment method, customer,
  currency, selling plan, variant and quantity. The $0 order alone never
  grants tokens. Test orders do not provision live accounts.
- Trial claims check both Shopify customer ID and normalized email, including
  Gmail aliases. Duplicate verified trial contracts are canceled.
- Trial access starts with 10,000 hosted credits. The first paid order adds 100,000
  credits once. A billing attempt notification alone cannot fund a wallet.
- The private setup page offers cancellation before the deadline. Confirming
  cancellation ends trial access immediately. The service rechecks the
  Shopify contract before billing.
- The mail scheduler checks every two minutes for missed license emails
  and for trial deadlines within the next 24 hours. The renewal notice has
  a separate delivery record on the license. It includes a cancellation
  link and omits the license key. Cancellation, expiry, conversion or a
  newer order on the contract prevent the notice from being sent.
- The billing scheduler checks every 15 minutes for missed trial contract
  webhooks and due subscription charges. Only eligible failures can be retried,
  up to three times, at least 24 hours apart.

## Configure the destination products

1. Create a Starter product and a Pro product in the destination Shopify store.
   Use the SKUs above and set the monthly recurring prices shown in the table.
2. Create a flat monthly selling plan for each direct paid product. Keep the
   free introduction on its own product. Attach each plan to its variant
   and collect the recurring payment through Shopify checkout.
3. Create or select the `automnia-plans-and-refills` collection and include
   both subscription products.
4. Record each product ID, variant ID, and selling plan ID in
   `infra/gcloud/shopify-plan-mappings.json`. The webhook resolver uses these
   IDs and the SKUs to identify the purchased entitlement.
5. Verify the collection checkout URL in `infra/gcloud/config.psd1` opens the
   destination store and exposes the two subscription products.

Selling plans created through Shopify's Admin API are app-owned. Create them
with the new Automnia app so that the same app can read and maintain the plan
group. The new app installation must have the required product, purchase
option, order, and subscription-contract scopes granted before provisioning.

## Configure webhook and Admin API credentials

The Cloud Run service reads two destination-specific secrets:

- `automnia-shopify-webhook-secrets`: the new app's webhook signing secret.
- `automnia-shopify-admin-api-token`: JSON containing `client_id`,
  `client_secret`, and `store_domain` for the new app and destination store.

The Admin API credential is used for the Shopify client-credentials token
exchange and to resolve subscription contract details. Never copy the old
store's Admin API credential into the destination project.

The app must subscribe to the order, subscription-contract, subscription
billing, cancellation, pause, failure, and expiration webhook topics configured
in `infra/gcloud/shopify-app-new/automnia-ai-nexus/shopify.app.toml`. Shopify
webhook deliveries are idempotent; duplicate delivery IDs must not grant tokens
or send duplicate account emails.

## Existing subscribers

Shopify subscription contracts and saved payment methods are not moved by the
Firestore migration. Keep the old store and app available while customers
reauthorize on the destination or an approved Shopify payment-method migration
is completed. Recreate each destination contract through the new selling plan,
then verify that its origin order and product mapping produce the correct
entitlement. Do not disable the old billing flow or route `api.automnia.app` to
the destination until existing subscribers have a documented transition path.

See [Shopify subscription contracts](https://shopify.dev/docs/apps/build/purchase-options/subscriptions/contracts),
[migrating subscription contracts](https://shopify.dev/docs/apps/build/purchase-options/subscriptions/migrate-to-subscriptions-api/migrate-subscription-contracts),
and [migrating payment methods](https://help.shopify.com/en/manual/products/purchase-options/subscriptions/migrating-payment-methods).

## Verify the purchase lifecycle

Use Shopify Payments single-checkout test mode. Confirm the test banner
and simulated payment method before submitting. Test orders are excluded
from live wallet grants. Run `infra/gcloud/tests/starterTrial.test.mjs`
to verify simulated grants, cancellation and expiry. For paid customers,
monitor the following events without triggering manual charges.

1. Complete checkout for the monthly plan and confirm the correct order SKU,
   variant, and selling plan are present.
2. Confirm the contract-created and paid-order webhook deliveries resolve to
   the intended plan and grant the initial token balance once.
3. Confirm the stored entitlement includes the contract ID, active subscription
   status, and next billing date, with `permanentAccess` false for Pro.
4. Replay a webhook delivery with the same delivery ID and confirm it does not
   grant tokens or send another welcome email.
5. Cancel the contract and confirm the hosted entitlement and installer access
   are disabled; test pause, billing failure, and expiration paths as well.
6. Confirm the next recurring billing attempt is made by the destination
   scheduler only after the new project is activated.

The local service smoke check covers request handling and idempotency. It does
not replace checkout, webhook-delivery, or recurring-billing verification in
the destination Shopify store.
