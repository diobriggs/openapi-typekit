import { readFileSync } from "node:fs";
import path from "node:path";

/** The names a module exports, split by whether they exist at run time. */
export interface ExportedNames {
  readonly values: ReadonlySet<string>;
  readonly types: ReadonlySet<string>;
}

const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
const LINE_COMMENT = /^\s*\/\/.*$/gm;
const STAR_EXPORT = /^export\s+(type\s+)?\*\s+from\s+"([^"]+)"/gm;
const LIST_EXPORT = /^export\s+(type\s+)?\{([^}]*)\}/gm;
const DECLARED_EXPORT =
  /^export\s+(?:declare\s+)?(?:async\s+)?(function|const|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm;

/**
 * Reads the names a TypeScript module or declaration file exports from its text, following `export * from` and
 * `export type * from` into the files they name, so the export-sync tests never import another package's source.
 * The default export is left out: each package's tables say how it is replaced.
 */
export function exportedNames(file: string): ExportedNames {
  const values = new Set<string>();
  const types = new Set<string>();
  collect(file, false, values, types, new Set());
  return { values, types };
}

function collect(file: string, typeOnly: boolean, values: Set<string>, types: Set<string>, seen: Set<string>): void {
  if (seen.has(file)) return;
  seen.add(file);
  const text = readFileSync(file, "utf8").replace(BLOCK_COMMENT, "").replace(LINE_COMMENT, "");
  const add = (name: string, isType: boolean) => {
    if (name === "default") return;
    (isType || typeOnly ? types : values).add(name);
  };

  for (const [, type, specifier] of text.matchAll(STAR_EXPORT)) {
    if (specifier?.startsWith(".") === true) {
      collect(path.resolve(path.dirname(file), specifier), typeOnly || type !== undefined, values, types, seen);
    }
  }
  for (const [, type, list] of text.matchAll(LIST_EXPORT)) {
    for (const item of (list ?? "").split(",")) {
      const match = /^(type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(item.trim());
      if (match?.[2] !== undefined) add(match[3] ?? match[2], type !== undefined || match[1] !== undefined);
    }
  }
  for (const [, kind, name] of text.matchAll(DECLARED_EXPORT)) {
    if (name !== undefined) add(name, kind === "interface" || kind === "type");
  }
}
