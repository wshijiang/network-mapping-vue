// Canonical field names and aliases mirror Field::parse in the server DSL.
const descriptions = new Map([
  ['ip', 'IP 地址'],
  ['domain', '域名'],
  ['domain.suffix', '域名后缀'],
  ['asn', '自治系统编号'],
  ['isp', '网络运营商'],
  ['org', '自治系统组织'],
  ['country', '国家或地区代码'],
  ['city', '城市'],
  ['tag', '资产标签'],
  ['tag.id', '标签 ID'],
  ['tag.kind', '标签类型'],
  ['tag.category', '标签分类'],
  ['port', '端口'],
  ['protocol', '协议'],
  ['service', '服务'],
  ['product', '服务产品'],
  ['jarm', 'JARM 指纹'],
  ['banner', '服务响应'],
  ['os.family', '操作系统家族'],
  ['os.distribution', '操作系统发行版'],
  ['os.version', '操作系统版本'],
  ['os.confidence', '系统识别置信度'],
  ['os.status', '系统识别状态'],
  ['os.score', '系统识别评分'],
  ['tech', '技术栈'],
  ['web.status', 'Web 识别状态'],
  ['title', '网页标题'],
  ['http.body', 'HTTP 响应正文'],
  ['icon_md5', '网站图标 MD5'],
  ['js_name', 'JavaScript 路径'],
  ['js_md5', 'JavaScript 文件 MD5'],
  ['tls.mode', 'TLS 连接模式'],
  ['tls.version', 'TLS 版本'],
  ['tls.cipher', 'TLS 密码套件'],
  ['tls.subject', '证书主体'],
  ['tls.issuer', '证书签发者'],
  ['tls.san', '证书备用名称'],
  ['tls.serial', '证书序列号'],
  ['tls.not_before', '证书生效时间'],
  ['tls.not_after', '证书到期时间'],
  ['tls.fingerprint', '证书 SHA-256 指纹'],
  ['tls.self_signed', '是否自签名证书'],
  ['source', '来源'],
  ['scanner', '扫描器'],
  ['first_seen', '首次发现'],
  ['last_seen', '最近发现'],
])
const aliases = new Map([
  ['network', 'ip'], ['dns.domain', 'domain'], ['as_org', 'org'], ['country_code', 'country'], ['city_name', 'city'],
  ...['family', 'distribution', 'version', 'confidence', 'status', 'score'].map((name) => [`service.os.${name}`, `os.${name}`]),
  ['web.tech', 'tech'], ['http.title', 'title'], ['http_body', 'http.body'],
  ['icon', 'icon_md5'], ['web.icon', 'icon_md5'], ['js.name', 'js_name'], ['js.md5', 'js_md5'],
  ['tls.cipher_suite', 'tls.cipher'], ['tls_subject', 'tls.subject'], ['tls.names', 'tls.san'],
  ['tls.serial_number', 'tls.serial'], ['tls.fingerprint_sha256', 'tls.fingerprint'], ['scanner_name', 'scanner'],
])

export const searchFields = [...descriptions.keys()]
export const searchFieldNames = [...searchFields, ...aliases.keys()]

export function canonicalSearchField(field) {
  const name = field?.toLowerCase()
  return aliases.get(name) ?? name
}

export function searchFieldDescription(field) {
  return descriptions.get(canonicalSearchField(field))
}
