import { canAccessPage, defaultPage } from './pageAccess.js'

// Only accept local page paths, including when the address came from the server.
export function safeReturnPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return ''
  try {
    const decoded = decodeURIComponent(value)
    if (/[\\\u0000-\u001f\u007f]/.test(decoded) || /\s/.test(value) || decoded.startsWith('//')) return ''
    const url = new URL(value, 'https://frontend.invalid')
    if (url.origin !== 'https://frontend.invalid' || url.pathname.startsWith('//')
      || /^\/(?:login(?:\.html)?|logout|api)(?:\/|$)/.test(decodeURIComponent(url.pathname))) return ''
    return url.pathname + url.search + url.hash
  } catch {
    return ''
  }
}

export function loginUrl(location = window.location) {
  const target = safeReturnPath(location.pathname + location.search + location.hash)
  return target ? `/login?redirect=${encodeURIComponent(target)}` : '/login'
}

export function loginDestination(access, location = window.location) {
  const target = safeReturnPath(new URLSearchParams(location.search).get('redirect'))
  if (target && canAccessPage(access, new URL(target, 'https://frontend.invalid').pathname)) {
    // Browsers inherit the original fragment on an HTTP redirect to /login.
    return target.includes('#') ? target : target + location.hash
  }
  return defaultPage(access)
}
