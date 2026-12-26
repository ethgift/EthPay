import { HBKD_VERSION } from './hbkd';
import type { SlhDsaKeyType } from './slhDsa';

/**
 * The key type EthPay derives for an address's new (hash-based) authority.
 *
 * PROVISIONAL. The target is the standard leanSPHINCS smart wallet, but on
 * 2026-12-04 ERC-8499 defined SLH-DSA key types only: no key-type string
 * for leanSPHINCS existed. Until one does, this stands in so that everything
 * around the key (derivation, records, picking, the checks around
 * registration) can be built and tried. When the standard names its key
 * type, change it here and nowhere else; keys made under this name are then
 * not the wallet's keys and must not be registered on a real chain.
 */
export const NEW_KEY_TYPE: SlhDsaKeyType = 'SLH-DSA-SHA2-128s';

/** True while NEW_KEY_TYPE is the stand-in above. A screen that shows such a key has to say so. */
export const NEW_KEY_TYPE_IS_PROVISIONAL = true;

/** How the key is made from the phrase: what an account records beside its key's number and type. */
export const DERIVATION = HBKD_VERSION;
export type Derivation = typeof DERIVATION;
