import { onBeforeUnmount, watch, toValue } from 'vue'
import { observeResource } from '../utils/resourceEvents.js'

/** Observe a resource while mounted; retain invalidations during a foreground action. */
export function useResourceEvents(url, refresh, options = {}) {
  let stop, cancelWait, generation = 0, disposed = false
  const unwatch = watch(() => toValue(url), path => {
    const current = ++generation
    stop?.(); cancelWait?.(); cancelWait = null
    stop = path ? observeResource(path, async () => {
      if (options.busy?.()) await new Promise(resolve => {
        const unwatchBusy = watch(options.busy, busy => { if (!busy) cancelWait?.() }, { flush: 'sync' })
        cancelWait = () => { unwatchBusy(); cancelWait = null; resolve() }
      })
      if (!disposed && current === generation) await refresh()
    }, options) : null
  }, { immediate: true })
  onBeforeUnmount(() => { disposed = true; generation++; unwatch(); stop?.(); cancelWait?.() })
}
