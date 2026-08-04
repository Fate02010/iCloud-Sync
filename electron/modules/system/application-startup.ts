export interface ApplicationStartupDeps<TWindow> {
  createWindow(): TWindow
  bootstrap(window: TWindow): Promise<void>
  loadRenderer(window: TWindow): Promise<void>
}

export interface SingleInstanceApp {
  requestSingleInstanceLock(): boolean
  on(event: 'second-instance', listener: () => void): unknown
  quit(): void
}

/** Start the renderer only after all main-process dependencies are ready. */
export async function startApplication<TWindow>(deps: ApplicationStartupDeps<TWindow>): Promise<void> {
  const window = deps.createWindow()
  await deps.bootstrap(window)
  await deps.loadRenderer(window)
}

/** Keep one process as the owner of the local encrypted session and database. */
export function configureSingleInstance(app: SingleInstanceApp, focusExisting: () => void): boolean {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return false
  }
  app.on('second-instance', focusExisting)
  return true
}
