import type {
  RepositoryIdentity,
  SourceControlProviderAuth,
  SourceControlProviderKind,
} from "@t3tools/contracts";
import {
  type HostCredentialSettings,
  hostAccountsFor,
  sourceControlClients,
} from "@t3tools/client-runtime/source-control-clients";

export type DiscoveredAccount = NonNullable<SourceControlProviderAuth["accounts"]>[number];

export interface HostAccountGroup {
  readonly host: string;
  readonly activeAccount: string | null;
  readonly selectable: ReadonlyArray<string>;
  readonly broken: ReadonlyArray<DiscoveredAccount>;
  readonly environmentVariable: string | null;
}

export function groupHostAccounts(
  accounts: ReadonlyArray<DiscoveredAccount>,
): ReadonlyArray<HostAccountGroup> {
  const hosts = [...new Set(accounts.map((entry) => entry.host))];
  return hosts.map((host) => {
    const entries = accounts.filter((entry) => entry.host === host);
    const stored = entries.filter((entry) => entry.environmentVariable === undefined);
    const selectable = stored.filter((entry) => entry.authenticated);
    return {
      host,
      activeAccount: (selectable.find((entry) => entry.active) ?? selectable[0])?.account ?? null,
      selectable: selectable.map((entry) => entry.account),
      broken: stored.filter((entry) => !entry.authenticated),
      environmentVariable:
        entries.find((entry) => entry.environmentVariable)?.environmentVariable ?? null,
    };
  });
}

/** A host with no discovered login. Its saved rules stay listed so they can be cleared. */
export function emptyHostAccountGroup(host: string): HostAccountGroup {
  return { host, activeAccount: null, selectable: [], broken: [], environmentVariable: null };
}

/** The discovered hosts, then every other host that still has saved rules. */
export function withSavedRuleHosts(
  groups: ReadonlyArray<HostAccountGroup>,
  hosts: HostCredentialSettings["hosts"],
): ReadonlyArray<HostAccountGroup> {
  const saved = Object.entries(hosts)
    .filter(
      ([host, choice]) =>
        !groups.some((group) => group.host === host) &&
        (Object.keys(choice.owners ?? {}).length > 0 ||
          Object.keys(choice.repositories ?? {}).length > 0),
    )
    .map(([host]) => emptyHostAccountGroup(host));
  return [...groups, ...saved];
}

type AccountRules = Readonly<Record<string, string>>;

const hasRules = (rules: AccountRules | undefined): rules is AccountRules =>
  rules !== undefined && Object.keys(rules).length > 0;

export function nextHostAccountChoices(
  current: HostCredentialSettings["hosts"],
  host: string,
  change: {
    readonly enabled?: boolean;
    readonly account?: string | null;
    readonly owners?: AccountRules;
    readonly repositories?: AccountRules;
  },
): HostCredentialSettings["hosts"] {
  const previous = current[host];
  const enabled = change.enabled ?? previous?.enabled ?? true;
  const account = change.account === undefined ? previous?.account : (change.account ?? undefined);
  const owners = change.owners ?? previous?.owners;
  const repositories = change.repositories ?? previous?.repositories;
  const { [host]: _replaced, ...rest } = current;
  if (enabled && account === undefined && !hasRules(owners) && !hasRules(repositories)) {
    return rest;
  }
  return {
    ...rest,
    [host]: {
      enabled,
      ...(account === undefined ? {} : { account }),
      ...(hasRules(owners) ? { owners } : {}),
      ...(hasRules(repositories) ? { repositories } : {}),
    },
  };
}

/** Sets or, with `null`, clears the login for an owner or `owner/name` repository. */
export function nextAccountRules(
  current: AccountRules | undefined,
  key: string,
  account: string | null,
): AccountRules {
  const normalized = key.trim().toLowerCase();
  const { [normalized]: _replaced, ...rest } = current ?? {};
  return account === null ? rest : { ...rest, [normalized]: account };
}

/** A project's `owner/name` on its forge host, for a project on that forge. */
export function projectRepositoryOn(
  kind: SourceControlProviderKind,
  identity: RepositoryIdentity | null | undefined,
): { readonly host: string; readonly repository: string } | null {
  const owner = identity?.owner?.trim().toLowerCase();
  const name = identity?.name?.trim().toLowerCase();
  if (!identity || identity.provider !== kind || !owner || !name) return null;
  return {
    host: sourceControlClients.changeRequestHost(identity, kind),
    repository: `${owner}/${name}`,
  };
}

/** The owners with a rule on `host`, and the owners of the projects there, sorted. */
export function accountRuleOwners(
  kind: SourceControlProviderKind,
  host: string,
  identities: ReadonlyArray<RepositoryIdentity | null | undefined>,
  rules: AccountRules | undefined,
): ReadonlyArray<string> {
  const owners = new Set(Object.keys(rules ?? {}));
  for (const identity of identities) {
    const project = projectRepositoryOn(kind, identity);
    if (project?.host === host) owners.add(project.repository.split("/")[0]!);
  }
  return [...owners].toSorted((left, right) => left.localeCompare(right));
}

/** The login a repository or owner reads as now: its rules, the host's pin, then the CLI's. */
export function effectiveHostAccount(
  group: HostAccountGroup,
  choice: HostCredentialSettings["hosts"][string] | undefined,
  repository: string,
): string | null {
  return (
    hostAccountsFor(choice, repository).find((account) => group.selectable.includes(account)) ??
    group.activeAccount
  );
}
