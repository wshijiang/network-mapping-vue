import { isIpv4Target, isIpv6Target } from './scanTargets.js'
import { canonicalSearchField, searchFieldDescription, searchFieldNames } from './searchFields.js'

const conditionKeywords = ['NOT', 'EXISTS', 'HAS_ENDPOINT']
const equalityOperators = ['=', '!=']
const containsOperators = ['~', '!~']
const rangeOperators = ['>', '>=', '<', '<=']
const setOperators = ['IN', 'NOT']
const textOperators = [...equalityOperators, ...containsOperators, ...setOperators]
const numericOperators = [...equalityOperators, ...rangeOperators, ...setOperators]
const timeOperators = [...equalityOperators, ...rangeOperators]
const exactSetOperators = [...equalityOperators, ...setOperators]
// Mirror the operator restrictions in the backend DSL compiler, including aliases.
const operatorsByField = new Map([
  ...['port', 'tag.id', 'os.score'].map((field) => [field, numericOperators]),
  ...['first_seen', 'last_seen', 'tls.not_before', 'tls.not_after'].map((field) => [field, timeOperators]),
  ...['ip', 'domain.suffix', 'tech', 'product'].map((field) => [field, exactSetOperators]),
  ['tls.self_signed', equalityOperators],
])
const fieldsWithoutExists = new Set(['domain', 'domain.suffix'])
const logicalOperators = ['AND', 'OR']
const operatorDescriptions = new Map([
  ['=', '{0}等于'], ['!=', '{0}不等于'], ['~', '{0}包含'], ['!~', '{0}不包含'],
  ['>', '{0}大于'], ['>=', '{0}大于或等于'], ['<', '{0}小于'], ['<=', '{0}小于或等于'],
  ['IN', '{0}属于'], ['NOT IN', '{0}不属于'], ['EXISTS', '{0}存在'], [':', '{0}简写'],
])
const tokenPattern = /(?<quoted>"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')|(?<unclosed>["'][\s\S]*)|!=|!~|>=|<=|[(),=!~<>]|(?<word>[^\s(),=!~<>"']+)/gu
const invalid = { message: '无法识别的语法' }

function operatorLabel(operator) {
  return operator === 'NOT' ? 'NOT IN' : operator
}

export const searchOperatorExamples = [
  ...equalityOperators, ...containsOperators, ...rangeOperators,
  ...setOperators.map((operator) => `${operatorLabel(operator)} (...)`), 'EXISTS(...)', 'field:value',
]

export function searchOperatorDescription(operator) {
  return operatorDescriptions.get(operator)
}

class SyntaxHint extends Error {
  constructor(message, suggestions = [], valueContext = null) {
    super(message)
    this.suggestions = suggestions
    this.valueContext = valueContext
  }
}

