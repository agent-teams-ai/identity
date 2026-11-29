import { assemblyFor } from "@get-modular/assembly";
import type { Resources } from "@get-modular/resources";
import { createAccountGroup } from "../features/account/composition/account.group.js";
import type { AccountGroupOptions } from "../features/account/composition/account.group.js";
import type { IdentityCapabilities } from "./identity.contracts.js";
import { identityEntry } from "./identity.module.js";

export async function createIdentity(
  options: AccountGroupOptions,
  signal: AbortSignal,
  scope?: Resources,
) {
  if ((options.delivery?.length ?? 0) > 0 && scope === undefined) {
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
  const outcome = await result.prepared.run({ signal, ...(scope === undefined ? {} : { scope }) });
  if (outcome.status !== "succeeded") {
    throw new Error(`Identity composition did not start: ${outcome.status}`, { cause: outcome });
  }
  return outcome.roots.identity;
}
