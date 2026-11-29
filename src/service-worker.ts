export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return

  const workers = navigator.serviceWorker
  let controller = workers.controller
  let updateReady = false
  let reloading = false
  let checking = false

  function reloadWhenReady() {
    if (!updateReady || reloading || document.visibilityState !== 'visible') return
    if (document.querySelector('dialog[open], [data-drag-preview], form:focus-within')) return
    reloading = true
    window.location.reload()
  }

  workers.addEventListener('controllerchange', () => {
    const next = workers.controller
    if (controller && next && next !== controller) updateReady = true
    controller = next
    reloadWhenReady()
  })

  // Resolve against the installed page so each GitHub Pages repository has its own scope.
  const registration = workers.register(new URL('./sw.js', document.baseURI), { updateViaCache: 'none' })
    .catch(() => undefined)
  async function checkForUpdate() {
    reloadWhenReady()
    if (!navigator.onLine || document.visibilityState !== 'visible' || checking || reloading) return
    checking = true
    try {
      const worker = await registration
      await worker?.update()
    } catch {
      // Keep the active worker when the network cannot deliver an update.
    } finally {
      checking = false
    }
  }

  window.addEventListener('pageshow', () => void checkForUpdate())
  window.addEventListener('focus', () => void checkForUpdate())
  window.addEventListener('online', () => void checkForUpdate())
  document.addEventListener('visibilitychange', () => void checkForUpdate())

  void checkForUpdate()
}
