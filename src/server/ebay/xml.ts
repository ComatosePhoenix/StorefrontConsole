import { XMLParser } from "fast-xml-parser";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  allowBooleanAttributes: true,
});

export function parseXml(xml: string): Record<string, unknown> {
  return parser.parse(xml) as Record<string, unknown>;
}

export function asArray<T>(value: T | T[] | null | undefined): T[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

export function textOf(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "object") {
    const node = value as Record<string, unknown>;
    if ("#text" in node) return textOf(node["#text"]);
    if ("__cdata" in node) return textOf(node["__cdata"]);
  }
  return "";
}

export function numberOrNull(value: unknown): number | null {
  const text = textOf(value).trim();
  if (!text) return null;
  const num = Number(text);
  return Number.isFinite(num) ? num : null;
}

export function attr(value: unknown, name: string): string | null {
  if (!value || typeof value !== "object") return null;
  const node = value as Record<string, unknown>;
  const found = node[`@_${name}`];
  return found === undefined || found === null ? null : String(found);
}

/** Escape text for use inside an XML element or attribute. */
export function xmlEscape(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function el(
  name: string,
  value: unknown,
  attrs?: Record<string, string | number | null | undefined>,
): string {
  let attrsXml = "";
  if (attrs) {
    for (const [key, raw] of Object.entries(attrs)) {
      if (raw === null || raw === undefined) continue;
      attrsXml += ` ${key}="${xmlEscape(raw)}"`;
    }
  }
  if (value === null || value === undefined || value === "") {
    return `<${name}${attrsXml}/>`;
  }
  return `<${name}${attrsXml}>${xmlEscape(value)}</${name}>`;
}

/** Wrap text in CDATA, splitting any embedded terminator. */
export function cdata(value: string): string {
  return String(value ?? "").replace(/]]>/g, "]]]]><![CDATA[>");
}

/**
 * Serialise a subtree that came from a parsed eBay response. Key insertion
 * order is preserved, which keeps eBay's original element ordering intact.
 */
export function serializeNode(name: string, node: unknown): string {
  if (node === null || node === undefined || node === "") return `<${name}/>`;
  if (Array.isArray(node)) {
    return node.map((child) => serializeNode(name, child)).join("");
  }
  if (typeof node !== "object") {
    return el(name, node);
  }

  const obj = node as Record<string, unknown>;
  let attrs = "";
  for (const [key, value] of Object.entries(obj)) {
    if (!key.startsWith("@_")) continue;
    attrs += ` ${key.slice(2)}="${xmlEscape(value)}"`;
  }

  const textParts: string[] = [];
  const children: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    if (key.startsWith("@_")) continue;
    if (key === "#text" || key === "__cdata") {
      textParts.push(String(value ?? ""));
      continue;
    }
    children.push(serializeNode(key, value));
  }

  const text = textParts.join("");
  if (children.length === 0 && !text) return `<${name}${attrs}/>`;
  return `<${name}${attrs}>${xmlEscape(text)}${children.join("")}</${name}>`;
}
