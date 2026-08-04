import { IPC_CHANNELS } from '@shared/constants'
import type { NetworkMode } from '@shared/ipc-types'
import type { HandlerDeps, RegisterFn } from '../register-handlers'
import { HandlerError } from '../register-handlers'

const NETWORK_MODE_KEY = 'network_mode'

function networkModeFromValue(value: string | undefined): NetworkMode {
  return value === 'system' ? 'system' : 'direct'
}

export function registerNetworkSettingsHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.NETWORK_SETTINGS_GET, () => networkModeFromValue(deps.globalSettings.get(NETWORK_MODE_KEY)))
  register(IPC_CHANNELS.NETWORK_SETTINGS_UPDATE, async (_event, value: unknown) => {
    if (value !== 'direct' && value !== 'system') {
      throw new HandlerError('network:invalid_mode', 'network mode must be direct or system')
    }
    await deps.applyNetworkMode(value)
    deps.globalSettings.set(NETWORK_MODE_KEY, value)
    deps.sendEvent(IPC_CHANNELS.NETWORK_MODE_CHANGED, value)
  })
}
