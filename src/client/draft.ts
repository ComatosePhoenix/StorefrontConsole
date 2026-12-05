import type { ItemSpecific } from "../shared/types.ts";

/** One picture URL per line, trimmed and de-duplicated. */
export function parsePicturesText(value: string): string[] {
  return [...new Set(value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
}

export function formatPicturesText(pictures: string[]): string {
  return pictures.join("\n");
}

/**
 * Item specifics use a compact line format: `Brand: Canon` or
 * `Size: M; L`. It keeps the draft form readable without a JSON editor.
 */
export function parseSpecificsText(value: string): ItemSpecific[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const separator = line.indexOf(":");
      const name = separator === -1 ? line : line.slice(0, separator);
      const rest = separator === -1 ? "" : line.slice(separator + 1);
      return {
        name: name.trim(),
        values: rest
          .split(";")
          .map((part) => part.trim())
          .filter(Boolean),
      };
    })
    .filter((specific) => specific.name.length > 0 && specific.values.length > 0);
}

export function formatSpecificsText(specifics: ItemSpecific[]): string {
  return specifics
    .map((specific) => `${specific.name}: ${specific.values.join("; ")}`)
    .join("\n");
}

export interface DraftShippingDefaults {
  service: string;
  cost: string;
  returnsAccepted: boolean;
  returnsWithin: string;
  returnPaidBy: string;
}

function nodeText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (typeof value === "object") {
    const node = value as Record<string, unknown>;
    if ("#text" in node) return nodeText(node["#text"]);
    if ("__cdata" in node) return nodeText(node["__cdata"]);
  }
  return "";
}

function firstNode(value: unknown): Record<string, unknown> | undefined {
  const candidate = Array.isArray(value) ? value[0] : value;
  return candidate && typeof candidate === "object"
    ? (candidate as Record<string, unknown>)
    : undefined;
}

/** Reads the simple flat-rate / return fields back out of stored eBay nodes. */
export function readShipping(
  shipping: unknown,
  returnPolicy: unknown,
): DraftShippingDefaults {
  const details = firstNode(shipping) ?? {};
  const options = firstNode(details.ShippingServiceOptions) ?? {};
  const returns = firstNode(returnPolicy) ?? {};
  const accepted = nodeText(returns.ReturnsAcceptedOption);

  return {
    service: nodeText(options.ShippingService) || "USPSPriority",
    cost: nodeText(options.ShippingServiceCost) || "0.00",
    returnsAccepted: accepted !== "ReturnsNotAccepted",
    returnsWithin: nodeText(returns.ReturnsWithinOption) || "Days_30",
    returnPaidBy: nodeText(returns.ShippingCostPaidByOption) || "Buyer",
  };
}
