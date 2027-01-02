import type { ListedDocument } from "./apis-guru.ts";

/*
 * Large and notable documents from their own repositories, next to APIs.guru's directory: the API descriptions people
 * generate types from most, and the OpenAPI Initiative's example documents, 3.2 included. Each is downloaded from its
 * repository at a fixed commit, so the URL never serves other bytes, and the manifest pins its SHA-256 as for the rest.
 * Every license here (noted by each source) allows downloading the documents; none is committed.
 */

interface CuratedSource {
  /** `owner/name` on GitHub. */
  readonly repository: string;
  /** The full commit the documents are read at. */
  readonly commit: string;
  readonly paths: readonly string[];
}

export const CURATED_SOURCES: readonly CuratedSource[] = [
  {
    // License: MIT.
    repository: "github/rest-api-description",
    commit: "f6e4f83cce295bae027f1e53bb6d36c97c945f5e",
    // The OpenAPI 3.0 description and the 3.1 one.
    paths: ["descriptions/api.github.com/api.github.com.json", "descriptions-next/api.github.com/api.github.com.json"],
  },
  {
    // License: MIT.
    repository: "stripe/openapi",
    commit: "659d57df0bc18a5d473acdb5b2c42c667ba2485e",
    paths: ["openapi/spec3.json"],
  },
  {
    // License: MIT.
    repository: "openai/openai-openapi",
    commit: "8485dc76e807cb2a35b6aa1dee6843ae8f73286e",
    paths: ["openapi.yaml"],
  },
  {
    // License: BSD-3-Clause.
    repository: "cloudflare/api-schemas",
    commit: "490dda2e068126589d065c5746aaf0315f97ff10",
    paths: ["openapi.json"],
  },
  {
    // License: MIT.
    repository: "twilio/twilio-oai",
    commit: "a3e114330c3a24cf88118553ce9d4c69b7c0b67c",
    // Its two largest descriptions.
    paths: ["spec/json/twilio_api_v2010.json", "spec/json/twilio_conversations_v1.json"],
  },
  {
    // License: Apache-2.0.
    repository: "kubernetes/kubernetes",
    commit: "3d1b70f3f7e760cedf88d855849d48dfcde72bcf",
    // The two largest API groups: the core group and apps.
    paths: ["api/openapi-spec/v3/api__v1_openapi.json", "api/openapi-spec/v3/apis__apps__v1_openapi.json"],
  },
  {
    // License: CC-BY-4.0.
    repository: "OAI/learn.openapis.org",
    commit: "db6964c42589673f58dafabce1e2ff8c1cbccf6e",
    paths: [
      "examples/v3.0/api-with-examples.yaml",
      "examples/v3.0/callback-example.yaml",
      "examples/v3.0/link-example.yaml",
      "examples/v3.0/petstore.yaml",
      "examples/v3.0/petstore-expanded.yaml",
      "examples/v3.0/uspto.yaml",
      "examples/v3.1/non-oauth-scopes.yaml",
      "examples/v3.1/tictactoe.yaml",
      "examples/v3.1/webhook-example.yaml",
      "examples/v3.2/3.2-query-example.yaml",
      "examples/v3.2/3.2-tags-example.yaml",
    ],
  },
];

/** Every curated document, named `owner/name/path` and downloaded from GitHub's raw file host at its commit. */
export function curatedDocuments(sources: readonly CuratedSource[] = CURATED_SOURCES): ListedDocument[] {
  return sources.flatMap(({ repository, commit, paths }) =>
    paths.map((file) => ({
      id: `${repository}/${file}`,
      url: `https://raw.githubusercontent.com/${repository}/${commit}/${file}`,
    })),
  );
}
