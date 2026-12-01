// The notebook as a person uses it, in a real browser (Edge), against a throwaway backend (see playwright.config.ts).
import { expect, test, type Page } from '@playwright/test'

const PW = process.env.E2E_PASSWORD!

async function login(page: Page, user: string) {
  await page.goto('/login')
  await page.getByLabel('User name').fill(user)
  await page.getByLabel('Password').fill(PW)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible()
}

function spectrumCsv() {
  const rows = []
  for (let w = 300; w <= 700; w++) rows.push(`${w}.0,${(0.8 * Math.exp(-(((w - 480) / 25) ** 2)) + 0.02).toFixed(5)}`)
  return Buffer.from(`Wavelength (nm),Abs\n${rows.join('\n')}\n`)
}

test.describe.configure({ mode: 'serial' })
// the "What's new" note greets every new login; most tests start past it (one checks it on purpose)
const SEEN = () => localStorage.setItem('nb-whats-new-seen', '999')
test.beforeEach(async ({ context }, info) => { if (!info.title.includes("what's new")) await context.addInitScript(SEEN) })

// the server's Content-Security-Policy (deploy/Caddyfile, applied by vite preview too) must not block anything the app does
const blocked: string[] = []
test.beforeEach(async ({ context }) => {
  blocked.length = 0
  const watch = (p: Page) => p.on('console', m => { if (/Content Security Policy|Refused to (load|execute|connect|frame|apply)/i.test(m.text())) blocked.push(m.text()) })
  context.pages().forEach(watch)
  context.on('page', watch)
})
test.afterEach(() => { expect(blocked, 'blocked by the Content-Security-Policy').toEqual([]) })

