// Written by scripts/network-icons.mjs: do not edit by hand.
import type { ImageSourcePropType } from 'react-native';

/** Where the network pictures come from: Trust Wallet's public assets list (MIT), at this commit. */
export const NETWORK_ICON_SOURCE = 'github.com/trustwallet/assets@e700ba318301b85f28ad471a5922129adbb99597';

/** The pictures of the networks, carried in the app, by chain id. A network not here shows its letter. */
export const NETWORK_ICONS: Readonly<Record<number, ImageSourcePropType>> = {
  // Ethereum
  1: require('../../../assets/networks/1.webp'),
  // Polygon
  137: require('../../../assets/networks/137.webp'),
  // Base
  8453: require('../../../assets/networks/8453.webp'),
  // Sepolia
  11155111: require('../../../assets/networks/11155111.webp'),
  // Arbitrum One
  42161: require('../../../assets/networks/42161.webp'),
  // Robinhood Chain
  4663: require('../../../assets/networks/4663.webp'),
};
