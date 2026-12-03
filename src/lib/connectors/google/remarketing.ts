// T-15 (compliant version): website-visitor remarketing lists created in the owner's own Google Ads account. Rule-based on page
// URLs, so Google builds the audience from people who visited; no uploaded lists, no customer data, no de-anonymisation.
// Attach these lists ONLY to campaigns that target Missouri (Illinois visitors are never shown roofing offers; AGENTS.md section 1).
// Runs only through ads-apply.ts (dry-run by default). The rule JSON follows the Google Ads API UserList.rule_based_user_list
// shape; confirm with `--validate` (validateOnly) before the first real apply.

export type RemarketingList = { name: string; description: string; urlContains: string[]; excludeUrlContains: string[]; lifespanDays: number }

export const REMARKETING_LISTS: RemarketingList[] = [
  { name: 'RNM site visitors 30d (no thank-you)', description: 'Visited the site in the last 30 days and did not reach the thank-you page (did not submit a request).', urlContains: ['roofingnearmestl.com'], excludeUrlContains: ['/thank-you'], lifespanDays: 30 },
  { name: 'RNM free-inspection viewers 30d (no thank-you)', description: 'Opened /free-inspection in the last 30 days and did not reach the thank-you page.', urlContains: ['/free-inspection'], excludeUrlContains: ['/thank-you'], lifespanDays: 30 },
]

const operand = (value: string, days: number) => ({
  rule: { ruleItemGroups: [{ ruleItems: [{ name: 'url__', stringRuleItem: { operator: 'CONTAINS', value } }] }] },
  lookbackWindowDays: days,
})

export function userListOperation(l: RemarketingList): unknown {
  return {
    create: {
      name: l.name,
      description: l.description,
      membershipStatus: 'OPEN',
      membershipLifeSpan: l.lifespanDays,
      ruleBasedUserList: {
        prepopulationStatus: 'REQUESTED',
        flexibleRuleUserList: {
          inclusiveRuleOperator: 'OR',
          inclusiveOperands: l.urlContains.map((v) => operand(v, l.lifespanDays)),
          exclusiveOperands: l.excludeUrlContains.map((v) => operand(v, l.lifespanDays)),
        },
      },
    },
  }
}