test('a day in the notebook: entry, text, sample, data, signature, search', async ({ page }) => {
  await login(page, 'ana')

  // project
  await page.getByRole('button', { name: '＋ New project' }).click()
  await page.getByPlaceholder('AB', { exact: true }).fill('E2')
  await page.getByPlaceholder('Betalain synthesis').fill('Browser test project')
  await page.getByRole('button', { name: 'Create' }).click()
  await page.getByText('Browser test project').click()

  // an entry of today, renamed, with text and a date stamp
  await page.getByRole('button', { name: '＋ New entry for today' }).click()
  const title = page.locator('input.sheet-title')
  await expect(title).toHaveValue(/^Experiment of /)
  await expect(page.locator('.sheet-day')).toContainText(String(new Date().getFullYear()))
  await title.fill('E2E esterification')
  const editor = page.locator('.sheet-section .tiptap').first()
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('Refluxed in methanol for 4 h.')
  await page.getByRole('button', { name: '📅 Date' }).first().click()
  await expect(page.locator('.date-stamp')).toHaveCount(1)
  await page.keyboard.press('Control+s')
  await expect(page.locator('.badge.saved')).toContainText('Saved', { timeout: 20_000 })

  // the history keeps the rename, from -> to
  await page.getByRole('button', { name: /^history \(v/ }).click()
  await expect(page.locator('.drawer')).toContainText('renamed the entry')
  await expect(page.locator('.drawer .change .new').first()).toContainText('E2E esterification')
  await page.getByTitle('Close').click()

  // a sample and its spectrum, opening with Xpectra's look
  await page.getByRole('button', { name: '＋ Add sample' }).click()
  await page.getByPlaceholder('Crude product, fraction 3…').fill('crude product')
  await page.getByRole('button', { name: 'Add sample', exact: true }).click()
  await page.getByRole('link', { name: 'E2-001-1' }).click()
  // the sample page loaded (a file set while it still renders is lost on a busy machine)
  await expect(page.getByText('No data files yet.')).toBeVisible()
  await page.locator('input[type=file][multiple]').first().setInputFiles({ name: 'crude_uvvis.csv', mimeType: 'text/csv', buffer: spectrumCsv() })
  await expect(page.locator('.program.app-xp')).toBeVisible()
  await expect(page.locator('.program-name')).toContainText('Xpectra')
  await expect(page.locator('.plot-card table')).toContainText('480.0')

  // signing closes the page
  await page.locator('.crumbs').getByRole('link', { name: 'E2-001' }).click()
  await page.getByRole('button', { name: '✍ Sign and close the page' }).click()
  await page.getByLabel('Your password').fill(PW)
  await page.getByRole('button', { name: 'Sign', exact: true }).click()
  await expect(page.locator('.lock-banner')).toContainText('Signed by')
  await expect(title).toHaveAttribute('readonly', '')
  await expect(page.locator('.archive-info .hash')).toHaveText(/^[0-9a-f]{64}$/)

  // search finds it by a word of its text
  await page.getByLabel('Search').fill('methanol')
  await page.getByLabel('Search').press('Enter')
  await expect(page.locator('.results')).toContainText('E2E esterification')
})

test('a reaction drawn in Kekulex gives the stoichiometry table', async ({ page }) => {
  await login(page, 'ana')
  await page.getByText('Browser test project').click()
  await page.getByRole('button', { name: '＋ New entry for today' }).click()
  await expect(page.locator('input.sheet-title')).toHaveValue(/^Experiment of /)
  const frame = page.frameLocator('.kekulex iframe')
  await expect(frame.locator('#formulaText')).toBeVisible({ timeout: 30_000 })
  // draw through Kekulex's own functions, after a first touch of the editor (not on the canvas: a click there with the
  // bond tool draws a bond)
  await frame.locator('#tools').click({ position: { x: 5, y: 5 } })
  await page.locator('.kekulex iframe').evaluate(async (el: HTMLIFrameElement) => {
    const k = (el.contentWindow as any).kekulex
    await k.addSmiles('OC(=O)c1ccccc1')
    const xs = [...k.doc.atoms.values()].map((a: any) => a.x), ys = [...k.doc.atoms.values()].map((a: any) => a.y)
    const right = Math.max(...xs), cy = ys.reduce((s: number, y: number) => s + y, 0) / ys.length
    k.doc.addArrow(right + 0.8, cy, right + 3, cy, 'forward')
    await k.addSmiles('COC(=O)c1ccccc1')
  })
  await expect(page.locator('table.molecules tbody tr')).toHaveCount(2)
  await expect(page.locator('table.stoich').first()).toContainText('C₇H₆O₂')
  const mass = page.locator('table.stoich').first().locator('tr', { hasText: 'Sample Mass' }).locator('input').first()
  await mass.fill('1.22 g')
  await mass.press('Enter')
  // calculated values show in grey inside the inputs (as placeholders) until something is typed over them
  await expect(page.locator('table.stoich').first().locator('tr', { hasText: 'Reactant Moles' }).locator('input').first()).toHaveAttribute('placeholder', '9.99 mmol')
  await expect(page.locator('table.stoich').nth(1).locator('tr', { hasText: 'Expected Mass' })).toContainText('1.36 g')
  await page.keyboard.press('Control+s')
  await expect(page.locator('.badge.saved')).toContainText('Saved', { timeout: 20_000 })
})

test('a comment reaches the author through the bell', async ({ page, browser }) => {
  await login(page, 'ana')
  await page.getByText('Browser test project').click()
  await page.getByRole('button', { name: 'Members' }).click()
  await page.locator('select').filter({ hasText: 'Choose…' }).selectOption({ label: 'Bruno Costa (bruno)' })
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.locator('table.list')).toContainText('Bruno Costa')
  const entryUrl = await page.getByRole('button', { name: 'Notebook (2)' }).click().then(async () => {
    await page.getByText('E2E esterification').click()
    return page.url()
  })

  const other = await browser.newContext()
  await other.addInitScript(SEEN)
  const bruno = await other.newPage()
  await login(bruno, 'bruno')
  await bruno.goto(entryUrl)
  await bruno.getByPlaceholder(/A remark or question/).fill('Which column did you use?')
  await bruno.getByRole('button', { name: 'Comment', exact: true }).click()
  await expect(bruno.locator('.comments')).toContainText('Which column did you use?')
  await other.close()

  await page.reload()
  await expect(page.locator('.bell-count')).toHaveText('1')
  await page.getByTitle('Notifications').click()
  await expect(page.locator('.bell-menu')).toContainText('Bruno Costa commented on E2-001')
})


