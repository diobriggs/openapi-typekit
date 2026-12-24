// Stands in for a generator: prints the file named by its first argument.
import { readFileSync } from "node:fs";

const [file] = process.argv.slice(2);
if (file === undefined) {
  process.stderr.write("missing input\n");
  process.exitCode = 1;
} else {
  process.stdout.write(readFileSync(file));
}
