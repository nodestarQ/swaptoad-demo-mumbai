/**
 * How to let the camera back in after a "block", in the words of the browser at hand. Menu paths from the browsers'
 * help pages and guides (Nov 2026), not tried on every phone:
 *   Safari: the page menu next to the address (aA, a puzzle piece on newer iOS) -> Website Settings -> Camera
 *   Firefox Android: the shield left of the address lists the site's permissions (Mozilla support forum)
 *   Samsung Internet: menu -> Settings -> Sites and downloads -> Site permissions -> Camera (Yahoo help SLN36087)
 *   Chrome, Brave, Edge, Opera: the icon left of the address -> Permissions / site settings
 * The text follows the app's language at the time of the call: call it at render time, not once at load
 */
import { t } from './i18n.svelte'

export type CameraHelp = {
  /** blocked, with a way back */
  steps: string
  /** a reload is part of the way back: Safari asks again on a fresh page */
  reload: boolean
}

export function cameraHelp(ua = navigator.userAgent, touch = navigator.maxTouchPoints): CameraHelp {
  // iPads say Macintosh
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1)
  if (ios) {
    // every iOS browser is WebKit underneath, only Safari's menus are known here
    if (/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua)) {
      return { steps: t('The camera is blocked. Allow it for this site in your browser’s settings, then reload. Or paste the code below.'), reload: true }
    }
    return {
      steps: t('The camera is blocked. Tap the page menu next to the address, then Website Settings, set Camera to Allow and reload. Or paste the code below.'),
      reload: true,
    }
  }
  if (/SamsungBrowser/.test(ua)) {
    return {
      steps: t('The camera is blocked. Open the menu, go to Settings, Sites and downloads, Site permissions, Camera and allow this site, then try again. Or paste the code below.'),
      reload: false,
    }
  }
  if (/Firefox\//.test(ua) && /Android/.test(ua)) {
    return {
      steps: t('The camera is blocked. Tap the shield left of the address and turn Camera back on, then try again. Or paste the code below.'),
      reload: false,
    }
  }
  return {
    steps: t('The camera is blocked. Tap the icon left of the address bar, allow Camera in the site settings, then try again. Or paste the code below.'),
    reload: false,
  }
}