test('conditions, reaction table, label, keys, status, my week', async ({ page }) => {
  await login(page, 'ana')
  await page.getByText('Browser test project').click()
  // the entry with the drawn reaction (test 2): conditions, and an amount of product for a yield
  await page.getByRole('button', { name: /^Notebook/ }).click()
  await page.locator('.tl-entry').filter({ hasText: 'Experiment of' }).first().click()
  await expect(page.locator('.conditions')).toBeVisible({ timeout: 30_000 })
  for (const [label, v] of [['Temperature', '65 °C'], ['Time', '4 h'], ['Solvent', 'MeOH']]) {
    const f = page.locator('.conditions label', { hasText: label }).locator('input')
    await f.fill(v)
    await f.press('Enter')
  }
  const measured = page.locator('table.stoich').nth(1).locator('tr', { hasText: 'Measured Mass' }).locator('input')
  await measured.fill('1.0 g')
  await measured.press('Enter')
  await page.keyboard.press('Control+s')
  await expect(page.locator('.badge.saved')).toContainText('Saved', { timeout: 20_000 })
  // the project's reaction table compares them
  await page.locator('.crumbs').getByRole('link', { name: /^E2/ }).click()
  await page.getByRole('button', { name: 'Reactions' }).click()
  const row = page.locator('table.list tbody tr').filter({ hasText: 'MeOH' })
  await expect(row).toContainText('65 °C')
  await expect(row).toContainText('74')                       // 1.0 g / 1.36 g expected = 74 %
  // a label with a QR code for the sample of test 1
  await page.goto('/')
  await page.getByLabel('Search').fill('crude product')
  await page.getByLabel('Search').press('Enter')
  await page.locator('.results').getByRole('link', { name: /E2-001-1/ }).click()
  await page.getByRole('link', { name: '🏷 Label' }).click()
  await expect(page.locator('.label .qr')).toHaveAttribute('src', /^data:image\/png/)
  await expect(page.locator('.label-code').first()).toHaveText('E2-001-1')
  // an access key for a desktop program, shown once
  await page.goto('/keys')
  await page.getByPlaceholder('HPLC PC in room 214').fill('E2E PC')
  await page.getByRole('button', { name: 'Make a key' }).click()
  await expect(page.locator('.key-show code')).toHaveText(/^lnk_/)
  // the administrator's status page and "Your week" on the home page
  await page.goto('/status')
  await expect(page.locator('.stat').first()).toContainText('Disk free')
  await page.goto('/')
  await expect(page.locator('.week')).toContainText('Your week')
})

test('an administrator makes an account; the newcomer logs in on a phone and changes the password', async ({ page, browser }) => {
  await login(page, 'ana')
  await page.getByRole('link', { name: 'Accounts' }).click()
  await page.getByLabel('User name').fill('dani')
  await page.getByLabel('First name').fill('Dani')
  await page.getByLabel('Last name').fill('Souza')
  await page.getByLabel('Add to project').selectOption({ label: 'E2 · Browser test project' })
  await page.getByLabel('Role').selectOption('viewer')
  await page.getByRole('button', { name: 'Make the account' }).click()
  const message = await page.locator('.handover-text').textContent()
  const first = /First password: (\S+)/.exec(message!)![1]
  await expect(page.locator('table.accounts')).toContainText('E2 (viewer)')

  // Dani, on a phone
  const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, baseURL: 'http://localhost:5174' })
  await phone.addInitScript(SEEN)
  const p = await phone.newPage()
  await p.goto('/login')
  await p.getByLabel('User name').fill('dani')
  await p.getByLabel('Password').fill(first)
  await p.getByRole('button', { name: 'Log in' }).click()
  await expect(p.getByText('Browser test project')).toBeVisible()
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)   // nothing wider than the phone
  await p.locator('a.user').click()
  await p.getByLabel('Current password', { exact: true }).fill(first)
  await p.getByLabel('New password', { exact: true }).fill(`${PW}-dani`)
  await p.getByLabel('New password again', { exact: true }).fill(`${PW}-dani`)
  await p.getByRole('button', { name: 'Change password' }).click()
  await expect(p.getByText('Password changed.')).toBeVisible()
  await phone.close()
})

