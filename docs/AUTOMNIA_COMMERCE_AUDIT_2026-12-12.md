# Automnia commerce audit, December 12, 2026

## Production

The public API at `https://api.automnia.app` serves Cloud Run revision
`automnia-shopify-provisioner-mail-1212a` in `us-east1` at 100% traffic.
The previous revision was `automnia-shopify-provisioner-credits-1211`.
The old test URLs were detached. The previous revisions remain available
for rollback. The deployed release label stays at 1.0.31 for the current
installers. No binaries were replaced. All 21 public health checks passed.
On December 12 at 08:30 Eastern, both scheduled requests returned HTTP 200
on the new revision. Cloud Scheduler recorded success for both jobs.

## What the customer receives

| Purchase | Price in USD | Hosted credits | Metered tokens |
| --- | ---: | ---: | ---: |
| Starter trial for new customers | $0 for 72 hours | 10,000 | 10,000,000 |
| Starter, including renewal after the trial | $19.99 monthly | 100,000 | 100,000,000 |
| Pro | $29.99 monthly | 500,000 | 500,000,000 |
| BYOK | $29.99 once | 0 | 0 |
| Refills | $1, $5, $10, $25, $50, $100 | 10 to 1,000 | 10,000 to 1,000,000 |

The live catalog matched all ten configured variants. The trial uses a
separate unlisted product and a 100% introductory discount. Shopify requires
a card. The private page offers cancellation until the deadline. A verified
paid order funds conversion. A successful billing notification alone cannot
fund it. The direct product page now shows the same offer as the home page.

## Delivery and recovery

- Microsoft Graph authenticates as the application with Mail.Send. Automnia
  submits license mail through support@automnia.app with licenses@automnia.app
  in the From header. DNS checks found the Microsoft MX record, SPF, both DKIM
  keys and a DMARC quarantine policy. An Exchange trace is needed to establish
  final delivery or the actual From header seen by an external recipient.
- An upgrade or refill on an active account can retain its key. A distinct
  purchase has its own receipt and delivery state. The message includes the
  checkout email, key, sign-in or setup steps, and private installer page.
  Customers create their own password. Google sign-in is optional.
- Mail recovery runs every two minutes. Failed submissions back off up to an
  hour. Check exhausted records at 24 attempts. The final-day trial notice
  verifies Shopify state and omits the key. Billing and missed trial contract
  reconciliation run separately every 15 minutes.
- Shopify Messaging uses the store's separate sender. Both marketing flows
  require subscription and include unsubscribe links. Cart waits four hours
  and stops on further cart activity, checkout or purchase. It checks for
  previous abandonment mail within 14 days. Checkout waits ten hours and
  stops on purchase or another abandoned checkout. Its threshold includes
  all zero-dollar checkouts. Both check inventory.

## Evidence and follow-up

The visible history comprised six zero-dollar Pro orders and a zero-dollar
test trial. Five historical $0 contracts were active and one paused. The
test trial was canceled. No earlier contract was repriced or charged. Four
mail records were marked sent with no pending rows. The previous order
errors coincided with the test trial before its SKU was mapped. Later
deliveries returned HTTP 200.

The automated suite passed 83 tests. Infrastructure and service smoke tests
passed. Staged and live checks verified Firestore readiness, the plan hash,
the mail identity and five installer targets. The authenticated scheduler
can run mail recovery. Requests without its identity returned HTTP 401.
Search returned the corrected trial and credit terms from the updated Help
index. No real purchase, charge or test email was initiated.

For the first paid purchase, match the Shopify order ID to the grant and
delivery record. Check Exchange message trace before requesting a resend.
Confirm the private download and activation from the buyer's report without
asking them to disclose credentials. If rollback to the previous revision is
needed, pause the new mail job because the previous revision lacks its route.
Keep the existing billing schedule and verify the permanent URL after routing.
