import { isProse } from "./command-files.ts";
import type { ProjectScope, UpstreamName } from "./model.ts";
import { packageReplacing, UPSTREAM_NAMES } from "./packages.ts";
import { owningWorkspace, type Project, type Workspace } from "./project.ts";
import { BUILT_ON_FETCH, dependencyNames, type Scope } from "./scope.ts";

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
 * so a package that workspace keeps stays as it is in its files. A package the workspace has moved already counts as
 * moving (see `movedAlready`), except in prose in docs, whose mentions are reported only while a workspace still
 * declares the package. A package the workspace doesn't declare reaches the file through another workspace's install,
 * as a hoisted package or a root workflow's step into a workspace does, so it moves when the project moves it: some
 * workspace moves it and none keeps it. A file below no package.json moves every package no workspace keeps, since
 * nothing in the project installs it for that file, and in prose, every package some workspace still declares and
 * moves. Wherever openapi-fetch stays for a file (its workspace keeps it, or it doesn't declare it and some workspace
 * keeps it), the packages built on it stay too.
 */
export function fileScope(
  project: Project,
  scope: Scope,
  shared: ProjectScope,
): (file: string) => ReadonlySet<UpstreamName> {
  const unkept = (names: Iterable<UpstreamName>): UpstreamName[] =>
    [...names].filter((name) => !shared.keptAnywhere.has(name));
  const declaredMoving = unkept(new Set(project.workspaces.flatMap((workspace) => [...scope.migrating(workspace)])));
  const movedByProject = unkept(shared.migratingAnywhere);
  const fetchKept = shared.keptAnywhere.has("openapi-fetch");
  const scopes = new Map<string, ReadonlySet<UpstreamName>>();
  return (file) => {
    const prose = isProse(file);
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