test('demo project, dashboard, quick jump, timer, feedback', async ({ page }) => {
  await login(page, 'bruno')
  await page.getByRole('button', { name: 'Try a demo project' }).click()
  await expect(page.getByRole('heading', { name: /Demo: methyl benzoate/ })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Dashboard' }).click()
  await expect(page.locator('.stat').filter({ hasText: 'Average yield' })).toContainText('78 %')
  // Ctrl+K: jump to the demo's sample by its code
  await page.keyboard.press('Control+k')
  const code = (await page.locator('.dashboard a.code').first().textContent())!.replace(/-\d+$/, '')   // DEMO or DEMO2…
  await page.getByLabel('Jump to').fill(`${code}-001-1`)
  await expect(page.locator('.jump-list li').first()).toContainText(`${code}-001-1`)
  await page.getByLabel('Jump to').press('Enter')
  await expect(page.getByRole('heading', { name: `${code}-001-1` })).toBeVisible()
  // the finished entry shows its timer as a record
  await page.getByRole('link', { name: `${code}-001`, exact: true }).first().click()
  await expect(page.locator('.timer-block')).toContainText('Reflux')
  await expect(page.locator('.timer-block')).toContainText('→')
  // feedback from the top bar
  await page.getByRole('button', { name: 'Feedback' }).click()
  await page.locator('.feedback-menu textarea').fill('The demo is helpful')
  await page.locator('.feedback-menu').getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.feedback-menu')).toContainText('Sent')
})

/** The current code of an authenticator app (TOTP, RFC 6238) for a base32 secret. */
async function totp(secret: string, offset = 0) {
  const { createHmac } = await import('node:crypto')
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const ch of secret.replace(/\s/g, '')) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g)!.map(b => parseInt(b, 2)))
  const step = Buffer.alloc(8)
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset))
  const h = createHmac('sha1', key).update(step).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

test('two-step login: set up with an authenticator code, then asked for one at login', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('User name').fill('dani')
  await page.getByLabel('Password').fill(`${PW}-dani`)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByText('Browser test project')).toBeVisible()
  await page.locator('a.user').click()
  await page.getByRole('button', { name: 'Set it up' }).click()
  const secret = (await page.locator('.twostep-setup code').textContent())!.replace(/\s/g, '')
  await page.locator('.twostep-setup input').fill(await totp(secret))
  await page.getByRole('button', { name: 'Turn on' }).click()
  await expect(page.locator('.recovery-codes')).toBeVisible()
  const recovery = (await page.locator('.recovery-codes').textContent())!.trim().split('\n')
  expect(recovery).toHaveLength(10)
  await page.getByRole('button', { name: 'Log out' }).click()

  await page.goto('/login')
  await page.getByLabel('User name').fill('dani')
  await page.getByLabel('Password').fill(`${PW}-dani`)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByLabel('Code from your authenticator app')).toBeVisible()
  await page.getByLabel('Code from your authenticator app').fill('000000')
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.getByText('Wrong or expired code.')).toBeVisible()
  await page.getByLabel('Code from your authenticator app').fill(recovery[0])
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.getByText('Browser test project')).toBeVisible()
})

