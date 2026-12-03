import assert from 'node:assert/strict'
import test from 'node:test'
import { canAccessPage, defaultPage } from './pageAccess.js'
import { loginDestination, loginUrl, safeReturnPath } from './loginRedirect.js'

const admin = { role: 1, read_results: true, create_scan: true, read_audit: true }
const reader = { role: 3, read_results: true }
const legacy = { ...reader, role: 2, legacy_user: true }
const auditor = { role: 4, read_audit: true }
const scanner = { role: 2, create_scan: true }
const personal = { role: 2 }
const locationFor = target => new URL(`/login?redirect=${encodeURIComponent(target)}`, 'https://ui.example.com')

test('all login entry points retain the full page address, query and fragment', () => {
  for (const path of ['/task?page=2&status=done#results', '/search.html?q=service%3Ahttps',
    '/search.html?q=hello%20world#top', '/asset.html?ip=192.0.2.1#ports',
    '/asset?ip=192.0.2.1#ports']) {
    const address = new URL(path, 'https://ui.example.com')
    assert.equal(new URLSearchParams(loginUrl(address).split('?')[1]).get('redirect'), path)
    assert.equal(loginDestination(reader, locationFor(path)), path)
  }
})

test('both asset entry points require the current read-results grant', () => {
  for (const path of ['/asset', '/asset.html']) {
    for (const access of [reader, legacy]) {
      assert.equal(canAccessPage(access, path), true)
      assert.equal(loginDestination(access, locationFor(`${path}?ip=192.0.2.1#ports`)), `${path}?ip=192.0.2.1#ports`)
    }
    for (const access of [auditor, scanner, personal]) {
      assert.equal(canAccessPage(access, path), false)
      assert.equal(loginDestination(access, locationFor(`${path}?ip=192.0.2.1#ports`)), defaultPage(access))
    }
  }
})

test('return paths reject external addresses, login loops and API or logout endpoints', () => {
  for (const target of [null, '', 'https://external.example', '//external.example', '/%2fexternal.example',
    '/\\external.example', '/%5cexternal.example', '/a/..//external.example', '/%2e//external.example',
    ' /task', '/task\n', '/task%0a',
    '/login', '/login.html?q=1', '/login?redirect=/task', '/%6cogin', '/logout', '/api/access', '/%']) {
    assert.equal(safeReturnPath(target), '', String(target))
    assert.equal(loginDestination(admin, locationFor(target || '')), '/')
  }
})

test('server redirects preserve an inherited browser fragment', () => {
  const location = locationFor('/task?page=2')
  location.hash = '#results'
  assert.equal(loginDestination(reader, location), '/task?page=2#results')
  assert.equal(loginDestination(reader, locationFor('/task#original')), '/task#original')
})

test('each role lands on a page it can access without a return address', () => {
  const location = new URL('/login', 'https://ui.example.com')
  for (const [access, page] of [[admin, '/'], [reader, '/'], [legacy, '/'],
    [auditor, '/audit'], [scanner, '/create_scan'], [personal, '/user/info']]) {
    assert.equal(defaultPage(access), page)
    assert.equal(loginDestination(access, location), page)
    assert.equal(canAccessPage(access, page), true)
  }
})

test('non-admins cannot restore or directly render system pages, including legacy accounts', () => {
  const systemPages = ['/admin/users', '/admin/tags', '/admin/intel', '/admin/backups', '/setting',
    '/setting/scan', '/setting/notifications', '/setting/notification-templates', '/scanner',
    '/scanner/example/configuration', '/llm/basic', '/data/export', '/logs/syslog', '/requests',
    '/health', '/analysis/performance']
  for (const access of [reader, legacy, auditor, scanner, personal]) {
    for (const path of systemPages) {
      assert.equal(canAccessPage(access, path), false, path)
      assert.equal(loginDestination(access, locationFor(path)), defaultPage(access), path)
    }
    for (const path of ['/user/info', '/user/security']) assert.equal(canAccessPage(access, path), true)
  }
  for (const path of systemPages) assert.equal(canAccessPage(admin, path), true, path)
  assert.equal(canAccessPage({ ...admin, backup_management: false }, '/admin/backups'), false)
  assert.equal(canAccessPage({ ...admin, backup_management: false }, '/admin/backups/'), false)
  assert.equal(canAccessPage(reader, '/analysis/performance/'), false)
  assert.equal(canAccessPage(personal, '/user/info/'), true)
})

test('returning after a role switch or revoked grant uses current permissions', () => {
  for (const [access, target, expected] of [[auditor, '/task?page=2', '/audit'],
    [scanner, '/audit', '/create_scan'], [personal, '/task', '/user/info'],
    [legacy, '/create_scan', '/'], [reader, '/notifications', '/'],
    [reader, '/task?page=2', '/task?page=2'], [legacy, '/reports/123', '/reports/123']]) {
    assert.equal(loginDestination(access, locationFor(target)), expected)
  }
  assert.equal(canAccessPage(null, '/user/info'), false)
})
