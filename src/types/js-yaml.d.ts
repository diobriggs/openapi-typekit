// js-yaml exports its built-in tag types as `types` (see js-yaml's README, "Supported YAML types"), but
// @types/js-yaml 4.0.9 doesn't declare them.
import type { Type } from "js-yaml";

declare module "js-yaml" {
  export const types: Readonly<
    Record<
      | "binary"
      | "bool"
      | "float"
      | "int"
      | "map"
      | "merge"
      | "null"
      | "omap"
      | "pairs"
      | "seq"
      | "set"
      | "str"
      | "timestamp",
      Type
    >
  >;
}
