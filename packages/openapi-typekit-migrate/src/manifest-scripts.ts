import { generatorRun, rewriteCommandLine, type CommandLineResult } from "./commands.ts";
import { attachedOutputFlag } from "./generator-args.ts";
import { valueAt, type JsonMember, type JsonString } from "./json-edit.ts";
import { report, touchesDuplicate, type ManifestRewrite } from "./manifest-rewrite.ts";
import { listOf, mentions } from "./mentions.ts";
import type { ScriptRerun } from "./model.ts";
import { lineAt } from "./text-edits.ts";

/** A script and what rewriting its command gives. */
interface ScriptRewrite {
  readonly member: JsonMember;
  readonly command: JsonString;
  readonly result: CommandLineResult;
}

/** Rewrites the commands in each script where they are written, and lists the generator calls the tool can run. */
export function rewriteScripts(rewrite: ManifestRewrite): void {
  const scripts = valueAt(rewrite.root, ["scripts"]);
  if (scripts?.kind !== "object") return;
  const rewritten = scripts.members.flatMap((member) =>
    member.value.kind === "string"
      ? [{ member, command: member.value, result: rewriteCommandLine(member.value.value, rewrite.migrating) }]
      : [],
  );
  const changed = rewritten.filter(({ result }) => result.changed).map(({ member }) => member.key.value);
  if (touchesDuplicate(rewrite, ["scripts"], changed)) return;
  for (const script of rewritten) recordScript(rewrite, script);
}

function recordScript(rewrite: ManifestRewrite, { member, command, result }: ScriptRewrite): void {
  const { workspace, migrating } = rewrite;
  const script = `${JSON.stringify(member.key.value)} script`;
  for (const call of result.generatorCalls) {
    const attached = attachedOutputFlag(call.args);
    if (attached !== undefined) {
      report(
        rewrite,
        member,
        `The ${script} names its output as ${attached}, which openapi-typekit refuses. Change it to -o ${attached.slice(2)}, then regenerate the types from the script yourself.`,
      );
      continue;
    }
    if (call.afterFolderChange) {
      report(
        rewrite,
        member,
        `Regenerate the types from the ${script} yourself, because a cd or pushd before the generator changes the folder it runs in.`,
      );
      continue;
    }
    const source = { file: workspace.manifestPath, line: lineAt(rewrite.lines, member.start) };
    const rerun: ScriptRerun = { kind: "script", name: member.key.value };
    rewrite.generatorRuns.push(generatorRun(call, workspace.dir, source, call.followedBy, rerun));
  }
  if (!result.readable) {
    const names = [...new Set(mentions(command.value, migrating).map((mention) => mention.name))];
    const then = result.manualGeneratorCalls > 0 ? ", then regenerate the types it writes" : "";
    report(
      rewrite,
      member,
      `The ${script} names ${listOf(names)} in a way the tool can't rewrite. Change it by hand${then}.`,
    );
  } else if (result.manualGeneratorCalls > 0) {
    report(
      rewrite,
      member,
      `Regenerate the types from the ${script} yourself, because the tool can't run the generator the way the script calls it.`,
    );
  }
  if (result.changed) {
    // The edits are ranges of the script's text, which the changes put onto its source, escapes and all.
    rewrite.changes.strings.set(command, result.edits);
    rewrite.reasons.push(`Rewrote the ${script} for the openapi-typekit packages.`);
  }
}
