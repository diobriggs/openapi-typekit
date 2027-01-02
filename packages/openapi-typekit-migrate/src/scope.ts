import { listOf } from "./mentions.ts";
import type { Finding, ProjectScope, UpstreamName } from "./model.ts";
import { DOCS, FIRST_MIGRATED_GENERATOR, packageReplacing, UPSTREAM_NAMES } from "./packages.ts";
import {
  DEPENDENCY_SECTIONS,
  installedManifest,
  isRecord,
  owningWorkspace,
  type Project,
  type Workspace,
} from "./project.ts";
import { isBelow, minVersionOfRange } from "./semver.ts";

/** What the tool may change, workspace by workspace, and what it found or wants to say about that. */
export interface Scope {
  /** The upstream packages the tool moves in the workspace. */
  readonly migrating: (workspace: Workspace) => ReadonlySet<UpstreamName>;
  readonly findings: readonly Finding[];
  /** Project-wide sentences, printed once. */
  readonly notes: readonly string[];
}

/** Packages that wrap openapi-fetch's client block the packages built on it as well. */
const BUILT_ON_FETCH: readonly UpstreamName[] = ["openapi-fetch", "openapi-react-query", "openapi-typescript-helpers"];

const FLOORS = {
  fetchTypeScript: "5.2.0",
  queryTypeScript: "5.4.0",
  tanstackQuery: "5.80.0",
  fetchNotes: "0.17.0",
  queryNotes: "0.5.0",
} as const;

/** The Node versions openapi-typekit runs on, `^22.20.0 || >=24.8.0`, written once for the check and the message. */
const GENERATOR_NODE = { twentyTwo: "22.20.0", nextMajor: "23.0.0", twentyFour: "24.8.0" } as const;
const GENERATOR_NODE_RANGE = `^${GENERATOR_NODE.twentyTwo} || >=${GENERATOR_NODE.twentyFour}`;

/** Whether a Node version is outside what openapi-typekit runs on (`^22.20.0 || >=24.8.0`). */
function belowGeneratorFloor(version: string): boolean {
  const inTwentyTwo = !isBelow(version, GENERATOR_NODE.twentyTwo) && isBelow(version, GENERATOR_NODE.nextMajor);
  return !(inTwentyTwo || !isBelow(version, GENERATOR_NODE.twentyFour));
}

/**
 * The openapi-typescript version the workspace gets. With none installed and none in a lockfile it is the lowest
 * version the declared range allows, so `^6.7.0` counts as 6. A range that names no version (`latest`) gives
 * `undefined`.
 */
function generatorVersion(workspace: Workspace): string | undefined {
  const installed = workspace.installed["openapi-typescript"];
  if (installed !== undefined) return installed;
  for (const section of DEPENDENCY_SECTIONS) {
    const entries = workspace.manifest[section];
    const range = isRecord(entries) ? entries["openapi-typescript"] : undefined;
    if (typeof range === "string") return minVersionOfRange(range);
  }
  return undefined;
}

function dependencyNames(workspace: Workspace): string[] {
  const names = new Set<string>();
  for (const section of DEPENDENCY_SECTIONS) {
    const entries = workspace.manifest[section];
    if (isRecord(entries)) for (const name of Object.keys(entries)) names.add(name);
  }
  return [...names];
}

/** The packages the workspace installs that list one of its declared upstream packages as a peer dependency. */
function wrappers(project: Project, workspace: Workspace): Map<string, UpstreamName[]> {
  const found = new Map<string, UpstreamName[]>();
  for (const name of dependencyNames(workspace)) {
    // The upstream packages list each other as peers, and that is no wrapper.
    if (UPSTREAM_NAMES.some((upstream) => upstream === name)) continue;
    const peers = installedManifest(project, workspace, name)?.peerDependencies;
    if (!isRecord(peers)) continue;
    const named = [...workspace.declared].filter((upstream) => upstream in peers);
    if (named.length > 0) found.set(name, named);
  }
  return found;
}

/** Whether none of the workspace's dependencies is installed, so the peer check has nothing to read. */
function lacksInstalledPackages(project: Project, workspace: Workspace): boolean {
  return dependencyNames(workspace).every((name) => installedManifest(project, workspace, name) === undefined);
}