// A null hint means the history card can show its usual contents.
export function getSearchSyntaxHint(query, { includeValuePrefixes = false } = {}) {
  const trimmed = query.trim()
  if (!trimmed) return null
  if ([...trimmed].length > 2048) return invalid
  if (isIpv4Target(trimmed) || isIpv6Target(trimmed)) return null

  const addressInput = query.trimStart()
  const addressStart = query.length - addressInput.length
  if (addressInput.endsWith('/')) {
    const address = addressInput.slice(0, -1)
    const prefixes = isIpv4Target(address) ? [24, 32] : isIpv6Target(address) ? [64, 128] : []
    if (prefixes.length && !address.includes('/')) {
      const suggestions = suggestAt(addressStart, prefixes.map((prefix) => `${addressInput}${prefix}`))
      return { message: '请补全 IP 地址或 CIDR 网段', suggestions }
    }
  }
  if (/^(?:\d{1,3}\.){0,3}\d{0,3}$/.test(addressInput) && addressInput.split('.').every((part) => Number(part) <= 255)) {
    const examples = ['192.0.2.10', '192.0.2.0/24'].filter((example) => example.startsWith(addressInput))
    return { message: '请补全 IP 地址或 CIDR 网段', suggestions: suggestAt(addressStart, examples) }
  }

  const tokens = Array.from(query.matchAll(tokenPattern), (match) => ({
    text: match[0],
    key: match[0].toUpperCase(),
    start: match.index,
    atEnd: match.index + match[0].length === query.length,
    ...match.groups,
  }))
  let position = 0

  function suggestAt(start, labels, { separator = '', field } = {}) {
    const typed = query.slice(start).trimEnd()
    const before = query.slice(0, start)
    return labels.map((label) => {
      const text = typeof label === 'string' ? label : label.text
      let matchLength = 0
      while (matchLength < typed.length && matchLength < text.length
        && typed[matchLength].toLowerCase() === text[matchLength].toLowerCase()) {
        matchLength++
      }
      const suggestion = { text, matchLength, value: before + separator + text }
      if (field) suggestion.field = field
      if (typeof label !== 'string') suggestion.operator = label.operator
      return suggestion
    })
  }

  function wordSeparator() {
    return /[\s(]$/.test(query) ? '' : ' '
  }

  function take(key) {
    if (tokens[position]?.key !== key) return false
    position++
    return true
  }

  function expect(options, message, { labels = options, start = query.length, separator = '', field } = {}) {
    const token = tokens[position]
    if (!token) throw new SyntaxHint(message, suggestAt(start, labels, { separator, field }))
    if (options.includes(token.key)) {
      position++
      return token.key
    }
    const matches = token.atEnd ? options.filter((option) => option.startsWith(token.key)) : []
    if (matches.length) {
      const completions = matches.map((option) => {
        const label = labels[options.indexOf(option)]
        const text = operatorLabel(option)
        return typeof label === 'string' ? text : { text, operator: label.operator }
      })
      throw new SyntaxHint(message, suggestAt(token.start, completions, { field }))
    }
    throw new SyntaxHint(invalid.message)
  }

  function valueContext(field, operator, start, prefix = '', quote = '') {
    return { field, operator, start, end: query.length, prefix, quote }
  }

  function expectValue(field, operator) {
    const token = tokens[position]
    if (!token) throw new SyntaxHint('请输入搜索值', [], valueContext(field, operator, query.length))
    if (token.unclosed) {
      const escapeCount = token.text.match(/\\+$/)?.[0].length ?? 0
      const quote = token.text[0]
      const closing = (escapeCount % 2 ? '\\' : '') + quote
      const prefix = token.text.slice(1).replace(/\\([\s\S])/g, '$1')
      throw new SyntaxHint('请补全结束引号', suggestAt(token.start, [token.text + closing]), valueContext(field, operator, token.start, prefix, quote))
    }
    if (!token.word && !token.quoted) throw new SyntaxHint(invalid.message)
    if (includeValuePrefixes && token.atEnd) {
      const quote = token.quoted ? token.text[0] : ''
      const prefix = quote ? token.text.slice(1, -1).replace(/\\([\s\S])/g, '$1') : token.text
      throw new SyntaxHint('字段值推荐', [], valueContext(field, operator, token.start, prefix, quote))
    }
    position++
  }

  function expectField(inPredicate) {
    const token = tokens[position]
    if (!token) {
      const examples = inPredicate ? ['port', 'service', 'domain', 'NOT', 'EXISTS(', 'HAS_ENDPOINT('] : ['port', 'service', 'banner']
      throw new SyntaxHint('请输入搜索字段', suggestAt(query.length, examples, { separator: wordSeparator() }))
    }
    const word = token.word?.toLowerCase()
    if (word) {
      const colon = inPredicate ? word.indexOf(':') : -1
      const field = canonicalSearchField(colon === -1 ? word : word.slice(0, colon))
      if (searchFieldDescription(field) && (inPredicate || !fieldsWithoutExists.has(field))) {
        position++
        return { field, colon }
      }
      if (token.atEnd) {
        const matches = searchFieldNames.filter((name) => name.startsWith(word) && (inPredicate || !fieldsWithoutExists.has(canonicalSearchField(name))))
        if (inPredicate) matches.push(...conditionKeywords.filter((keyword) => keyword.startsWith(token.key)))
        if (matches.length) throw new SyntaxHint('请补全搜索字段或关键字', suggestAt(token.start, matches.slice(0, 6)))
      }
    }
    throw new SyntaxHint(invalid.message)
  }

  function parseValues(field, operator) {
    if (!take('(')) return expectValue(field, operator)
    let count = 0
    do {
      expectValue(field, operator)
      if (++count > 100) throw new SyntaxHint(invalid.message)
      if (take(')')) return
      expect([','], '请继续输入列表值或右括号', { labels: [',', ')'] })
      // The server accepts a trailing comma in IN lists.
    } while (!take(')'))
  }

  function parseCondition(depth) {
    if (depth > 12) throw new SyntaxHint(invalid.message)
    if (take('NOT')) return parseCondition(depth + 1)
    if (take('EXISTS')) {
      expect(['('], '请输入左括号')
      expectField(false)
      expect([')'], '请补全右括号')
      return
    }
    if (take('HAS_ENDPOINT')) expect(['('], '请输入左括号')
    else if (!take('(')) {
      const { field, colon } = expectField(true)
      const fieldToken = tokens[position - 1]
      if (colon !== -1) {
        const value = fieldToken.text.slice(colon + 1)
        if (!value) expectValue(field, ':')
        else if (includeValuePrefixes && fieldToken.atEnd) {
          const context = valueContext(field, ':', fieldToken.start + colon + 1, value)
          throw new SyntaxHint('字段值推荐', [], context)
        }
        return
      }
      const operators = [...(operatorsByField.get(field) ?? textOperators)]
      if (!fieldsWithoutExists.has(field)) operators.push('EXISTS')
      const labels = operators.map(operatorLabel).map((operator) => ({ text: `${fieldToken.text} ${operator}`, operator }))
      labels.push({ text: `${fieldToken.text}:`, operator: ':' })
      const operator = expect(operators, '请输入运算符', { labels, start: fieldToken.start, field })
      if (operator === 'EXISTS') return
      if (operator === 'NOT') expect(['IN'], '请补全 NOT IN', { labels: [{ text: 'IN', operator: 'NOT IN' }], separator: wordSeparator(), field })
      if (operator === 'IN' || operator === 'NOT') parseValues(field, operatorLabel(operator))
      else expectValue(field, operator)
      return
    }
    parseConditions(depth + 1)
    expect([')'], '请补全右括号')
  }

  function parseConditions(depth) {
    parseCondition(depth)
    while (position < tokens.length && tokens[position].key !== ')') {
      expect(logicalOperators, '请补全逻辑运算符')
      parseCondition(depth)
    }
  }

  try {
    parseConditions(0)
    return position === tokens.length ? null : invalid
  } catch (error) {
    if (!(error instanceof SyntaxHint)) throw error
    const hint = { message: error.message, suggestions: error.suggestions }
    if (error.valueContext) hint.valueContext = error.valueContext
    return hint
  }
}
