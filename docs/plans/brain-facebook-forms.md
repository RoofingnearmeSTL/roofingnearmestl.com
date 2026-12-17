# Plan: Facebook lead forms from the brain

Status: built on branch `feat/brain-facebook-forms`, on top of `feat/brain-eden-ads` (Dec 16 2026). Not merged, not tried
against the real Page or ad account.

## Goal

Mike can ask Claude to "copy my Missouri form and add ZIP and email" and use the new form in his ad. A published
Facebook form can't be edited, by anyone, so a change is always a new form.

## Flow

1. `fb_form_list`: the Page's forms, what each asks, what is missing (ZIP, phone, email) and which ads use it.
2. `fb_form_draft`: a new form, or a copy with changes. Saved as a queue decision; nothing is created.
3. Mike's yes (`queue_decide`), then `fb_form_create` creates exactly that form. No ad changes.
4. `fb_ad_form_draft`: "use this form in that ad", saved as a second decision.
5. Mike's yes, then `fb_ad_form_switch` gives the ad a new creative in which only the form differs.

## Rules

- ZIP, full name, phone and email are always asked. RoofLink refuses a lead without a phone or ZIP.
- Every word goes through `lintContent` for the form's state, when saved and again before creating. Illinois is
  exterior-only and uses the Illinois phone number. The privacy policy is always ours.
- Question keys are fixed so `src/lib/meta-leads.ts` reads the service, ZIP and contact details correctly.
- What Mike approved is hashed; a changed draft is refused. Writes need `ADS_AUTOMATION=on` and are owner-only in the
  cockpit.
- Creating first looks for a form with the same name, so a retry after a timeout never makes a second one.
- Switching refuses when the ad changed since Mike saw it, and for ads it can't copy exactly: Advantage+ or dynamic
  creative, and ads made from an existing post. Those are changed in Ads Manager.
- The tools read questions and Meta's own lead count, never a lead.

## Not covered

- Cover photos, and questions that depend on an earlier answer. A copy leaves them out and says so.
- Archiving old forms.

## Settings (Vercel, production)

`META_SYSTEM_USER_TOKEN` and `META_PAGE_ID` for listing, drafting a copy and creating. `META_AD_ACCOUNT_ID` as well to see
which ads use a form and to switch one; the system user also needs access to that ad account. `ADS_AUTOMATION=on` for
creating and switching. The token needs `pages_manage_ads`, `pages_read_engagement`, `pages_show_list` and
`ads_management`.
