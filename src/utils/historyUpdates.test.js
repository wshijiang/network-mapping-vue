import assert from 'node:assert/strict'
import test from 'node:test'
import { createHistoryUpdates } from './historyUpdates.js'

const point = (seconds, count) => ({ timestamp_ms: seconds * 1000, sample_count: count })
function frame(points, params = {}) {
  return {
    first: true, complete: true, replace: true, first_bucket_ms: 0,
    points, meta: { granularity_seconds: 10, point_count: 3 },
    ...params,
  }
}

test('a multipart history snapshot becomes visible only after its final frame', () => {
  const apply = createHistoryUpdates()
  assert.equal(apply(frame([point(0, 1)], { complete: false })), null)
  const result = apply(frame([point(10, 3), point(20, 0)], { first: false }))
  assert.deepEqual(result.points, [point(0, 1), point(10, 3), point(20, 0)])
})

test('a delta replaces affected buckets, ages out old ones and preserves interior ones', () => {
  const apply = createHistoryUpdates()
  apply(frame([point(0, 5), point(10, 3), point(20, 2)]))
  const delta = frame([point(10, 1), point(30, 0)], { replace: false, first_bucket_ms: 10_000 })
  assert.deepEqual(apply(delta).points, [point(10, 1), point(20, 2), point(30, 0)])
})

test('a reconnect snapshot supersedes interrupted updates and missing buckets request resync', () => {
  const apply = createHistoryUpdates()
  apply(frame([point(0, 1)], { complete: false }))
  const reset = frame([point(10, 2), point(20, 0), point(30, 1)], { first_bucket_ms: 10_000 })
  assert.deepEqual(apply(reset).points, reset.points)
  assert.throws(() => apply(frame([point(50, 1)], { replace: false, first_bucket_ms: 30_000 })), /missing_history_bucket/)
})
