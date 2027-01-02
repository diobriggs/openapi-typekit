import path from "node:path";
import type { TextRange } from "./text-edits.ts";

/** The language a block of code is parsed as, which decides the parser's plugins. */
export type ScriptLang = "ts" | "tsx" | "js" | "jsx";

/** A file's code, or one block of a component's code, as a range of the file's text. */
export interface ScriptBlock {
  readonly start: number;
  readonly end: number;
  readonly lang: ScriptLang;
  /** Whether the code may `return` at the top level, as Astro frontmatter does to end a page early. */
  readonly topLevelReturn: boolean;
}

const LANG_BY_EXTENSION: ReadonlyMap<string, ScriptLang> = new Map([
  [".ts", "ts"],
  [".mts", "ts"],
  [".cts", "ts"],
  [".tsx", "tsx"],
  [".js", "js"],
  [".mjs", "js"],
  [".cjs", "js"],
  [".jsx", "jsx"],
]);

/** The `lang` values Vue and Svelte accept for code the parser reads; `typescript` is svelte-preprocess's spelling. */
const LANG_BY_ATTRIBUTE: ReadonlyMap<string, ScriptLang> = new Map([
  ["ts", "ts"],
  ["typescript", "ts"],
  ["tsx", "tsx"],
  ["js", "js"],
  ["javascript", "js"],
  ["jsx", "jsx"],
]);

/** A `type` that still holds code; any other (`application/ld+json`, `text/template`) holds data. */
const CODE_TYPE = /^(?:module|(?:text|application)\/(?:java|ecma|type)script)$/i;

/**
 * An HTML comment, whose tags are text, or a `<script>` start tag with its attributes. A quoted attribute value may
 * hold `>`, as Vue's `generic="T extends Record<string, unknown>"` does. Each search copies it, so no search shares
 * its position.
 */
const TAG = /<!--[\s\S]*?(?:-->|$)|<script((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*>/gi;
/** One attribute of a start tag: its name, then a double-quoted, single-quoted or bare value, or none. */
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
/** The fence that opens an Astro component's frontmatter, which has to come first in the file. */
const FRONTMATTER_OPEN = /^\s*---[^\S\r\n]*\r?\n/;

/** The components whose code sits in blocks of the file. */
const COMPONENT_EXTENSIONS: ReadonlySet<string> = new Set([".vue", ".svelte", ".astro"]);

/** Whether a file can hold code the parser reads: a script, or a component with script blocks. */
export function isSourceFile(file: string): boolean {
  const extension = path.posix.extname(file).toLowerCase();
  return LANG_BY_EXTENSION.has(extension) || COMPONENT_EXTENSIONS.has(extension);
}

/**
 * Where a file's code is. A `.vue` or `.svelte` component has it in `<script>` blocks, each in the language its `lang`
 * attribute names (JavaScript without one); a block in another language, or whose `type` says it holds data, is
 * left out. An `.astro` component has it in its `---` frontmatter and in the `<script>` tags without attributes, which
 * Astro bundles as TypeScript (a tag with attributes is left to the browser as it is). Any other file is one block of
 * the language its extension names, or none when the extension names no language the parser reads.
 */
export function scriptBlocks(file: string, text: string): readonly ScriptBlock[] {
  const extension = path.posix.extname(file).toLowerCase();
  switch (extension) {
    case ".vue":
    case ".svelte":
      return scriptElements(text, 0, componentLang);
    case ".astro":
      return astroBlocks(text);
    default: {
      const lang = LANG_BY_EXTENSION.get(extension);
      return lang === undefined ? [] : [{ start: 0, end: text.length, lang, topLevelReturn: false }];
    }
  }
}

/**
 * The HTML comments in a component's markup, outside its script blocks (`blocks`), which are prose like the comments
 * in its code; none in a file that isn't a component.
 */
export function markupComments(file: string, text: string, blocks: readonly ScriptBlock[]): TextRange[] {
  if (!COMPONENT_EXTENSIONS.has(path.posix.extname(file).toLowerCase())) return [];
  return [...text.matchAll(/<!--[\s\S]*?(?:-->|$)/g)].flatMap(({ index, 0: comment }) => {
    const range = { start: index, end: index + comment.length };
    return blocks.some((block) => block.start < range.end && range.start < block.end) ? [] : [range];
  });
}

function componentLang(attributes: ReadonlyMap<string, string>): ScriptLang | undefined {
  const type = attributes.get("type");
  if (type !== undefined && !CODE_TYPE.test(type)) return undefined;
  const lang = attributes.get("lang");
  if (lang !== undefined) return LANG_BY_ATTRIBUTE.get(lang.toLowerCase());
  return type !== undefined && /typescript$/i.test(type) ? "ts" : "js";
}

function astroBlocks(text: string): ScriptBlock[] {
  const blocks: ScriptBlock[] = [];
  let template = 0;
  const open = FRONTMATTER_OPEN.exec(text);
  if (open !== null) {
    const close = /^---[^\S\r\n]*\r?$/gm;
    close.lastIndex = open[0].length;
    const fence = close.exec(text);
    if (fence !== null) {
      // Frontmatter may end the page early with `return Astro.redirect(…)`.
      blocks.push({ start: open[0].length, end: fence.index, lang: "ts", topLevelReturn: true });
      template = close.lastIndex;
    }
  }
  blocks.push(...scriptElements(text, template, (attributes) => (attributes.size === 0 ? "ts" : undefined)));
  return blocks;
}

/**
 * The contents of the `<script>` elements from `from` on, each in the language `langOf` gives for its attributes, or
 * left out when it gives none. As in HTML, a script's contents end at the first `</script>`, and tags inside comments
 * don't count.
 */
function scriptElements(
  text: string,
  from: number,
  langOf: (attributes: ReadonlyMap<string, string>) => ScriptLang | undefined,
): ScriptBlock[] {
  const blocks: ScriptBlock[] = [];
  const tag = new RegExp(TAG);
  tag.lastIndex = from;
  for (let match = tag.exec(text); match !== null; match = tag.exec(text)) {
    const attributes = match[1];
    if (attributes === undefined) continue;
    const close = /<\/script\s*>/gi;
    close.lastIndex = tag.lastIndex;
    const end = close.exec(text);
    if (end === null) break;
    const lang = langOf(attributesOf(attributes));
    if (lang !== undefined) blocks.push({ start: tag.lastIndex, end: end.index, lang, topLevelReturn: false });
    tag.lastIndex = close.lastIndex;
  }
  return blocks;
}

/** A start tag's attributes by lowercase name; an attribute without a value has an empty one. */
function attributesOf(source: string): ReadonlyMap<string, string> {
  const attributes = new Map<string, string>();
  for (const [, name = "", double, single, bare] of source.matchAll(ATTRIBUTE)) {
    attributes.set(name.toLowerCase(), double ?? single ?? bare ?? "");
  }
  return attributes;
}