function versionRequirements(workspace: Workspace, migrating: ReadonlySet<UpstreamName>): string[] {
  const messages: string[] = [];
  const { typescript, "@tanstack/react-query": tanstack } = workspace.installed;
  const queryMigrates = migrating.has("openapi-react-query");
  if (queryMigrates && typescript !== undefined && isBelow(typescript, FLOORS.queryTypeScript)) {
    messages.push(
      `openapi-typekit-react-query needs TypeScript 5.4 or newer, and this workspace has TypeScript ${typescript}.`,
    );
  } else if (
    migrating.has("openapi-fetch") &&
    typescript !== undefined &&
    isBelow(typescript, FLOORS.fetchTypeScript)
  ) {
    messages.push(
      `openapi-typekit-fetch needs TypeScript 5.2 or newer, and this workspace has TypeScript ${typescript}.`,
    );
  }
  if (queryMigrates && tanstack !== undefined && isBelow(tanstack, FLOORS.tanstackQuery)) {
    messages.push(
      `openapi-typekit-react-query needs @tanstack/react-query 5.80.0 or newer, and this workspace has @tanstack/react-query ${tanstack}.`,
    );
  }
  return messages;
}

/** The Node versions a workspace's `engines.node` allows that openapi-typekit doesn't run on. */
function enginesRequirement(workspace: Workspace): string | undefined {
  const engines = workspace.manifest.engines;
  const range = isRecord(engines) ? engines.node : undefined;
  const lowest = typeof range === "string" ? minVersionOfRange(range) : undefined;
  if (lowest === undefined || !belowGeneratorFloor(lowest)) return undefined;
  return `openapi-typekit needs Node ${GENERATOR_NODE_RANGE}, and engines.node in this package.json allows Node ${lowest}.`;
}

function notesFor(migrations: ReadonlyMap<Workspace, ReadonlySet<UpstreamName>>): string[] {
  const notes: string[] = [];
  const movers = (name: UpstreamName): Workspace[] =>
    [...migrations].filter(([, names]) => names.has(name)).map(([workspace]) => workspace);
  const fetchers = movers("openapi-fetch");
  const queriers = movers("openapi-react-query");
  const older = (workspaces: Workspace[], name: UpstreamName, floor: string): boolean =>
    workspaces.some((workspace) => isBelow(workspace.installed[name], floor));
  if (older(fetchers, "openapi-fetch", FLOORS.fetchNotes)) {
    notes.push("openapi-fetch is older than 0.17 here, so API changes since then show up in the type check.");
  }
  if (older(queriers, "openapi-react-query", FLOORS.queryNotes)) {
    notes.push("openapi-react-query is older than 0.5 here, so API changes since then show up in the type check.");
  }
  if (queriers.length > 0) {
    notes.push(
      `With openapi-typekit-react-query, \`error\` is a ResponseError; the body is at error.body. See ${DOCS.reactQueryDifferences}.`,
    );
  }
  if (fetchers.length > 0) {
    notes.push(`openapi-typekit-fetch differs from openapi-fetch in a few places. See ${DOCS.fetchDifferences}.`);
  }
  return notes;
}

/**
 * Decides, for each workspace, which of its upstream packages the tool moves, and what stands in the way. A package
 * that wraps an upstream one (it lists it as a peer dependency) keeps that package where it is, because the wrapper
 * resolves it by name; a plain dependency on it doesn't.
 */
