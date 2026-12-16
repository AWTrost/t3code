import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId, SourceControlProviderAuth } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EyeIcon, EyeOffIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { T, useGT, Var } from "gt-react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { environmentProjects } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import {
  accountRuleOwners,
  effectiveHostAccount,
  groupHostAccounts,
  nextAccountRules,
  emptyHostAccountGroup,
  nextHostAccountChoices,
  projectRepositoryOn,
  withSavedRuleHosts,
} from "./SourceControlAccountSettings.logic";
import { SettingsRow } from "./settingsLayout";
import {
  readHostCredentialSettings,
  sourceControlClients,
  type SourceControlDefinition,
  type SourceControlHostCredentials,
} from "@t3tools/client-runtime/source-control-clients";
import { redactedPlaceholder } from "./RedactedSensitiveText";

/** Sentinel select value for "follow the CLI's active login"; logins never contain spaces. */
const ACTIVE_ACCOUNT = "active cli account";

function RedactedLogin(props: {
  readonly account: string;
  readonly revealed: boolean;
  readonly label?: string;
  readonly onToggle?: () => void;
}) {
  const gt = useGT();
  const content = props.revealed ? (
    <span className="min-w-0 truncate font-mono text-2xs">{props.account}</span>
  ) : (
    <span className="min-w-0 truncate font-mono text-2xs">
      <span className="select-none blur-xs" aria-hidden>
        {redactedPlaceholder(props.account)}
      </span>
      <span className="sr-only">{props.label ?? gt`Hidden account`}</span>
    </span>
  );
  return props.onToggle ? (
    <button
      type="button"
      className="min-w-0 cursor-pointer rounded-sm text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      aria-label={
        props.revealed
          ? gt`Toggle source control account visibility: ${{ account: props.account }}`
          : gt`Toggle source control account visibility`
      }
      aria-pressed={props.revealed}
      onClick={props.onToggle}
    >
      {content}
    </button>
  ) : (
    content
  );
}

