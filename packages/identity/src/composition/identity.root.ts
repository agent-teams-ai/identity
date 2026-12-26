import { assemblyFor } from "@get-modular/assembly";
import type { Resources } from "@get-modular/resources";
import { createAccountGroup } from "../features/account/composition/account.group.js";
import type { AccountGroupOptions } from "../features/account/composition/account.group.js";
import type { IdentityCapabilities } from "./identity.contracts.js";
import { identityEntry } from "./identity.module.js";

export async function createIdentity(
  options: AccountGroupOptions,
  signal: AbortSignal,
  scope: Resources,
) {
  const runScope: unknown = scope; // Keep the runtime admission check for JavaScript callers.
  if ((options.delivery?.length ?? 0) > 0 && runScope === undefined) {
    throw new TypeError("Lifecycle delivery requires its owning resource scope");
  }
  const result = await assemblyFor<IdentityCapabilities>().prepare({
    profileId: "identity/service-v1",
    modules: [createAccountGroup(options), identityEntry],
    roots: { identity: identityEntry },
  });
  if (result.status !== "prepared") {
    throw new Error(`Identity composition rejected: ${result.error.code}`, { cause: result });
  }
  const outcome = await result.prepared.run({ signal, scope });
  if (outcome.status !== "succeeded") {
    const detail =
      outcome.status === "failed"
        ? `${outcome.code} (${outcome.implementationId ?? "run"})`
        : outcome.status;
    throw new Error(`Identity composition did not start: ${detail}`, { cause: outcome });
  }
  return outcome.roots.identity;
}
