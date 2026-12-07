/**
 * Offline self-test for the parts that are easy to get subtly wrong:
 * parsing a GetItem response, normalising it, and rebuilding a valid
 * AddFixedPriceItem / VerifyAddFixedPriceItem request.
 *
 * Run with: npm run selftest
 */
import assert from "node:assert/strict";
import { buildFixedPriceXml, normalizeItem } from "../src/server/ebay/mapping.ts";
import { parseActiveListPagination } from "../src/server/ebay/pagination.ts";
import { parseXml, textOf } from "../src/server/ebay/xml.ts";
import type { ListingRow } from "../src/server/model.ts";

const getItemResponse = `<?xml version="1.0" encoding="UTF-8"?>
<GetItemResponse xmlns="urn:ebay:apis:eBLBaseComponents">
  <Ack>Success</Ack>
  <Item>
    <ItemID>110556677889</ItemID>
    <Title>Vintage Camera Lens 50mm f/1.4</Title>
    <SubTitle>Tested and working</SubTitle>
    <SKU>CAM-50-001</SKU>
    <Description><![CDATA[<div class="desc"><p>Sharp lens.</p><p>Includes caps &amp; case.</p></div>]]></Description>
    <Quantity>2</Quantity>
    <PrimaryCategory>
      <CategoryID>3323</CategoryID>
      <CategoryName>Camera Lenses</CategoryName>
    </PrimaryCategory>
    <ConditionID>3000</ConditionID>
    <ConditionDescription>Used, light wear.</ConditionDescription>
    <ListingType>FixedPriceItem</ListingType>
    <ListingDuration>GTC</ListingDuration>
    <Country>US</Country>
    <Location>Portland, OR</Location>
    <PostalCode>97201</PostalCode>
    <DispatchTimeMax>2</DispatchTimeMax>
    <PictureDetails>
      <PictureURL>https://i.ebayimg.com/images/g/abc/s-l1600.jpg</PictureURL>
      <PictureURL>https://i.ebayimg.com/images/g/def/s-l1600.jpg</PictureURL>
    </PictureDetails>
    <ItemSpecifics>
      <NameValueList><Name>Brand</Name><Value>Canon</Value></NameValueList>
      <NameValueList><Name>Focal Length</Name><Value>50mm</Value><Value>50 mm</Value></NameValueList>
    </ItemSpecifics>
    <SellingStatus>
      <CurrentPrice currencyID="USD">249.99</CurrentPrice>
      <QuantitySold>1</QuantitySold>
      <ListingStatus>Active</ListingStatus>
    </SellingStatus>
    <ShippingDetails>
      <ShippingType>Flat</ShippingType>
      <ShippingServiceOptions>
        <ShippingServicePriority>1</ShippingServicePriority>
        <ShippingService>USPSPriority</ShippingService>
        <ShippingServiceCost currencyID="USD">12.50</ShippingServiceCost>
      </ShippingServiceOptions>
    </ShippingDetails>
    <ReturnPolicy>
      <ReturnsAcceptedOption>ReturnsAccepted</ReturnsAcceptedOption>
      <ReturnsWithinOption>Days_30</ReturnsWithinOption>
      <ShippingCostPaidByOption>Buyer</ShippingCostPaidByOption>
    </ReturnPolicy>
  </Item>
</GetItemResponse>`;

const parsed = parseXml(getItemResponse);
const item = (parsed.GetItemResponse as Record<string, unknown>).Item as Record<string, unknown>;
const normalized = normalizeItem("110556677889", item);

assert.equal(normalized.title, "Vintage Camera Lens 50mm f/1.4");
assert.equal(normalized.sku, "CAM-50-001");
assert.equal(normalized.price, 249.99);
assert.equal(normalized.currency, "USD");
assert.equal(normalized.quantity, 2);
assert.equal(normalized.quantity_sold, 1);
assert.equal(normalized.category_id, "3323");
assert.equal(normalized.pictures.length, 2);
assert.equal(normalized.item_specifics.length, 2);
assert.deepEqual(normalized.item_specifics[1]?.values, ["50mm", "50 mm"]);
assert.match(normalized.description, /Sharp lens/);
assert.ok(textOf((normalized.shipping as Record<string, unknown>).ShippingType) === "Flat");

const listing: ListingRow = {
  id: "acc_test::110556677889",
  account_id: "acc_test",
  ebay_item_id: normalized.ebay_item_id,
  sku: normalized.sku,
  title: normalized.title,
  subtitle: normalized.subtitle,
  description: normalized.description,
  price: normalized.price,
  currency: normalized.currency,
  quantity: normalized.quantity,
  quantity_sold: normalized.quantity_sold,
  category_id: normalized.category_id,
  category_name: normalized.category_name,
  condition_id: normalized.condition_id,
  condition_description: normalized.condition_description,
  listing_type: normalized.listing_type,
  listing_duration: normalized.listing_duration,
  country: normalized.country,
  postal_code: normalized.postal_code,
  location: normalized.location,
  dispatch_time_max: normalized.dispatch_time_max,
  item_specifics_json: JSON.stringify(normalized.item_specifics),
  pictures_json: JSON.stringify(normalized.pictures),
  shipping_json: JSON.stringify(normalized.shipping),
  return_policy_json: JSON.stringify(normalized.return_policy),
  raw_item_json: null,
  raw_xml: null,
  status: "active",
  source_transfer_id: null,
  last_synced_at: null,
  created_at: Date.now(),
  updated_at: Date.now(),
};

