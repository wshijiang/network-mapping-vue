const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const hostname = new RegExp(`^(?:\\*\\.)?${label}(?:\\.${label})*$`)

export function assetDomainEntries(asset) {
  const entries = new Map()
  const add = (value, source, field) => {
    const name = typeof value === 'string' ? value.trim().toLowerCase().replace(/\.$/, '') : ''
    if (name.length > 253 || !hostname.test(name) || /^[\d.]+$/.test(name)) return
    const existing = entries.get(name)
    if (existing) {
      if (!existing.sources.includes(source)) existing.sources.push(source)
    } else {
      entries.set(name, { name, field, sources: [source] })
    }
  }
  for (const name of Array.isArray(asset.domains) ? asset.domains : []) add(name, 'dns', 'domain')
  for (const name of Array.isArray(asset.tls_names) ? asset.tls_names : []) add(name, 'certificate', 'tls.san')
  add(asset.federation_domain, 'federation', null)
  return [...entries.values()]
}

export function assetDomainSearchUrl({ name, field }) {
  return field ? `/search.html?${new URLSearchParams({ q: `${field} = ${JSON.stringify(name)}`, generate: '0' })}` : null
}
