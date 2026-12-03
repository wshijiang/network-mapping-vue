import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { computed, ref } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { loginDestination } from './utils/loginRedirect.js'

const { descriptor } = parse(readFileSync(new URL('./Login.vue', import.meta.url), 'utf8'))
const compiled = compileScript(descriptor, { id: 'login-return-test' })
const source = compiled.scriptSetupAst.filter(node => node.type === 'ImportDeclaration').reverse()
  .reduce((code, node) => code.slice(0, node.start) + code.slice(node.end), descriptor.scriptSetup.content)

function loginPage({ totp = false, access = { role: 3, read_results: true }, accessFails = false } = {}) {
  const destinations = []
  const calls = []
  const location = new URL('/login?redirect=%2Ftask%3Fpage%3D2%23results', 'https://ui.example.com')
  const page = vm.runInNewContext(`${source}\n;({handleLogin,handleTotpVerify,isTotpRequired,showLoginError,verificationConfig,verificationLoading})`, {
    ref, computed, onMounted: () => {}, nextTick: callback => callback(),
    tr: value => value, useTheme: () => ({ resolvedTheme: ref('light') }),
    requiresHumanVerification: () => false, loginProof: () => ({}), clearSessionToken: () => {},
    loginDestination: policy => loginDestination(policy, location),
    window: { location: { replace: target => destinations.push(target) } },
    localStorage: { setItem: () => {} },
    http: {
      get: async url => {
        calls.push(url)
        if (accessFails) throw new Error('access unavailable')
        return { data: { success: true, data: access } }
      },
      post: async url => {
        calls.push(url)
        return { status: totp && url === '/api/login' ? 401 : 200, data: { success: true } }
      },
    },
  })
  page.verificationConfig.value = {}
  page.verificationLoading.value = false
  return { page, calls, destinations }
}

test('password login fetches current access before returning to the expired page', async () => {
  const { page, calls, destinations } = loginPage()
  await page.handleLogin()
  assert.deepEqual(calls, ['/api/login', '/api/access'])
  assert.deepEqual(destinations, ['/task?page=2#results'])
})

test('TOTP completion checks current access and falls back after a role switch', async () => {
  const { page, calls, destinations } = loginPage({ totp: true, access: { role: 4, read_audit: true } })
  await page.handleLogin()
  assert.equal(page.isTotpRequired.value, true)
  assert.deepEqual(destinations, [])
  await page.handleTotpVerify()
  assert.deepEqual(calls, ['/api/login', '/api/totp/verify', '/api/access'])
  assert.deepEqual(destinations, ['/audit'])
})

test('an unavailable access policy leaves a retryable error without navigating', async () => {
  const { page, destinations } = loginPage({ accessFails: true })
  await page.handleLogin()
  assert.equal(page.showLoginError.value, true)
  assert.deepEqual(destinations, [])
})
