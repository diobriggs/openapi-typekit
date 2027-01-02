import { describe, expect, test } from "vitest";
import { openApi3Documents } from "../../../parity/compat/apis-guru.ts";

function version(openapiVer: string, swaggerUrl: string) {
  return { openapiVer, swaggerUrl, swaggerYamlUrl: swaggerUrl.replace(".json", ".yaml") };
}

describe("openApi3Documents", () => {
  test("lists every OpenAPI 3.x version of every API, sorted by id, and leaves Swagger 2.0 out", () => {
    const list = {
      "zoom.us": {
        preferred: "2.0.0",
        versions: { "2.0.0": version("3.1.0", "https://api.apis.guru/v2/specs/zoom.us/2.0.0/openapi.json") },
      },
      "ably.net:control": {
        preferred: "1.0.14",
        versions: {
          "1.0.14": version("3.0.1", "https://api.apis.guru/v2/specs/ably.net/control/1.0.14/openapi.json"),
          "1.0.13": version("3.0.0", "https://api.apis.guru/v2/specs/ably.net/control/1.0.13/openapi.json"),
          "0.9": version("2.0", "https://api.apis.guru/v2/specs/ably.net/control/0.9/swagger.json"),
        },
      },
    };

    expect(openApi3Documents(list)).toEqual([
      {
        id: "ably.net:control/1.0.13",
        url: "https://api.apis.guru/v2/specs/ably.net/control/1.0.13/openapi.json",
      },
      {
        id: "ably.net:control/1.0.14",
        url: "https://api.apis.guru/v2/specs/ably.net/control/1.0.14/openapi.json",
      },
      { id: "zoom.us/2.0.0", url: "https://api.apis.guru/v2/specs/zoom.us/2.0.0/openapi.json" },
    ]);
  });

  test("percent-encodes URLs as the list writes them, with spaces", () => {
    const list = {
      "nasa.gov:asteroids neows": {
        versions: {
          "3.4.0": version("3.0.0", "https://api.apis.guru/v2/specs/nasa.gov/asteroids neows/3.4.0/openapi.json"),
        },
      },
    };

    expect(openApi3Documents(list)).toEqual([
      {
        id: "nasa.gov:asteroids neows/3.4.0",
        url: "https://api.apis.guru/v2/specs/nasa.gov/asteroids%20neows/3.4.0/openapi.json",
      },
    ]);
  });

  test.each([
    { name: "a list that isn't an object", list: [], message: "APIs.guru's list is not a JSON object." },
    { name: "an API without versions", list: { a: {} }, message: "APIs.guru's entry for a has no versions." },
    {
      name: "a version without a URL",
      list: { a: { versions: { "1": { openapiVer: "3.0.0" } } } },
      message: "APIs.guru's entry for a/1 has no openapiVer or swaggerUrl.",
    },
    {
      name: "a URL that isn't https",
      list: { a: { versions: { "1": version("3.0.0", "http://example.com/a.json") } } },
      message: "APIs.guru's URL for a/1 is not an https URL: http://example.com/a.json",
    },
  ])("stops on $name", ({ list, message }) => {
    expect(() => openApi3Documents(list)).toThrow(message);
  });
});
