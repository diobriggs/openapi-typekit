/*
 * change-case 5's `pascalCase`, which openapi-typescript 7.13.0 uses to name root types. Words split at lowercase-to-
 * uppercase changes and at anything that is not a letter or digit; each word gets an uppercase first character, and
 * a later word starting with a digit gets an underscore first. Case changes use the default locale, as change-case's
 * do.
 */

const SPLIT_LOWER_UPPER = /([\p{Ll}\d])(\p{Lu})/gu;
const SPLIT_UPPER_UPPER = /(\p{Lu})([\p{Lu}][\p{Ll}])/gu;
const SEPARATORS = /[^\p{L}\d]+/giu;
const SPLIT_MARK = "$1\0$2";

function words(value: string): string[] {
  const marked = value
    .trim()
    .replace(SPLIT_LOWER_UPPER, SPLIT_MARK)
    .replace(SPLIT_UPPER_UPPER, SPLIT_MARK)
    .replace(SEPARATORS, "\0");
  let start = 0;
  let end = marked.length;
  while (marked.charAt(start) === "\0") start += 1;
  if (start === end) return [];
  while (marked.charAt(end - 1) === "\0") end -= 1;
  return marked.slice(start, end).split("\0");
}

export function pascalCase(value: string): string {
  return words(value)
    .map((word, index) => {
      const first = word.charAt(0);
      const initial = index > 0 && first >= "0" && first <= "9" ? `_${first}` : first.toLocaleUpperCase();
      return initial + word.slice(1).toLocaleLowerCase();
    })
    .join("");
}
