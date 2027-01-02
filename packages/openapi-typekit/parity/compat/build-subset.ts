import { readFile, writeFile } from "node:fs/promises";
import { ensureDocuments } from "./download.ts";
import { MANIFEST_FILE, parseManifest } from "./manifest.ts";
import { DOCUMENTS_DIRECTORY, DOWNLOAD_CONCURRENCY } from "./paths.ts";
import { prepareDocuments } from "./prepare.ts";
import { readDocument } from "./read-document.ts";
import { chooseSubset, documentFeatures, formatSubset, SUBSET_FILE, type SubsetCandidate } from "./subset.ts";
import { costOf, parseWeights, WEIGHTS_FILE } from "./weights.ts";

/*
 * Chooses the pull-request subset again, from the manifest's runnable documents and the weights: about 200
 * documents, the curated and largest first, then the most varied, costing together at most a share of the whole
 * default run, so the pull-request workflow stays within about 10 minutes.
 *
 *   npm run compat:subset
 */

const DOCUMENTS = 200;
const LARGEST = 40;
/**
 * The subset's cost as a share of every document's: the whole default run takes about 11 minutes on a GitHub runner at
 * 4 jobs, and the subset's runs get about 5 of the pull-request workflow's 10.
 */
const BUDGET_SHARE = 0.45;

async function main(): Promise<void> {
  const manifest = parseManifest(await readFile(MANIFEST_FILE, "utf8"));
  const cost = costOf(parseWeights(await readFile(WEIGHTS_FILE, "utf8")), manifest.documents);
  const { runnable } = await prepareDocuments(
    await ensureDocuments(manifest.documents, DOCUMENTS_DIRECTORY, {
      concurrency: DOWNLOAD_CONCURRENCY,
      download: true,
    }),
  );
  const byId = new Map(manifest.documents.map((document) => [document.id, document]));
  const candidates: SubsetCandidate[] = [];
  for (const { id, file } of runnable) {
    const document = byId.get(id);
    if (document === undefined) continue;
    candidates.push({
      id,
      size: document.size,
      curated: document.source === "curated",
      features: documentFeatures(await readDocument(file)),
      cost: cost(id),
    });
  }
  const total = candidates.reduce((sum, candidate) => sum + candidate.cost, 0);
  const documents = chooseSubset(candidates, { documents: DOCUMENTS, largest: LARGEST, budget: total * BUDGET_SHARE });
  await writeFile(SUBSET_FILE, await formatSubset({ chosen: new Date().toISOString().slice(0, 10), documents }));
  const spent = documents.reduce((sum, id) => sum + cost(id), 0);
  console.log(
    `Wrote ${SUBSET_FILE}: ${String(documents.length)} documents, ${((spent / total) * 100).toFixed(0)}% of the default run's cost.`,
  );
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
