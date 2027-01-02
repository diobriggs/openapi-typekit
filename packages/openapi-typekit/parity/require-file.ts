import { access } from "node:fs/promises";

/** A missing file the harness needs, reported as a message without a stack trace. */
export class MissingFileError extends Error {
  override readonly name = "MissingFileError";
}

/** Throws a `MissingFileError` with `message` when `file` doesn't exist. */
export async function requireFile(file: string, message: string): Promise<void> {
  try {
    await access(file);
  } catch {
    throw new MissingFileError(message);
  }
}