// 1. Copy with source shipping details (no business policies).
const direct = buildFixedPriceXml({
  root: "VerifyAddFixedPriceItemRequest",
  listing,
  pictures: normalized.pictures,
  overrides: { price: 199.5, quantity: 3, title: "Vintage Lens - Excellent" },
  businessPolicies: false,
  policyIds: {},
  targetMarketplaceId: "EBAY_US",
});

assert.equal(direct.warnings.length, 0, `unexpected warnings: ${direct.warnings.join(" | ")}`);
assert.match(direct.xml, /<VerifyAddFixedPriceItemRequest/);
assert.match(direct.xml, /<Title>Vintage Lens - Excellent<\/Title>/);
assert.match(direct.xml, /<StartPrice currencyID="USD">199.50<\/StartPrice>/);
assert.match(direct.xml, /<Quantity>3<\/Quantity>/);
assert.match(direct.xml, /<ShippingDetails>/);
assert.match(direct.xml, /<ReturnPolicy>/);
assert.match(direct.xml, /<PictureURL>https:\/\/i\.ebayimg\.com/);

const parsedRequest = parseXml(direct.xml);
assert.ok(parsedRequest.VerifyAddFixedPriceItemRequest, "request XML must parse");

// 2. Business-policy path replaces shipping details with SellerProfiles.
const policies = buildFixedPriceXml({
  root: "AddFixedPriceItemRequest",
  listing,
  pictures: normalized.pictures,
  overrides: {},
  businessPolicies: true,
  policyIds: { fulfillment: "F1", payment: "P1", return: "R1" },
  targetMarketplaceId: "EBAY_GB",
});
assert.match(policies.xml, /<SellerProfiles>/);
assert.match(policies.xml, /<ShippingProfileID>F1<\/ShippingProfileID>/);
assert.doesNotMatch(policies.xml, /<ShippingDetails>/);
assert.ok(policies.warnings.some((warning) => warning.includes("currency")));

// 3. Business policies without ids must warn loudly.
const incomplete = buildFixedPriceXml({
  root: "AddFixedPriceItemRequest",
  listing,
  pictures: normalized.pictures,
  overrides: {},
  businessPolicies: true,
  policyIds: { fulfillment: "F1" },
  targetMarketplaceId: "EBAY_US",
});
assert.ok(incomplete.warnings.some((warning) => warning.includes("incomplete")));

// 4. Revise sends an ItemID, keeps the original currency and never changes ListingType.
const revise = buildFixedPriceXml({
  root: "ReviseFixedPriceItemRequest",
  listing,
  pictures: normalized.pictures,
  overrides: { price: 179.99, title: "Vintage Lens - Revised" },
  businessPolicies: false,
  policyIds: {},
  targetMarketplaceId: "EBAY_US",
  itemId: "110556677889",
});
assert.match(revise.xml, /<ReviseFixedPriceItemRequest/);
assert.match(revise.xml, /<ItemID>110556677889<\/ItemID>/);
assert.doesNotMatch(revise.xml, /<ListingType>/);
assert.match(revise.xml, /<StartPrice currencyID="USD">179.99<\/StartPrice>/);
assert.ok(parseXml(revise.xml).ReviseFixedPriceItemRequest, "revise XML must parse");

// 5. GetMyeBaySelling pagination lives under ActiveList.PaginationResult. Getting
// this wrong silently limited every sync to the first page (100 items).
const activeResponse = `<?xml version="1.0" encoding="utf-8"?>
<GetMyeBaySellingResponse xmlns="urn:ebay:apis:eBLBaseComponents">
  <Ack>Success</Ack>
  <ActiveList>
    <PaginationResult>
      <TotalNumberOfEntries>345</TotalNumberOfEntries>
      <TotalNumberOfPages>23</TotalNumberOfPages>
    </PaginationResult>
  </ActiveList>
</GetMyeBaySellingResponse>`;
const activeList = (
  parseXml(activeResponse).GetMyeBaySellingResponse as Record<string, unknown>
).ActiveList as Record<string, unknown>;
const paging = parseActiveListPagination(activeList);
assert.equal(paging.totalPages, 23);
assert.equal(paging.totalEntries, 345);
assert.deepEqual(
  parseActiveListPagination({ Pagination: { TotalPages: "7" } }),
  { totalPages: 7, totalEntries: 0 },
  "the older Pagination shape still needs to work",
);

console.log("selftest: all assertions passed");
console.log(`  parsed title       ${normalized.title}`);
console.log(`  pricing            ${normalized.currency} ${normalized.price}`);
console.log(`  specifics          ${normalized.item_specifics.length}`);
console.log(`  active pages       ${paging.totalPages} pages / ${paging.totalEntries} items`);
console.log(`  request bytes      ${direct.xml.length}`);
