import { lstat, open, readFile, realpath, stat, type FileHandle } from "node:fs/promises";
import path from "node:path";

/** Where a command's output file would be written: inside the project, outside it, or through a link. */
export type OutputPlace =
  { readonly kind: "inside"; readonly target: string } | { readonly kind: "outside" } | { readonly kind: "link" };

/** A file system error, by its code (`EISDIR`, `EACCES`) and the file it names, when it names one. */
export interface FileProblem {
  readonly code: string;
  readonly file: string | undefined;
}

/** A system error's code: `E` and capitals. Node's own `ERR_…` codes mark mistakes in the calling code instead. */
const SYSTEM_ERROR_CODE = /^E[A-Z]+$/;

/**
 * Where the output file `output` (relative to `root`, or absolute) would be written. It is inside the project when
 * its path is, and the real folder it lands in once links are followed is too. An output that is itself a link is
 * told apart, since a write follows a link wherever it points.
 */
export async function outputPlace(root: string, output: string): Promise<OutputPlace> {
  const target = path.resolve(root, output);
  if (!isInside(root, target)) return { kind: "outside" };
  if (await isSymbolicLink(target)) return { kind: "link" };
  const inside = isInside(await realpath(root), await nearestRealFolder(path.dirname(target)));
  return inside ? { kind: "inside", target } : { kind: "outside" };
}

/** The problem a file system call reported, or undefined for any other error, which is a bug to let through. */
export function fileProblem(error: unknown): FileProblem | undefined {
  if (!(error instanceof Error) || !("code" in error) || typeof error.code !== "string") return undefined;
  if (!SYSTEM_ERROR_CODE.test(error.code)) return undefined;
  return { code: error.code, file: "path" in error && typeof error.path === "string" ? error.path : undefined };
}

/** Whether an error says a file, or a folder on its path, doesn't exist. */
function isMissing(error: unknown): boolean {
  const code = fileProblem(error)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/** A file's text, and whether its bytes are UTF-8. */
export interface FileText {
  readonly text: string;
  readonly utf8: boolean;
}

/** Decoders that keep a byte order mark in the text, for the rewrites to keep; the strict one refuses other bytes. */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const LENIENT_UTF8 = new TextDecoder("utf-8", { ignoreBOM: true });

/**
 * The file's text, and whether its bytes are UTF-8. Bytes that aren't are replaced in the text, so it can still be
 * searched, but writing it back would change more than a rewrite did.
 */
export async function readText(file: string): Promise<FileText> {
  return decode(await readFile(file));
}

function decode(bytes: Uint8Array): FileText {
  try {
    return { text: STRICT_UTF8.decode(bytes), utf8: true };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return { text: LENIENT_UTF8.decode(bytes), utf8: false };
  }
}

/** The largest file the search for mentions reads; anything bigger is data or a bundle, not a file people edit. */
const SEARCH_LIMIT_BYTES = 1024 * 1024;
/** How much of a file is looked at for a NUL byte, which marks it as binary, as git decides. */
const BINARY_CHECK_BYTES = 8 * 1024;

/**
 * The text of a file the search for mentions reads, or undefined for one it skips: larger than 1 MB, or binary (a NUL
 * byte in its first 8 KB). A binary file is told apart from its first bytes alone, so an image is never read whole.
 */
export async function readSearchable(file: string): Promise<FileText | undefined> {
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    if (size > SEARCH_LIMIT_BYTES) return undefined;
    const head = await readRange(handle, 0, Math.min(size, BINARY_CHECK_BYTES));
    if (head.includes(0)) return undefined;
    const bytes = size <= head.length ? head : Buffer.concat([head, await readRange(handle, head.length, size)]);
    return decode(bytes);
  } finally {
    await handle.close();
  }
}

/** The bytes of a file from `start` up to `end`, or fewer when the file is shorter by now. */
async function readRange(handle: FileHandle, start: number, end: number): Promise<Buffer> {
  const buffer = Buffer.alloc(end - start);
  let filled = 0;
  while (filled < buffer.length) {
    const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, start + filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return buffer.subarray(0, filled);
}

/** The file's text, or undefined when it doesn't exist. */
export async function readIfPresent(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

/** Whether `file` is a file; false when it doesn't exist. */
export async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

/**
 * Whether nothing is at `file`. A path the tool can't look at isn't taken as absent, so writing to it reports its own
 * problem.
 */
export async function isAbsent(file: string): Promise<boolean> {
  try {
    await lstat(file);
    return false;
  } catch (error) {
    if (fileProblem(error) === undefined) throw error;
    return isMissing(error);
  }
}

/** Whether `file` is a folder; false when it doesn't exist. */
export async function isDirectory(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isDirectory();
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

/** A path relative to the project root, with `/` separators, as the report names files. */
export function relativePath(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join("/");
}

function isInside(folder: string, target: string): boolean {
  const relative = path.relative(folder, target);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** The real path of `folder`, or of its nearest parent that exists, so an output in a folder not made yet is placed. */
async function nearestRealFolder(folder: string): Promise<string> {
  try {
    return await realpath(folder);
  } catch (error) {
    const parent = path.dirname(folder);
    if (!isMissing(error) || parent === folder) throw error;
    return nearestRealFolder(parent);
  }
}

async function isSymbolicLink(file: string): Promise<boolean> {
  try {
    return (await lstat(file)).isSymbolicLink();
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}
