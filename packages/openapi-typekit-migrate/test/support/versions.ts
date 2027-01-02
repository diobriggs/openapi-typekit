import { isTypekitName, type TypekitName } from "../../src/packages.ts";
import { VERSIONS } from "../../src/versions.generated.ts";

/** The major version of an openapi-typekit package, which the tool writes into commands (`openapi-typekit@2`). */
export function majorOf(name: TypekitName): string {
  return String(Number.parseInt(VERSIONS[name], 10));
}

/**
 * Expected files and reports write the openapi-typekit packages' versions as placeholders, so a release of one of them
 * changes no fixture. `{{<package>}}` stands for the package's version in `VERSIONS`, so `^{{openapi-typekit-fetch}}`
 * reads `^1.1.0`, and `{{<package> major}}` for its major version, so `openapi-typekit@{{openapi-typekit major}}`
 * reads `openapi-typekit@2`. Only openapi-typekit package names are read, so a Vue template's `{{ value }}` stays as it
 * is, and a name `VERSIONS` doesn't have fails the test.
 */
const PLACEHOLDER = /\{\{(openapi-typekit[\w-]*)( major)?\}\}/g;

/** The text with each version placeholder replaced by the version it stands for. */
export function withVersions(text: string): string {
  return text.replace(PLACEHOLDER, (placeholder, name: string, major: string | undefined) => {
    if (!isTypekitName(name)) throw new Error(`${placeholder} names no openapi-typekit package.`);
    return major === undefined ? VERSIONS[name] : majorOf(name);
  });
}
