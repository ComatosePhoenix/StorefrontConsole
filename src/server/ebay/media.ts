import { ensureAccountToken } from "./oauth.ts";
import { mediaApiBase } from "./endpoints.ts";
import type { AccountRow } from "../model.ts";

/**
 * Uploads an image that lives on a public URL into the target account's eBay
 * Picture Services library and returns the resulting EPS URL.
 *
 * Returns null when re-hosting is not possible; callers should fall back to
 * reusing the source URL rather than failing the whole transfer.
 */
export async function createImageFromUrl(
  account: AccountRow,
  imageUrl: string,
): Promise<string | null> {
  const token = await ensureAccountToken(account);
  const endpoint = `${mediaApiBase(account.environment)}/image/create_image_from_url`;

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ imageUrl }),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.warn(
        `[media] createImageFromUrl failed (${res.status}): ${detail.slice(0, 300)}`,
      );
      return null;
    }

    const json = (await res.json()) as {
      imageUrl?: string;
      imageId?: string;
      imageURI?: string;
    };

    if (json.imageUrl) return json.imageUrl;
    if (json.imageURI) return json.imageURI;
    if (json.imageId) {
      return `https://i.ebayimg.com/images/g/${json.imageId}/s-l1600.jpg`;
    }
    return null;
  } catch (err) {
    console.warn(`[media] createImageFromUrl error: ${(err as Error).message}`);
    return null;
  }
}
