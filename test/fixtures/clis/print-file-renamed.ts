// Stands in for a generator that differs: prints the file with "interface" replaced by "type".
import { readFileSync } from "node:fs";

const [file] = process.argv.slice(2);
if (file === undefined) {
  process.stderr.write("missing input\n");
  process.exitCode = 1;
} else {
  process.stdout.write(readFileSync(file, "utf8").replaceAll("interface", "type"));
}