test('characterisation, outcome, solution calculator, screening table', async ({ page }) => {
  await login(page, 'bruno')
  await page.getByText('Demo: methyl benzoate').first().click()
  await page.getByRole('button', { name: /^Samples/ }).click()
  await page.locator('table.list a.code').first().click()
  await expect(page.locator('.characterisation')).toContainText('Formula: C₈H₈O₂, monoisotopic mass 136.0524')
  await expect(page.locator('.characterisation')).toContainText('HPLC (254 nm): tR 9.60 min')

  // the demo entry: how it turned out, and a solution worked out in the text
  await page.locator('.crumbs a').nth(2).click()
  await page.locator('.outcome-select').selectOption('partly')
  await page.locator('.outcome-control select').nth(1).selectOption('low yield')
  const editor = page.locator('.sheet-section .tiptap').first()
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.getByRole('button', { name: '⚗ Solution' }).click()
  const sol = page.locator('.solution-block').last()
  await sol.getByLabel('Compound').fill('benzoic acid')
  await sol.getByLabel('M (g/mol)').fill('122.12')
  await sol.getByLabel('Concentration').fill('10')
  await sol.getByLabel('Volume').fill('25')
  await sol.getByLabel('Solvent').fill('MeCN')
  await sol.getByLabel('Solvent').press('Tab')
  await expect(sol.locator('.solution-result')).toContainText('weigh 30.53 mg')
  await expect(page.locator('.sheet-top .badge')).toContainText('Saved', { timeout: 20_000 })
  await page.goto('/search?q=outcome:partly')
  await expect(page.locator('main')).toContainText('-001')

  // a screening table with the demo entry in one cell; "Run" makes the next entry
  await page.goBack()
  await page.locator('.crumbs a').nth(1).click()
  await page.getByRole('button', { name: 'Screening' }).click()
  await page.getByRole('button', { name: '+ New screening table' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Acid × alcohol')
  await page.locator('.screen-axes').nth(0).locator('input').nth(1).fill('H2SO4, TsOH')
  await page.locator('.screen-axes').nth(1).locator('input').nth(0).fill('solvent')
  await page.locator('.screen-axes').nth(1).locator('input').nth(1).fill('MeOH, EtOH')
  await page.locator('.screen-axes').nth(2).locator('select').nth(1).selectOption({ index: 2 })
  await page.getByRole('button', { name: 'Make the table' }).click()
  await expect(page.locator('.screen-grid')).toBeVisible()
  page.once('dialog', d => d.dismiss())
  await page.locator('.screen-grid tbody tr').nth(1).locator('td').nth(1).getByRole('button', { name: 'Run' }).click()
  await expect(page.locator('.screen-grid tbody tr').nth(1).locator('td').nth(1)).toContainText('-00')
})

test('checklist, calendar, route map, share link, status checks', async ({ page, browser }) => {
  await login(page, 'bruno')
  await page.getByText('Demo: methyl benzoate').first().click()
  await page.getByRole('button', { name: 'Route' }).click()
  await expect(page.locator('.route .row-actions')).toContainText('1 step, overall 78 %')

  // a checklist in the planned repeat: ticking a step records its time
  await page.getByRole('button', { name: /^Notebook/ }).click()
  await page.getByRole('link', { name: /Repeat at 5 g scale/ }).first().click()
  const editor = page.locator('.sheet-section .tiptap').first()
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: '☑ Checklist' }).click()
  await page.keyboard.type('Add the acid')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Start heating')
  await page.locator('ul[data-type="taskList"] li').first().locator('input[type=checkbox]').check()
  await expect(page.locator('ul[data-type="taskList"] li').first()).toHaveAttribute('data-when', /\d\d:\d\d/)
  await expect(page.locator('.sheet-top .badge')).toContainText('Saved', { timeout: 20_000 })

  // share it, read-only, and open the link with no login
  await page.getByRole('button', { name: '🔗 Share' }).click()
  await page.getByLabel('For whom (a note for you)').fill('Prof. Souza')
  await page.getByRole('button', { name: 'Make a link' }).click()
  const link = (await page.locator('.share-panel .key-show code').textContent())!
  const outside = await browser.newContext({ baseURL: 'http://localhost:5174' })
  const o = await outside.newPage()
  await o.goto(link.replace(/^https?:\/\/[^/]+/, ''))
  await expect(o.locator('.shared-title')).toContainText('Repeat at 5 g scale')
  await expect(o.locator('.shared-body')).toContainText('☑ Add the acid')
  await page.locator('.share-panel').getByRole('button', { name: 'Stop' }).click()
  await o.reload()
  await expect(o.getByText('has expired or was stopped')).toBeVisible()
  await outside.close()
  await page.locator('.share-panel').getByRole('button', { name: 'Close' }).click()

  // the calendar shows today's entries
  await page.getByRole('link', { name: 'Calendar' }).click()
  await page.locator('.cal-day.today').click()
  await expect(page.locator('main')).toContainText('Repeat at 5 g scale')
})

