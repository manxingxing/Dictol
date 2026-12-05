export const MAIN_WINDOW_TITLEBAR_HEIGHT = 44
export const MAIN_WINDOW_TITLEBAR_CONTROL_HEIGHT = 30

export function isMacosLiquidGlassVersion(
  platform: NodeJS.Platform,
  systemVersion: string
): boolean {
  if (platform !== 'darwin') return false
  const major = Number(systemVersion.split('.')[0])
  return Number.isFinite(major) && major >= 26
}

export function getMainWindowChromeMaterial(
  platform: NodeJS.Platform,
  systemVersion: string
): 'vibrancy' | 'mica' | null {
  if (platform === 'darwin') return 'vibrancy'
  if (platform === 'win32' && Number(systemVersion.split('.')[2]) >= 22621) return 'mica'
  return null
}

export function getSelectionSurfaceChromeMaterial(
  platform: NodeJS.Platform,
  systemVersion: string
): 'glass' | 'vibrancy' | 'mica' | null {
  if (isMacosLiquidGlassVersion(platform, systemVersion)) return 'glass'
  return getMainWindowChromeMaterial(platform, systemVersion)
}
