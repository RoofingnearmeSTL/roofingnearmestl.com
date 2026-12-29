# Lead delivery safeguards

Draft rollout plan. No schema, workflow or monitoring change runs on build or merge.
Owner approval is required before each live integration. Test with isolated fixtures first.
Keep the existing form save, eligibility rules and customer confirmation independent of alerts.

## Before enabling receipts

1. Verify the production migration history, RLS and grants for public.leads. Confirm no duplicate Meta landing keys. If duplicates exist, stop and review them. Never delete or replay records to make an index succeed.
2. Review these optional statements with the database owner. Use separate statements outside a transaction for concurrent indexes. Do not enable tracking unless all columns, indexes and service-role update/read permissions have been verified. Do not grant browser access.

```sql
select count(*) from (
  select landing_page from public.leads where landing_page ~ '^meta_lead_ad:[0-9]+$'
  group by landing_page having count(*) > 1
) duplicates;
alter table public.leads
  add column if not exists delivery_ref uuid,
  add column if not exists team_mail_id text,
  add column if not exists crm_state text
    check (crm_state in ('accepted', 'unknown', 'manual', 'confirmed'));
create unique index concurrently leads_delivery_ref_uniq
  on public.leads (delivery_ref) where delivery_ref is not null;
create unique index concurrently leads_meta_key_uniq
  on public.leads (landing_page) where landing_page ~ '^meta_lead_ad:[0-9]+$';
```

3. Configure server-only LEAD_FAILURE_TO for operational notices, RESEND_LEAD_CHECK_KEY for listing, and META_WATCH_FORM_ID for the expected active form. Verify the existing mail sender, cron secret, webhook and owner mailbox. LEAD_DELIVERY_TRACKING=1 starts tracking new submissions only. A missing schema triggers a fallback save and warning. Only the optional unique index prevents simultaneous Meta inserts across instances.
4. In an isolated n8n copy, preserve delivery_ref and deduplicate before any create. On verified RoofLink success or manual routing, POST JSON with delivery_ref and outcome (confirmed or manual) to /api/lead-receipt with a separate Bearer LEAD_RECEIPT_SECRET. Never send customer data in this callback. Confirmed cannot be downgraded. After testing, LEAD_CRM_CONFIRMATION=1 requires that acknowledgement. Without it, accepted means only n8n accepted the handoff.
5. Set LEAD_WATCH_HEARTBEAT_URL only to an approved HTTPS monitor that accepts empty POSTs. Configure it to notify independently after two missed hourly pings. A successful ping means the check ran and any required alert was accepted, not that all leads are delivered.

## Verification and recovery

- Simulate a failed website save, an incomplete Meta page, simultaneous deliveries, failed email, missing ZIP, CRM timeout, delayed callback and stopped monitor. Confirm a failed save never yields a price. Verify receipt handling against an isolated database before any production approval.
- The hourly receipt window covers 24 hours after a 15-minute grace period. Only the newest 100 mail records are visible. A missing match remains unconfirmed. The independent daily check compares totals only. Continue manual reconciliation across outages.
- A stable key protects one immediate team email retry. After a crash, unconfirmed steps require review. Never blindly resubmit a lead or repeat a CRM write on an ambiguous result. Search existing jobs and prior email delivery first. Correct only the missing step. Preserve Illinois restrictions.
- To pause receipt tracking, turn off LEAD_DELIVERY_TRACKING and coordinate the callback shutdown. Preserve all stored data. Continue manual monitoring. Reverting a deployment does not undo external settings.
