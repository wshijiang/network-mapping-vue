// Each connection begins with a replacement. An update can span multiple SSE frames.
// An unaligned window may touch one more bucket than its nominal 1500-bucket limit.
const MAX_WINDOW_POINTS = 1501

export function createHistoryUpdates() {
  let points = new Map()
  let pending

  return (frame) => {
    if (frame.first) pending = []
    if (!pending || !Array.isArray(frame.points) || pending.length + frame.points.length > MAX_WINDOW_POINTS) {
      throw new Error('invalid_history_update')
    }
    pending.push(...frame.points)
    if (!frame.complete) return null

    const { meta, first_bucket_ms: firstBucket } = frame
    const step = meta?.granularity_seconds * 1000
    const count = meta?.point_count
    if (!Number.isSafeInteger(firstBucket) || !Number.isSafeInteger(step) || step <= 0 ||
        !Number.isInteger(count) || count <= 0 || count > MAX_WINDOW_POINTS) {
      throw new Error('invalid_history_window')
    }
    const incoming = new Map(pending.map(point => [point.timestamp_ms, point]))
    pending = null

    const series = []
    const nextPoints = new Map()
    for (let i = 0; i < count; i++) {
      const timestamp = firstBucket + step * i
      const point = incoming.get(timestamp) ?? (frame.replace ? null : points.get(timestamp))
      if (!point) throw new Error('missing_history_bucket')
      series.push(point)
      nextPoints.set(timestamp, point)
    }
    points = nextPoints
    return { points: series, meta }
  }
}