test("status: files unchanged, browser errors reported; what's new shown once", async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('User name').fill('ana')
  await page.getByLabel('Password').fill(PW)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.locator('.whats-new')).toContainText('NMR, calculations and figures for papers')
  await page.locator('.whats-new').getByRole('button', { name: 'Got it' }).click()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible()
  await expect(page.locator('.whats-new')).toHaveCount(0)
  await page.evaluate(() => setTimeout(() => { throw new Error('E2E test error') }))
  await page.getByRole('link', { name: 'Status' }).click()
  await page.getByRole('button', { name: 'Check all files now' }).click()
  await expect(page.getByText('✓ All files as stored')).toBeVisible({ timeout: 30_000 })
  await page.reload()
  await expect(page.locator('section').filter({ hasText: 'Errors in browsers' })).toContainText('E2E test error')
})

test('the guide opens on your category; the server level is for administrators', async ({ page }) => {
  await login(page, 'bruno')
  await page.getByRole('link', { name: 'Guide' }).click()
  await expect(page.getByRole('tab', { name: /^Graduate/, selected: true })).toBeVisible()      // accounts are Graduate unless set
  await expect(page.locator('.guide-lesson').first()).toContainText('Approve this entry')
  await expect(page.getByRole('tab', { name: 'The server' })).toHaveCount(0)
  await page.getByRole('tab', { name: /^Undergraduate/ }).click()
  await expect(page.locator('main')).toContainText('awaiting approval')
  await expect(page.locator('main')).not.toContainText('Send to the lab notebook')                // no access keys for them
  await page.getByRole('tab', { name: 'Project owner' }).click()
  await expect(page.locator('main')).toContainText('Members tab')
  await page.getByRole('button', { name: 'Log out' }).click()
  await login(page, 'ana')
  await page.goto('/guide')
  await expect(page.getByRole('tab', { name: /^Admin/, selected: true })).toBeVisible()
  const tabs = await page.getByRole('tab').allTextContents()
  expect(tabs.slice(0, 8).map(t => t.replace(' (you)', ''))).toEqual(['Admin', 'PI', 'Lab manager', 'Postdoc', 'Graduate', 'Technician', 'Undergraduate', 'Visitor'])
  await page.getByRole('tab', { name: 'The server' }).click()
  await expect(page.locator('main')).toContainText('docker compose build backend web')
})

test('thesis builder: entries into chapters, one Word file', async ({ page }) => {
  await login(page, 'bruno')
  await page.getByRole('button', { name: 'Try a demo project' }).click()
  await expect(page.getByText(/Demo: methyl benzoate/).first()).toBeVisible()
  await page.goto('/')
  await page.getByRole('link', { name: '🎓 Thesis' }).click()
  await page.getByLabel('Title', { exact: true }).fill('Esters for a thesis')
  const pick = page.getByLabel(/^Chapter of /).first()
  await pick.selectOption({ index: 1 })
  await expect(page.locator('.thesis-chapter ol li')).toHaveCount(1)
  await expect(page.locator('.thesis-chapter ol li .mono')).toHaveText('1.1')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '⤓ Word (.docx)' }).click()
  expect((await download).suggestedFilename()).toBe('Esters for a thesis.docx')
})

