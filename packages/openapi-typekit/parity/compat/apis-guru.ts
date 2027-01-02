import { compareIds } from "./ids.ts";
import { isRecord } from "./json.ts";

/*
 * APIs.guru's directory of public API documents (https://apis.guru), whose list names every version of every API it
 * holds, with the OpenAPI version and a download URL for each.
 */

export const APIS_GURU_LIST_URL = "https://api.apis.guru/v2/list.json";

/** A document the list names. */
export interface ListedDocument {
  /** `<api>/<version>`, as APIs.guru's own links name it, such as `ably.net:control/1.0.14`. */
  readonly id: string;
  /** The JSON document's download URL, normalized, so characters such as spaces are percent-encoded. */
  readonly url: string;
}

/**
 * The OpenAPI 3.x documents in APIs.guru's list, every version of every API, sorted by id. Swagger 2.0 documents are
 * left out, since neither generator reads them. The list comes from the network, so its shape is checked and anything
 * unexpected stops with an error rather than being skipped.
 */
export function openApi3Documents(list: unknown): ListedDocument[] {
  if (!isRecord(list)) throw new Error("APIs.guru's list is not a JSON object.");
  const documents: ListedDocument[] = [];
  for (const [api, entry] of Object.entries(list)) {
    if (!isRecord(entry) || !isRecord(entry.versions)) throw new Error(`APIs.guru's entry for ${api} has no versions.`);
    for (const [version, details] of Object.entries(entry.versions)) {
      const id = `${api}/${version}`;
      if (!isRecord(details) || typeof details.openapiVer !== "string" || typeof details.swaggerUrl !== "string") {
        throw new Error(`APIs.guru's entry for ${id} has no openapiVer or swaggerUrl.`);
      }
      if (!details.openapiVer.startsWith("3.")) continue;
      documents.push({ id, url: httpsUrl(details.swaggerUrl, id) });
    }
  }
  return documents.sort((a, b) => compareIds(a.id, b.id));
}

function httpsUrl(value: string, id: string): string {
  const url = URL.parse(value);
  if (url?.protocol !== "https:") throw new Error(`APIs.guru's URL for ${id} is not an https URL: ${value}`);
  return url.href;
}
