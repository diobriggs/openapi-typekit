import { writeFileSync } from "node:fs";

/*
 * Preloaded into a CLI run by the benchmark (`node --import`): when the process exits, it writes its peak memory, in
 * kibibytes as `process.resourceUsage().maxRSS` reports it, to the file TYPEKIT_BENCH_MEMORY_FILE names.
 */
const file = process.env.TYPEKIT_BENCH_MEMORY_FILE;
if (file) {
  process.on("exit", () => {
    writeFileSync(file, String(process.resourceUsage().maxRSS));
  });
}