test('green metrics, done before, compare, family, HPLC method, SI, plan board, bench mode', async ({ page }) => {
  await login(page, 'bruno')
  await page.getByText('Demo: methyl benzoate').first().click()
  await page.getByRole('link', { name: /Fischer esterification of benzoic acid/ }).first().click()
  await expect(page.locator('.green')).toContainText('atom economy')
  // the screening test made a repeat of this reaction: the lab has done it before
  await expect(page.locator('.done-before')).toContainText('same reaction')
  await page.locator('.done-before a', { hasText: 'compare with this entry' }).first().click()
  await expect(page.locator('.compare-entries')).toContainText('Yield')
  await page.goBack()
  const entry = page.url()

  // a sample made from the demo sample, and an HPLC method on its run
  await page.getByRole('link', { name: /-001-1/ }).first().click()
  page.once('dialog', d => d.accept('Methyl benzoate, distilled'))
  await page.getByRole('button', { name: '＋ Sample made from this' }).click()
  await expect(page.locator('.family-tree')).toContainText('Methyl benzoate, distilled')
  await page.locator('.crumbs a').nth(1).click()
  await page.getByRole('button', { name: 'HPLC methods' }).click()
  await page.getByRole('button', { name: '＋ New HPLC method' }).click()
  await page.getByLabel('Name').last().fill('C18, 20 min gradient')
  await page.getByLabel('Column', { exact: true }).fill('C18 150 × 4.6 mm')
  await page.getByRole('button', { name: 'Add the method' }).click()
  await expect(page.locator('.method')).toContainText('C18 150 × 4.6 mm')

  // the SI of two entries as one Word file
  await page.getByRole('link', { name: '📑 SI' }).click()
  await page.locator('table input[type=checkbox]').first().check()
  await expect(page.locator('.si-order li')).toHaveCount(1)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '⤓ Word (.docx)' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.docx$/)

  // plan a card for today and start it
  await page.getByRole('link', { name: 'Plan' }).click()
  await page.locator('.plan-col.today .plan-add').click()
  await page.getByPlaceholder('What: Suzuki coupling, 5 g scale').fill('Ester at 10 g')
  await page.getByPlaceholder('The plan: amounts, conditions, what to check…').fill('Benzoic acid 12.2 g')
  await page.locator('.plan-card.new').getByRole('button', { name: 'Add' }).click()
  await page.locator('.plan-card', { hasText: 'Ester at 10 g' }).getByRole('button', { name: 'Start' }).click()
  await expect(page.locator('input.sheet-title')).toHaveValue('Ester at 10 g')
  await expect(page.locator('.sheet-section .tiptap').first()).toContainText('Benzoic acid 12.2 g')

  // bench mode: a quick note
  await page.goto(entry)
  await page.getByRole('link', { name: '📱 Bench' }).click()
  await page.locator('.bench-note').fill('Colour turned pale yellow')
  await page.getByRole('button', { name: /Add the note/ }).click()
  await expect(page.locator('.bench-note')).toHaveValue('')
  await page.getByRole('link', { name: '← full page' }).click()
  await expect(page.locator('.sheet-section .tiptap').first()).toContainText('Colour turned pale yellow')
})

test('library: an administrator adds an old procedure; a matching entry shows it', async ({ page }) => {
  await login(page, 'ana')
  await page.getByRole('link', { name: 'Library' }).click()
  await page.getByRole('button', { name: '＋ Add a document' }).click()
  await page.locator('.lib-add input[type=file]').setInputFiles({ name: 'old-esterification.txt', mimeType: 'text/plain',
    buffer: Buffer.from('2018 procedure. Fischer esterification of benzoic acid with methanol and sulfuric acid, reflux 4 h, 76 % yield.') })
  await page.getByLabel('Title').fill('Esterifications 2018')
  await page.getByRole('button', { name: 'Add to the library' }).click()
  await expect(page.locator('.library')).toContainText('Esterifications 2018')
  await page.getByPlaceholder(/Search the library/).fill('sulfuric')
  await page.getByRole('button', { name: 'Search' }).click()
  await expect(page.locator('.library li')).toHaveCount(1)
  // an entry about an esterification shows the 2018 procedure beside it
  await page.goto('/')
  await page.getByText('Browser test project').click()
  await page.getByRole('link', { name: 'E2E esterification' }).first().click()
  await expect(page.locator('.side-card', { hasText: "From the lab's library" })).toContainText('Esterifications 2018')
})

