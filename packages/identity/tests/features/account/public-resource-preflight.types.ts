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
  // @ts-expect-error The conditional owning entry still requires authenticated Resources.
  void result.prepared.run({ signal });
  // @ts-expect-error The whole controller is not a Resources facet.
  void result.prepared.run({ signal, scope: createScope({ name: "TEST-types" }) });
  // @ts-expect-error A plain object cannot satisfy the retained resource requirement.
  void result.prepared.run({ signal, scope: {} });
}
