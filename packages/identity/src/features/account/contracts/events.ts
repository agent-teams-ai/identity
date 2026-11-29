/** Trusted Host capability; wire recipients cannot claim or settle account work. */
export interface AccountEventDelivery {
  readonly deliverNext: (consumerId: string) => Promise<"empty" | "acknowledged">;
  readonly ready: () => boolean;
}
