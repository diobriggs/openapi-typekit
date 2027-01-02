/*
 * The order of the simple commands on a command line: which run after a given one, and how each reads in a message.
 */
import type { SimpleCommand } from "./shell-words.ts";

/**
 * The commands after the one at `index` that run when it succeeds. A command after `||` runs only when the one before
 * it failed, which the shell knows for that command until another one has run; every other operator runs what
 * follows.
 */
export function runAfterSuccess(commands: readonly SimpleCommand[], index: number): SimpleCommand[] {
  const after: SimpleCommand[] = [];
  let succeeded = true;
  for (const command of commands.slice(index + 1)) {
    if (succeeded && command.after === "||") continue;
    succeeded = false;
    after.push(command);
  }
  return after;
}

/** A command's words as written, with line continuations and runs of blanks read as one space, for a message. */
export function commandText(line: string, command: SimpleCommand): string {
  const first = command.words[0];
  const last = command.words.at(-1);
  if (first === undefined || last === undefined) return "";
  return line
    .slice(first.start, last.end)
    .replace(/\\\r?\n/g, " ")
    .replace(/\s+/g, " ");
}
