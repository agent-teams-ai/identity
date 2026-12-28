import { assemblyFor } from "@get-modular/assembly";
import { createScope, type Resources } from "@get-modular/resources";
import type { AccountGroupOptions } from "../../../src/features/account/composition/account.module.js";
import { createAccountGroup } from "../../../src/features/account/composition/account.group.js";
import { identityEntry } from "../../../src/composition/identity.module.js";
import type { IdentityCapabilities } from "../../../src/composition/identity.contracts.js";

export async function probe(options: AccountGroupOptions, signal: AbortSignal, scope: Resources) {
  const result = await assemblyFor<IdentityCapabilities>().prepare({
    profileId: "identity/test-preflight-types",
    modules: [createAccountGroup(options), identityEntry],
    roots: { identity: identityEntry },
  });
  if (result.status !== "prepared") {
    return;
  }
  void result.prepared.run({ signal, scope });
  type RunInput = Parameters<typeof result.prepared.run>[0];
  type Refused<Input> = Input extends RunInput ? false : true;
  const rejectsInvalidScope: [
    Refused<{ signal: AbortSignal }>,
    Refused<{ signal: AbortSignal; scope: ReturnType<typeof createScope> }>,
    Refused<{ signal: AbortSignal; scope: object }>,
  ] = [true, true, true];
  return rejectsInvalidScope;
}