test('kinds of experiment: an assay entry has a results table, not a reaction; its project has an Assay tab', async ({ page }) => {
  await login(page, 'ana')
  await page.getByText('Browser test project').click()
  await page.getByLabel('Kind of experiment').selectOption({ label: '🧫 Assay' })
  await page.getByRole('button', { name: '＋ New entry for today' }).click()
  await expect(page.locator('h2.rule-title', { hasText: 'Results' })).toBeVisible()
  await expect(page.locator('h2.rule-title', { hasText: 'Structures and reaction' })).toHaveCount(0)
  await expect(page.locator('.tiptap h2', { hasText: 'Cells, targets and reagents' })).toBeVisible()
  await page.getByLabel('New Compound').fill('Ala-Bx')
  await page.getByLabel('New IC50').fill('12,5')
  await page.getByRole('button', { name: '＋ Add', exact: true }).click()
  await expect(page.locator('.results-table tbody tr').first()).toContainText('12.5')
  // the project's Data: a tab for it, with the row
  await page.locator('.crumbs').getByRole('link', { name: 'E2' }).click()
  await page.getByRole('button', { name: 'Data', exact: true }).click()
  await page.locator('.subtabs button', { hasText: 'Assay' }).click()
  await expect(page.locator('.results-table')).toContainText('Ala-Bx')
  await expect(page.getByRole('link', { name: '⤓ Export as CSV' })).toBeVisible()
})

test('data belongs to the entry: a fluorescence file dropped on a spectroscopy entry opens there', async ({ page }) => {
  await login(page, 'ana')
  await page.getByText('Browser test project').click()
  await page.getByLabel('Kind of experiment').selectOption({ label: '📈 Spectroscopy' })
  await page.getByRole('button', { name: '＋ New entry for today' }).click()
  const data = page.locator('section.entry-data')
  await expect(data.getByText('No data files yet: drop them above.')).toBeVisible()
  let rows = 'Wavelength (nm),Intensity\n'
  for (let x = 450; x < 650; x++) rows += `${x},${(100 * Math.exp(-(((x - 522) / 16) ** 2))).toFixed(3)}\n`
  await data.locator('input[type=file]').setInputFiles({ name: 'emission.csv', mimeType: 'text/csv', buffer: Buffer.from(rows) })
  await expect(data.locator('.file-card')).toContainText('Fluorescence')
  await expect(data.locator('.file-card')).toContainText('522')
  await expect(page).toHaveURL(/\?d=\d+/)
  await expect(data.locator('.entry-data-view')).toBeVisible()
})

test('a voltammogram in an electrochemistry entry fills its results; the kind has its own conditions', async ({ page }) => {
  await login(page, 'ana')
  await page.getByText('Browser test project').click()
  await page.getByLabel('Kind of experiment').selectOption({ label: '⚡ Electrochemistry' })
  await page.getByRole('button', { name: '＋ New entry for today' }).click()
  await expect(page.locator('.conditions')).toContainText('Working electrode')
  const e = [], i = []
  for (let k = 0; k < 2; k++) {
    for (let x = -0.2; x < 0.7; x += 0.002) { e.push(x); i.push(5e-6 * Math.exp(-(((x - 0.28) / 0.05) ** 2)) + 4e-7) }
    for (let x = 0.7; x > -0.2; x -= 0.002) { e.push(x); i.push(-5e-6 * Math.exp(-(((x - 0.22) / 0.05) ** 2)) - 4e-7) }
  }
  const text = 'Cyclic Voltammetry\nScan Rate (V/s) = 0.1\n\nPotential/V, Current/A\n' + e.map((x, k) => `${x.toFixed(3)}, ${i[k].toExponential(4)}`).join('\n')
  const data = page.locator('section.entry-data')
  await expect(data.getByText('No data files yet: drop them above.')).toBeVisible()
  await data.locator('input[type=file]').setInputFiles({ name: 'ferrocene.txt', mimeType: 'text/plain', buffer: Buffer.from(text) })
  await expect(data.locator('.file-card')).toContainText('E1/2 0.250 V')
  await expect(page.locator('.results-from-file')).toContainText('Scan rate 100')
  await page.locator('.results-from-file').getByRole('button', { name: '＋ Add to the results' }).click()
  await expect(page.locator('.results-table tbody tr').first()).toContainText('0.25')
})
