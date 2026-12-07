import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'

test('search results table renders fixed columns, compact cells and the tech badge', async () => {
  const server = await createServer({
    configFile: false,
    root: fileURLToPath(new URL('../../', import.meta.url)),
    plugins: [vue()],
    resolve: { alias: { '@': fileURLToPath(new URL('../', import.meta.url)) } },
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    logLevel: 'silent',
  })
  try {
    const { i18n } = await server.ssrLoadModule('/src/i18n/index.js')
    i18n.global.locale.value = 'zh-CN'
    const { applyTimeSettings } = await server.ssrLoadModule('/src/utils/systemTime.js')
    applyTimeSettings({ revision: 1, document: { timezone: 'Asia/Shanghai', hourCycle: '24', dateFormat: 'YYYY-MM-DD' } })
    const { default: component } = await server.ssrLoadModule('/src/components/SearchResultsTable.vue')

    const items = [
      {
        ip_address: '192.168.1.10', port: 443, protocol: 'tcp', service: 'https', banner: 'nginx/1.25.3',
        domains: ['host.example.com'], tls_names: ['host.example.com', '*.cert.example.com', '192.168.1.10'],
        federation_domain: 'provider.example.com',
        os: { status: 'identified', family: 'linux', distribution: 'ubuntu', confidence: 'medium' },
        web: { status: 'identified', technologies: [
          { id: 'nginx', name: 'nginx' }, { id: 'jquery', name: 'jQuery' }, { id: 'vue', name: 'Vue' },
          { id: 'react', name: 'React' }, { id: 'bootstrap', name: 'Bootstrap' }, { id: 'haproxy-stats', name: 'HAProxy Stats' },
        ] },
        title: 'Example Domain', tls_version: 'TLSv1.3', tls_subject: 'CN=example.invalid',
        icon_md5: '22eeab765346f14faf564a4709f98548',
        favicon: { content_type: 'image/x-icon', size: 1150 },
        asn: 'AS4134', as_org: 'Chinanet', country_name: '中国', country_code: 'CN',
        scan_time: '2026-01-15T01:00:00Z', tags: [], intel: null,
      },
      {
        ip_address: '2001:db8::1', port: 80, protocol: 'tcp', service: 'http',
        os: { status: 'unknown' }, web: { status: 'not_web' }, scan_time: '2026-01-15T01:00:00Z', tags: [],
      },
    ]
    const html = await renderToString(createSSRApp(component, { items }))

    // The settings button overlays the last header cell
    // instead of owning a column, so it costs the data columns no width.
    assert.equal((html.match(/<col /g) || []).length, 12)
    assert.equal((html.match(/aria-sort=/g) || []).length, 12)
    assert.match(html, /table-fixed/)
    assert.match(html, /管理显示列/)
    assert.match(html, /关联域名/)
    assert.match(html, /q=domain\+%3D\+%22host\.example\.com%22&amp;generate=0/)
    assert.match(html, /q=tls\.san\+%3D\+%22\*\.cert\.example\.com%22&amp;generate=0/)
    assert.match(html, /provider\.example\.com/)

    // Tech chips render fully with icons. The "共N条" badge only appears when the
    // chips overflow the column, so at rest (SSR) it is absent.
    assert.match(html, /nginx\.svg/)
    assert.match(html, /haproxy-stats\.svg/)
    assert.equal((html.match(/HAProxy® 是 HAProxy Technologies SAS 的注册商标。/g) || []).length, 1)
    for (const name of ['nginx', 'jQuery', 'Vue', 'React', 'Bootstrap']) assert.match(html, new RegExp(name))
    assert.doesNotMatch(html, /共6条/)
    assert.doesNotMatch(html, /badge badge-soft badge-primary/)

    // Compact OS shows the identified label; unknown OS and non-web tech show a dash.
    assert.match(html, /Linux · Ubuntu/)
    assert.doesNotMatch(html, /<details|<summary/)
    assert.doesNotMatch(html, /未识别到组件|非 Web 服务|未知|暂无识别结果/)

    // Scan time is date-only with a short UTC offset badge; the IANA zone lives in
    // a teleported AutoTooltip (closed at rest, so no daisyUI data-tip in markup).
    assert.match(html, /2026-01-15/)
    assert.match(html, /UTC\+8/)
    assert.doesNotMatch(html, /09:00:00/)
    assert.doesNotMatch(html, /data-tip=/)
    assert.doesNotMatch(html, /tooltip tooltip-bottom/)

    // IPv4 stays a full link; the IPv6 address is present (tooltip on hover).
    assert.match(html, /192\.168\.1\.10/)
    assert.match(html, /2001:db8::1/)

    // Column header renamed from "Web 技术栈" to "技术栈".
    assert.match(html, /技术栈/)
    assert.doesNotMatch(html, /Web 技术栈/)

    // Favicon renders at the head of the web/TLS cell via the backend relay;
    // the icon-less second row adds no favicon image.
    assert.equal((html.match(/\/api\/assets\/favicon\?/g) || []).length, 1)
    assert.match(html, /\/api\/assets\/favicon\?ip=192\.168\.1\.10/)
  } finally {
    await server.close()
  }
})
