export function defaultPage(access) {
  if (access?.role === 1 || access?.read_results) return '/'
  if (access?.read_audit) return '/audit'
  if (access?.create_scan) return '/create_scan'
  return '/user/info'
}

export function canAccessPage(access, path) {
  if (!access) return false
  path = path.replace(/\/+$/, '') || '/'
  if (path === '/admin/backups') return access.role === 1 && access.backup_management !== false
  if (access.role === 1) return true
  if (['/admin', '/setting', '/scanner', '/llm', '/data', '/logs', '/requests', '/health']
    .some(prefix => path === prefix || path.startsWith(`${prefix}/`))) return false
  if (path === '/analysis/performance') return false
  if (path === '/user/info' || path === '/user/security') return true
  if (path === '/create_scan') return Boolean(access.create_scan)
  if (path === '/audit') return Boolean(access.read_audit)
  if (path === '/' || path === '/task' || path.startsWith('/task/')
    || path === '/analysis' || path.startsWith('/analysis/')
    || path === '/search.html' || path === '/asset' || path === '/asset.html') return Boolean(access.read_results)
  return Boolean(access.legacy_user) && (['/domain-discovery', '/monitor', '/open-platform',
    '/developer/open-api', '/reports', '/open-source', '/notifications'].includes(path)
    || path.startsWith('/domains/') || path.startsWith('/reports/') || path.startsWith('/open-platform/'))
}
