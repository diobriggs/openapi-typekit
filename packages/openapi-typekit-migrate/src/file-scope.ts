import { isProse } from "./mention-files.ts";
import type { ProjectScope, UpstreamName } from "./model.ts";
import { UPSTREAM_NAMES } from "./packages.ts";
import { owningWorkspace, type Project, type Workspace } from "./project.ts";
import { BUILT_ON_FETCH, movedAlready, type Scope } from "./scope.ts";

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

/** What the tool moves in each file, and what it reports in each file's prose. */
export interface FileScopes {
  /** The packages the tool moves in a file, by the file's kind: prose in docs (see `isProse`) follows the prose rule. */
  readonly of: (file: string) => ReadonlySet<UpstreamName>;
  /** The packages whose mentions in a file's prose, such as the comments in its code, are reported. */
  readonly proseOf: (file: string) => ReadonlySet<UpstreamName>;
}

/**
 * The upstream packages the tool moves in each file, and those it reports in prose. A file follows its workspace (the
 * nearest package.json above it), so a package that workspace keeps stays as it is in its files. A package the
 * workspace has moved already counts as moving (see `movedAlready`), except in prose, whose mentions are reported only
 * while a workspace still declares the package. A package the workspace doesn't declare reaches the file through
 * another workspace's install, as a hoisted package or a root workflow's step into a workspace does, so it moves when
 * the project moves it: some workspace moves it and none keeps it. A file below no package.json moves every package no
 * workspace keeps, since nothing in the project installs it for that file, and in prose, every package some workspace
 * still declares and moves. Wherever openapi-fetch stays for a file (its workspace keeps it, or it doesn't declare it
 * and some workspace keeps it), the packages built on it stay too.
 */
export function fileScope(project: Project, scope: Scope, shared: ProjectScope): FileScopes {
  const unkept = (names: Iterable<UpstreamName>): UpstreamName[] =>
    [...names].filter((name) => !shared.keptAnywhere.has(name));
  const declaredMoving = unkept(new Set(project.workspaces.flatMap((workspace) => [...scope.migrating(workspace)])));
  const movedByProject = unkept(shared.migratingAnywhere);
  const fetchKept = shared.keptAnywhere.has("openapi-fetch");
  const scopes = new Map<string, ReadonlySet<UpstreamName>>();
  const scopeOf = (file: string, prose: boolean): ReadonlySet<UpstreamName> => {
    const workspace = owningWorkspace(project, file);
    const key = `${workspace?.dir ?? ""}\n${String(prose)}`;
    let migrating = scopes.get(key);
    if (migrating === undefined) {
      migrating =
        workspace === undefined
          ? new Set(withoutBuiltOnFetch(prose ? declaredMoving : unkept(UPSTREAM_NAMES), fetchKept))
          : workspaceScope(workspace, scope, prose ? declaredMoving : movedByProject, prose, fetchKept);
      scopes.set(key, migrating);
    }
    return migrating;
  };
  return { of: (file) => scopeOf(file, isProse(file)), proseOf: (file) => scopeOf(file, true) };
}

/** A workspace's packages for its files: its own, those it moved already, and those `fromProject` it doesn't declare. */
function workspaceScope(
  workspace: Workspace,
  scope: Scope,
  fromProject: readonly UpstreamName[],
  prose: boolean,
  fetchKept: boolean,
): ReadonlySet<UpstreamName> {
  const own = scope.migrating(workspace);
  const already = movedAlready(workspace);
  const fetchStays = workspace.declared.has("openapi-fetch")
    ? !own.has("openapi-fetch")
    : fetchKept && !already.includes("openapi-fetch");
  const added = [...(prose ? [] : already), ...fromProject.filter((name) => !workspace.declared.has(name))];
  return new Set([...own, ...withoutBuiltOnFetch(added, fetchStays)]);
}

/** The names without the packages built on openapi-fetch, when openapi-fetch stays. */
function withoutBuiltOnFetch(names: readonly UpstreamName[], fetchStays: boolean): UpstreamName[] {
  return fetchStays ? names.filter((name) => !BUILT_ON_FETCH.includes(name)) : [...names];
}
