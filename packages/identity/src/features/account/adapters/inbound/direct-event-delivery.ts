import type { AccountEventDelivery } from "../../contracts/events.js";
import type {
  AccountOutboxDelivery,
  ClaimedAccountEvent,
} from "../../application/ports/account-outbox.js";
import { deliverAccountEvent } from "../../application/use-cases/deliver-account-events.js";

export interface RecipientDelivery {
  readonly consumerId: string;
  readonly outbox: AccountOutboxDelivery;
  readonly publish: (event: ClaimedAccountEvent) => Promise<void>;
  readonly ready: () => boolean;
}

/**
 * Static recipient selection stays outside the finite application use case.
 * Claim settlement remains in the account store and follows durable publication;
 * no host-selected ID can escape the configured recipient map.
 */
export function createAccountEventDelivery(
  recipients: readonly RecipientDelivery[],
): AccountEventDelivery {
  const byConsumer = new Map(recipients.map((recipient) => [recipient.consumerId, recipient]));
  if (byConsumer.size !== recipients.length || recipients.length > 16) {
    throw new TypeError("Invalid lifecycle delivery recipients");
  }
  return {
    deliverNext: async (consumerId) => {
      const recipient = byConsumer.get(consumerId);
      if (recipient === undefined || !recipient.ready()) {
        throw new Error("Lifecycle delivery recipient is unavailable");
      }
      // Three bounded database/transport operations fit inside this delivery
      // lease. An expired acknowledgement remains uncertain and never succeeds.
      return deliverAccountEvent(recipient.outbox, recipient.publish, 20_000);
    },
    ready: () => recipients.every((recipient) => recipient.ready()),
  };
}