/** A login picker whose first entry follows whatever the next rule out picks. */
function HostAccountSelect(props: {
  readonly value: string | undefined;
  readonly accounts: ReadonlyArray<string>;
  readonly defaultLabel: ReactNode;
  readonly revealed: boolean;
  readonly disabled: boolean;
  readonly ariaLabel: string;
  readonly onChange: (account: string | null) => void;
}) {
  const gt = useGT();
  return (
    <div className="w-64 max-w-full">
      <Select
        value={props.value ?? ACTIVE_ACCOUNT}
        disabled={props.disabled}
        onValueChange={(value) => {
          if (typeof value !== "string") return;
          props.onChange(value === ACTIVE_ACCOUNT ? null : value);
        }}
      >
        <SelectTrigger size="sm" aria-label={props.ariaLabel}>
          <SelectValue>
            {(value: string) =>
              value === ACTIVE_ACCOUNT ? (
                props.defaultLabel
              ) : (
                <RedactedLogin revealed={props.revealed} account={value} />
              )
            }
          </SelectValue>
        </SelectTrigger>
        <SelectPopup align="end" alignItemWithTrigger={false}>
          <SelectItem value={ACTIVE_ACCOUNT}>{props.defaultLabel}</SelectItem>
          {props.accounts.map((account, index) => (
            <SelectItem key={account} value={account}>
              <RedactedLogin
                revealed={props.revealed}
                account={account}
                label={gt`Account ${{ number: index + 1 }}`}
              />
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

function DefaultAccountLabel(props: {
  readonly account: string | null;
  readonly revealed: boolean;
}) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      {props.account ? (
        <T>
          Default (<RedactedLogin revealed={props.revealed} account={props.account} />)
        </T>
      ) : (
        <T>Default</T>
      )}
    </span>
  );
}

function AccountRuleRow(props: {
  readonly name: string;
  readonly rule: string | undefined;
  readonly accounts: ReadonlyArray<string>;
  readonly fallback: string | null;
  readonly revealed: boolean;
  readonly disabled: boolean;
  readonly ariaLabel: string;
  readonly onChange: (account: string | null) => void;
}) {
  const stale = props.rule !== undefined && !props.accounts.includes(props.rule);
  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate font-mono text-2xs text-foreground">{props.name}</span>
        <HostAccountSelect
          value={stale ? undefined : props.rule}
          accounts={props.accounts}
          defaultLabel={<DefaultAccountLabel account={props.fallback} revealed={props.revealed} />}
          revealed={props.revealed}
          disabled={props.disabled}
          ariaLabel={props.ariaLabel}
          onChange={props.onChange}
        />
      </div>
      {stale ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-warning">
            <T>
              This login is no longer signed in, so <Var>{props.name}</Var> uses the default
              account.
            </T>
          </p>
          <Button
            size="xs"
            variant="outline"
            disabled={props.disabled}
            onClick={() => props.onChange(null)}
          >
            <T>Clear override</T>
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function SourceControlAccountSettings({
  environmentId,
  definition,
  credentials,
  auth,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly definition: SourceControlDefinition;
  readonly credentials: SourceControlHostCredentials;
  readonly auth: SourceControlProviderAuth;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const { hosts } = useEnvironmentSettings(environmentId, (settings) =>
    readHostCredentialSettings(settings, definition.kind),
  );
  const { label } = definition;
  const { cliName } = credentials;
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: `save ${label} account settings`,
  });
  const [saving, setSaving] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const groups = withSavedRuleHosts(groupHostAccounts(auth.accounts ?? []), hosts);
  const writable = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const identities = credentials.accountRules
    ? projects
        .filter((project) => project.environmentId === environmentId)
        .map((project) => project.repositoryIdentity)
    : [];

  const save = async (host: string, change: Parameters<typeof nextHostAccountChoices>[2]) => {
    setSaving(true);
    const result = await updateSettings({
      environmentId,
      input: {
        patch: {
          sourceControlHosts: {
            [definition.kind]: { hosts: nextHostAccountChoices(hosts, host, change) },
          },
        },
      },
    });
    setSaving(false);
    if (result._tag === "Success") onSaved();
  };

  if (groups.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        <T>
          Sign in with{" "}
          <code className="rounded bg-muted px-1 py-px text-2xs">
            <Var>{credentials.loginCommand}</Var>
          </code>{" "}
          on the server host, then rescan to choose accounts here.
        </T>
      </p>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
          <T>
            Choose which{" "}
            <code className="rounded bg-muted px-1 py-px text-2xs">
              <Var>{cliName}</Var>
            </code>{" "}
            login each <Var>{label}</Var> host uses, or turn a host off.
          </T>
          {credentials.accountRules ? (
            <>
              {" "}
              <T>
                Choose another for a repository owner, or for one repository in its project&apos;s
                settings.
              </T>
            </>
          ) : null}
        </p>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          onClick={() => setRevealed((current) => !current)}
          aria-label={revealed ? gt`Hide ${{ label }} accounts` : gt`Reveal ${{ label }} accounts`}
          aria-pressed={revealed}
        >
          {revealed ? <EyeOffIcon /> : <EyeIcon />}
        </Button>
      </div>
      {groups.map((group) => {
        const choice = hosts[group.host];
        const enabled = choice?.enabled ?? true;
        const stalePin =
          choice?.account !== undefined && !group.selectable.includes(choice.account);
        const pinned = choice?.account !== undefined && !stalePin ? choice.account : ACTIVE_ACCOUNT;
        // Rules only matter where there is more than one login to choose; saved ones stay visible.
        const owners =
          credentials.accountRules && group.selectable.length > 1
            ? accountRuleOwners(definition.kind, group.host, identities, choice?.owners)
            : Object.keys(choice?.owners ?? {});
        const repositories = Object.keys(choice?.repositories ?? {}).toSorted((left, right) =>
          left.localeCompare(right),
        );
        return (
          <div key={group.host} className="grid gap-2">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <span className="text-xs font-medium text-foreground">{group.host}</span>
                {group.selectable.length === 1 && group.selectable[0] !== undefined ? (
                  <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                    <span>
                      <T>Signed in as</T>
                    </span>
                    <RedactedLogin
                      revealed={revealed}
                      account={group.selectable[0]}
                      onToggle={() => setRevealed((current) => !current)}
                    />
                  </p>
                ) : null}
              </div>
              <Switch
                checked={enabled}
                disabled={saving}
                aria-label={gt`Use ${{ label }} on ${{ host: group.host }}`}
                onCheckedChange={(checked) => void save(group.host, { enabled: checked })}
              />
            </div>
            {group.selectable.length > 1 ? (
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-muted-foreground">
                  <T>Account</T>
                </span>
                <div className="w-64 max-w-full">
                  <Select
                    value={pinned}
                    disabled={saving || !enabled || !writable}
                    onValueChange={(value) => {
                      if (typeof value !== "string") return;
                      void save(group.host, {
                        account: value === ACTIVE_ACCOUNT ? null : value,
                      });
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={gt`${{ label }} account for ${{ host: group.host }}`}
                    >
                      <SelectValue>
                        {(value: string) =>
                          value === ACTIVE_ACCOUNT ? (
                            <span className="flex min-w-0 items-center gap-1">
                              {group.activeAccount ? (
                                <T>
                                  Active <Var>{cliName}</Var> account (
                                  <RedactedLogin
                                    revealed={revealed}
                                    account={group.activeAccount}
                                  />
                                  )
                                </T>
                              ) : (
                                <T>
                                  Active <Var>{cliName}</Var> account
                                </T>
                              )}
                            </span>
                          ) : (
                            <RedactedLogin revealed={revealed} account={value} />
                          )
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      <SelectItem value={ACTIVE_ACCOUNT}>
                        <span className="flex min-w-0 items-center gap-1">
                          {group.activeAccount ? (
                            <T>
                              Active <Var>{cliName}</Var> account (
                              <RedactedLogin revealed={revealed} account={group.activeAccount} />)
                            </T>
                          ) : (
                            <T>
                              Active <Var>{cliName}</Var> account
                            </T>
                          )}
                        </span>
                      </SelectItem>
                      {group.selectable.map((account, index) => (
                        <SelectItem key={account} value={account}>
                          <RedactedLogin
                            revealed={revealed}
                            account={account}
                            label={gt`Account ${{ number: index + 1 }}`}
                          />
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              </div>
            ) : null}
            {stalePin ? (
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-warning">
                  <T>
                    The chosen login is no longer signed in, so the active <Var>{cliName}</Var>{" "}
                    login is used.
                  </T>
                </p>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void save(group.host, { account: null })}
                >
                  <T>Use active login</T>
                </Button>
              </div>
            ) : null}
            {group.broken.map((entry) => (
              <p
                key={entry.account}
                className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground/70"
              >
                {entry.error ? (
                  <T>
                    <RedactedLogin
                      revealed={revealed}
                      account={entry.account}
                      onToggle={() => setRevealed((current) => !current)}
                    />{" "}
                    <span>
                      can&apos;t be used: <Var>{entry.error}</Var>
                    </span>
                  </T>
                ) : (
                  <T>
                    <RedactedLogin
                      revealed={revealed}
                      account={entry.account}
                      onToggle={() => setRevealed((current) => !current)}
                    />{" "}
                    <span>
                      can&apos;t be used: <Var>{cliName}</Var> reports this login as invalid.
                    </span>
                  </T>
                )}
              </p>
            ))}
            {owners.length > 0 ? (
              <div className="grid gap-2 border-l border-border pl-3">
                <span className="text-xs text-muted-foreground">
                  <T>Repository owners</T>
                </span>
                {owners.map((owner) => (
                  <AccountRuleRow
                    key={owner}
                    name={owner}
                    rule={
                      choice?.owners && Object.hasOwn(choice.owners, owner)
                        ? choice.owners[owner]
                        : undefined
                    }
                    accounts={group.selectable}
                    fallback={effectiveHostAccount(group, choice, "")}
                    revealed={revealed}
                    disabled={saving || !enabled || !writable}
                    ariaLabel={gt`${{ label }} account for ${{ owner }} on ${{ host: group.host }}`}
                    onChange={(account) =>
                      void save(group.host, {
                        owners: nextAccountRules(choice?.owners, owner, account),
                      })
                    }
                  />
                ))}
              </div>
            ) : null}
            {repositories.length > 0 ? (
              <div className="grid gap-2 border-l border-border pl-3">
                <span className="text-xs text-muted-foreground">
                  <T>Repositories</T>
                </span>
                {repositories.map((repository) => (
                  <AccountRuleRow
                    key={repository}
                    name={repository}
                    rule={choice?.repositories?.[repository]}
                    accounts={group.selectable}
                    fallback={effectiveHostAccount(group, choice, repository.split("/")[0]!)}
                    revealed={revealed}
                    disabled={saving || !enabled || !writable}
                    ariaLabel={gt`${{ label }} account for ${{ repository }} on ${{ host: group.host }}`}
                    onChange={(account) =>
                      void save(group.host, {
                        repositories: nextAccountRules(choice?.repositories, repository, account),
                      })
                    }
                  />
                ))}
              </div>
            ) : null}
            {group.environmentVariable ? (
              <p className="text-xs text-warning">
                <T>
                  <Var>{group.environmentVariable}</Var> is set on the server, so it overrides the
                  account chosen here until it is unset.
                </T>
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** A project's own login, in its source control settings, for a forge with account rules. */
export function ProjectSourceControlAccountRow({
  environmentId,
  projectId,
  environmentLabel,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly environmentLabel: string | null;
}) {
  const gt = useGT();
  const project = useAtomValue(
    environmentProjects.projectAtom(scopeProjectRef(environmentId, projectId)),
  );
  const definition =
    project?.repositoryIdentity?.provider === undefined
      ? undefined
      : sourceControlClients.find(project.repositoryIdentity.provider);
  const ruled = definition?.credentials?.accountRules === true ? definition : undefined;
  const discovery = useEnvironmentQuery(
    ruled === undefined ? null : sourceControlEnvironment.discovery({ environmentId, input: {} }),
  );
  const settings = useEnvironmentSettings(environmentId, (value) =>
    ruled === undefined ? null : readHostCredentialSettings(value, ruled.kind),
  );
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "save repository account",
  });
  const [saving, setSaving] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const writable = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const target =
    ruled === undefined ? null : projectRepositoryOn(ruled.kind, project?.repositoryIdentity);
  const auth = discovery.data?.sourceControlProviders.find(
    (provider) => provider.kind === ruled?.kind,
  )?.auth;
  // Until discovery answers nothing is known; after, a host it no longer lists keeps the row so a
  // saved override can still be cleared.
  const group =
    target === null || discovery.data === null
      ? undefined
      : (groupHostAccounts(auth?.accounts ?? []).find((entry) => entry.host === target.host) ??
        emptyHostAccountGroup(target.host));
  if (ruled === undefined || settings === null || target === null || group === undefined) {
    return null;
  }
  const choice = settings.hosts[target.host];
  const rule = choice?.repositories?.[target.repository];
  if (group.selectable.length < 2 && rule === undefined) return null;
  const stale = rule !== undefined && !group.selectable.includes(rule);
  const owner = target.repository.split("/")[0]!;
  const save = async (account: string | null) => {
    setSaving(true);
    await updateSettings({
      environmentId,
      input: {
        patch: {
          sourceControlHosts: {
            [ruled.kind]: {
              hosts: nextHostAccountChoices(settings.hosts, target.host, {
                repositories: nextAccountRules(choice?.repositories, target.repository, account),
              }),
            },
          },
        },
      },
    });
    setSaving(false);
  };
  const label = ruled.label;
  return (
    <SettingsRow
      id={`project-source-control-account-${environmentId}-${projectId}`}
      title={
        environmentLabel
          ? gt`${{ label }} account · ${{ environment: environmentLabel }}`
          : gt`${{ label }} account`
      }
      description={
        group.environmentVariable
          ? gt`${{ variable: group.environmentVariable }} is set on the server, so it overrides this choice until it is unset.`
          : stale
            ? gt`The chosen login is no longer signed in, so the default account is used.`
            : gt`The login pull requests in ${{ repository: target.repository }} are read and written as. Default follows the ${{ owner }} owner in Source control settings.`
      }
      control={
        <div className="flex items-center gap-1">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            onClick={() => setRevealed((current) => !current)}
            aria-label={
              revealed ? gt`Hide ${{ label }} accounts` : gt`Reveal ${{ label }} accounts`
            }
            aria-pressed={revealed}
          >
            {revealed ? <EyeOffIcon /> : <EyeIcon />}
          </Button>
          {stale ? (
            <Button
              size="xs"
              variant="outline"
              disabled={saving || !writable}
              onClick={() => void save(null)}
            >
              <T>Clear override</T>
            </Button>
          ) : null}
          <HostAccountSelect
            value={stale ? undefined : rule}
            accounts={group.selectable}
            defaultLabel={
              <DefaultAccountLabel
                account={effectiveHostAccount(group, choice, owner)}
                revealed={revealed}
              />
            }
            revealed={revealed}
            disabled={saving || !writable || choice?.enabled === false}
            ariaLabel={gt`${{ label }} account for ${{ repository: target.repository }}`}
            onChange={(account) => void save(account)}
          />
        </div>
      }
    />
  );
}
