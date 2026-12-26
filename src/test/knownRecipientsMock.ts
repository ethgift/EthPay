/** A stand-in for wallet/knownRecipients that knows no address: no contacts, no sends, no own accounts (audit M16). */
const none = { contacts: [], history: [], own: [] };

export const noneKnown = {
  useRecipientSources: () => none,
  useKnownAddresses: () => [],
};