export function planScope(project: Project, nodeVersion: string): Scope {
  const findings: Finding[] = [];
  const migrations = new Map<Workspace, ReadonlySet<UpstreamName>>();
  const uninstalled: Workspace[] = [];
  const relevant = project.workspaces.filter((workspace) => workspace.declared.size > 0);

  for (const workspace of relevant) {
    const migrating = new Set(workspace.declared);
    const file = workspace.manifestPath;
    if (migrating.has("openapi-typescript") && isBelow(generatorVersion(workspace), FIRST_MIGRATED_GENERATOR)) {
      migrating.delete("openapi-typescript");
      findings.push({ file, message: "Upgrade to openapi-typescript 7 first, then run this again." });
    }
    if (lacksInstalledPackages(project, workspace)) uninstalled.push(workspace);
    for (const [wrapper, blocked] of wrappers(project, workspace)) {
      const stopped = new Set(blocked.flatMap((name) => (name === "openapi-fetch" ? BUILT_ON_FETCH : [name])));
      const kept = [...stopped].filter((name) => migrating.has(name));
      if (kept.length === 0) continue;
      for (const name of kept) migrating.delete(name);
      findings.push({
        file,
        message: `${wrapper} wraps ${listOf(blocked)}, so ${listOf(kept)} stay${kept.length === 1 ? "s" : ""} as ${kept.length === 1 ? "it is" : "they are"} in this workspace.`,
      });
    }
    migrations.set(workspace, migrating);
  }

  if (uninstalled.length > 0) {
    // When every workspace lacks installed packages, one finding says it for the project.
    const reported = uninstalled.length === relevant.length ? uninstalled.slice(0, 1) : uninstalled;
    for (const workspace of reported) {
      findings.push({
        file: workspace.manifestPath,
        message: "Couldn't check for packages that wrap the old ones, because no packages are installed.",
      });
    }
  }

  const generatorWorkspaces = [...migrations].filter(([, names]) => names.has("openapi-typescript"));
  if (generatorWorkspaces.length > 0 && belowGeneratorFloor(nodeVersion)) {
    const root = project.workspaces.find((workspace) => workspace.dir === ".");
    findings.push({
      file: root?.manifestPath ?? "package.json",
      message: `openapi-typekit needs Node ${GENERATOR_NODE_RANGE}, and this run uses Node ${nodeVersion}.`,
    });
  }
  for (const [workspace, names] of migrations) {
    const engines = names.has("openapi-typescript") ? enginesRequirement(workspace) : undefined;
    for (const message of [...(engines === undefined ? [] : [engines]), ...versionRequirements(workspace, names)]) {
      findings.push({ file: workspace.manifestPath, message });
    }
  }

  return {
    migrating: (workspace) => migrations.get(workspace) ?? new Set(),
    findings,
    notes: notesFor(migrations),
  };
}

/**
 * What the project's workspaces do with each upstream package, for the settings they share, with the packages each
 * pnpm catalog lists.
 */
export function projectScopeOf(
  project: Project,
  scope: Scope,
  catalogs: ReadonlyMap<string, ReadonlySet<string>>,
): ProjectScope {
  const migratingAnywhere = new Set<UpstreamName>();
  const keptAnywhere = new Set<UpstreamName>();
  for (const workspace of project.workspaces) {
    const migrating = scope.migrating(workspace);
    for (const name of workspace.declared) (migrating.has(name) ? migratingAnywhere : keptAnywhere).add(name);
    for (const name of movedAlready(workspace)) migratingAnywhere.add(name);
  }
  return { migratingAnywhere, keptAnywhere, catalogs };
}

/**
 * The upstream packages a workspace has moved already: it declares the replacement and not the package itself, as
 * `--write` leaves it. It still counts as moving them, so a second run finishes what an interrupted one left and
 * repeats what is left for the person.
 */
function movedAlready(workspace: Workspace): UpstreamName[] {
  const names = new Set(dependencyNames(workspace));
  return UPSTREAM_NAMES.filter((name) => !workspace.declared.has(name) && names.has(packageReplacing(name)));
}

/**
 * The upstream packages the tool moves in each file. A file follows its workspace (the nearest package.json above it),
 * so a package that workspace keeps stays as it is in its files, and while it keeps openapi-fetch, so do the packages
 * built on it. A package the workspace has moved already counts as moving (see `movedAlready`). A package the
 * workspace doesn't declare reaches the file through another workspace's install, as a hoisted package or a root
 * workflow's step into a workspace does, so it moves when the project moves it: some workspace moves it and none keeps
 * it. A file below no package.json moves every package no workspace keeps, since nothing in the project installs it
 * for that file.
 */
export function fileScope(
  project: Project,
  scope: Scope,
  shared: ProjectScope,
): (file: string) => ReadonlySet<UpstreamName> {
  const unowned: ReadonlySet<UpstreamName> = new Set(UPSTREAM_NAMES.filter((name) => !shared.keptAnywhere.has(name)));
  const movedByProject = [...shared.migratingAnywhere].filter((name) => !shared.keptAnywhere.has(name));
  const byWorkspace = new Map<Workspace, ReadonlySet<UpstreamName>>();
  return (file) => {
    const workspace = owningWorkspace(project, file);
    if (workspace === undefined) return unowned;
    let migrating = byWorkspace.get(workspace);
    if (migrating === undefined) {
      const own = scope.migrating(workspace);
      const keepsFetch = workspace.declared.has("openapi-fetch") && !own.has("openapi-fetch");
      const added = [...movedAlready(workspace), ...movedByProject.filter((name) => !workspace.declared.has(name))];
      migrating = new Set([...own, ...added.filter((name) => !(keepsFetch && BUILT_ON_FETCH.includes(name)))]);
      byWorkspace.set(workspace, migrating);
    }
    return migrating;
  };
}
