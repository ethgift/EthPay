import { gemFlow, offFlow, type ColorScheme, type Flow } from '@/theme';

/**
 * How the browser's own sheets and its tab panel are drawn, so that they
 * are one with its bar: on the bar's ground (the screens' pale colour and
 * light, not a sheet's white), with a thin line round them that says
 * whether the site can see an address. The gem's colours flow along the
 * line while it can; the line is grey and still while it cannot, as the
 * gem in the bar is.
 */
export function browserLook(scheme: ColorScheme, connected: boolean): { ground: 'screen'; outline: Flow; outlineStill: boolean } {
  return { ground: 'screen', outline: connected ? gemFlow : offFlow(scheme), outlineStill: !connected };
}
