// Stands in for a generator writing a file: copies the file named by its first argument to the path in its second.
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const [from, to] = process.argv.slice(2);
if (from === undefined || to === undefined) {
  process.stderr.write("usage: copy-file <from> <to>\n");
  process.exitCode = 1;
} else {
  mkdirSync(path.dirname(to), { recursive: true });
  copyFileSync(from, to);
  process.stdout.write(`copied in ${String(Math.random())} s\n`);
}
