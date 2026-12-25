# Switching from openapi-fetch

openapi-typekit-fetch is a TypeScript port of openapi-fetch 0.17.0 and openapi-typescript-helpers 0.1.0. Requests and responses behave the same, and tests compare the two on the same inputs. Where the API differs, it is cleaner or more correct; each difference is listed here with the change to make.

## Imports

| openapi-fetch                | openapi-typekit-fetch           |
| ---------------------------- | ------------------------------- |
| `openapi-typescript-helpers` | `openapi-typekit-fetch/helpers` |

## Helper types

- **Removed: `GetValueWithDefault`, `FindRequiredKeys` and `HasRequiredKeys`.** They were deprecated in openapi-typescript-helpers. Use `FilterKeys` for the first and `RequiredKeysOf` for the other two.
- **Removed: `OperationObject` and `PathItemObject`.** openapi-typescript-helpers marked them as internal ("DO NOT USE"), and nothing used them.
- **`RequiredKeysOf` gives only the required keys.** For an object with required and optional keys, openapi-typescript-helpers also gave `undefined` (`RequiredKeysOf<{ a: string; b?: number }>` was `"a" | undefined`); now it is `"a"`. An object with no required keys still gives `never`.
- **`JSONLike`, `SuccessResponseJSON` and `ErrorResponseJSON` include `+json` media types**, such as `application/problem+json` and `application/vnd.api+json`, as `JSONLike`'s documentation always said. Before, they matched only media types ending in `/json`.
- **`$Read` and `$Write` are interfaces.** They have the same shape, so generated types that use their own `$Read` and `$Write` markers still match.
