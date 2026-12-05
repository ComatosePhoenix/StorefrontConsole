import { rowToAccount, type AccountRow } from "../model.ts";

export interface ResolvedPolicies {
  businessPolicies: boolean;
  policyIds: { fulfillment?: string; payment?: string; return?: string };
}

/**
 * Picks the SellerProfiles ids a listing must carry when created or revised on
 * this account: the account's saved defaults, falling back to the first policy
 * eBay returned for that kind.
 */
export function resolvePolicies(account: AccountRow): ResolvedPolicies {
  const dto = rowToAccount(account);
  const policies = dto.policies;
  const defaults = policies?.defaults ?? {};

  return {
    businessPolicies: dto.businessPoliciesEnabled,
    policyIds: {
      fulfillment:
        defaults.fulfillmentPolicyId ?? policies?.fulfillment[0]?.id ?? undefined,
      payment: defaults.paymentPolicyId ?? policies?.payment[0]?.id ?? undefined,
      return: defaults.returnPolicyId ?? policies?.return[0]?.id ?? undefined,
    },
  };
}

export function missingPolicyKinds(policyIds: ResolvedPolicies["policyIds"]): string[] {
  return [
    policyIds.fulfillment ? null : "fulfillment",
    policyIds.payment ? null : "payment",
    policyIds.return ? null : "return",
  ].filter((value): value is string => value !== null);
}

export function parsePictures(picturesJson: string): string[] {
  try {
    const parsed = JSON.parse(picturesJson) as unknown;
    return Array.isArray(parsed)
      ? [...new Set(parsed.filter((value): value is string => typeof value === "string").map((value) => value.trim()))].filter(Boolean)
      : [];
  } catch {
    return [];
  }
}
