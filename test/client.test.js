// Drives the browser half without a browser: evaluate client.js against a stub
// ModuleLoader, then exercise the exported pure helpers and the slot wiring.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'client.js'), 'utf8')

function loadClient() {
  let loaded = null
  const storage = new Map()
  const localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => { storage.set(key, String(value)) },
    removeItem: (key) => { storage.delete(key) },
  }
  const context = {
    window: {
      __ModuleLoader__: { load: (definition) => { loaded = definition } },
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      requestAnimationFrame: (fn) => fn(),
      cancelAnimationFrame: () => {},
      getSelection: () => null,
      innerWidth: 0,
      innerHeight: 0,
    },
    document: {
      hidden: false,
      createElement: () => ({ setAttribute: () => {}, appendChild: () => {}, classList: { add: () => {} } }),
      head: { appendChild: () => {} },
      body: { appendChild: () => {} },
      querySelector: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }),
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Event,
    localStorage,
  }
  context.window.localStorage = localStorage
  vm.runInNewContext(source, context, { filename: 'client.js' })
  assert.ok(loaded !== null, 'client.js must register itself with the ModuleLoader')
  const react = {
    createElement: () => null,
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: () => ({ current: null }),
    useLayoutEffect: () => {},
  }
  const module = loaded.factory((name) => {
    if (name === 'react') return react
    throw new Error('unexpected module: ' + name)
  })
  return { loaded, module, localStorage }
}

function makeItem(patch = {}) {
  return {
    id: 'rt_' + Math.random().toString(36).slice(2),
    sessionId: 's1',
    sessionTitle: '会话 A',
    workspaceTitle: '项目 A',
    cwd: 'C:\\proj-a',
    question: '问题',
    quote: '回答引用',
    note: '',
    status: 'open',
    createdAt: 1000,
    updatedAt: 1000,
    sentAt: null,
    doneAt: null,
    ...patch,
  }
}

test('the client registers itself under the package name', () => {
  const { loaded } = loadClient()
  assert.equal(loaded.id, 'dsh-review-todo')
  assert.equal(typeof loaded.factory, 'function')
})

test('apply registers the selection action and the right-sidebar tab', () => {
  const { module } = loadClient()
  assert.deepEqual([...module.inject], ['slots', 'sidebarRightTabs'])
  const slots = []
  const tabs = []
  const ctx = {
    effect: (fn) => fn(),
    get: () => null,
    slots: {
      inject: (key, callback) => callback(),
      register: (options, component) => {
        slots.push({ options, component })
        return () => {}
      },
    },
    sidebarRightTabs: {
      register: (options) => {
        tabs.push(options)
        return () => {}
      },
    },
  }
  module.apply(ctx)
  assert.equal(tabs.length, 1)
  assert.equal(tabs[0].id, module.__test__.TAB_TYPE_ID)
  assert.equal(tabs[0].kind, module.__test__.TAB_KIND)
  assert.equal(tabs[0].priority, 'extension')

  const selection = slots.find((entry) => entry.options.name === 'conversation.chat.selection-actions')
  assert.ok(selection, 'selection action must be registered')
  assert.equal(selection.options.id, 'review-todo')
  const tab = slots.find((entry) => entry.options.name === 'sidebar.right.pane.tab')
  assert.ok(tab, 'sidebar pane tab body must be registered')
  assert.equal(tab.options.key, module.__test__.TAB_TYPE_ID)
  const overlay = slots.find((entry) => entry.options.name === 'shell.overlay')
  assert.ok(overlay, 'DS Bot interface entry must be registered in shell.overlay')
  assert.equal(overlay.options.id, 'review-todo-entry')
})

test('filterItems filters by status, workspace scope and text', () => {
  const { module } = loadClient()
  const { filterItems } = module.__test__
  const items = [
    makeItem({ id: 'a', status: 'open', workspaceTitle: '项目 A', question: '锁的粒度' }),
    makeItem({ id: 'b', status: 'sent', workspaceTitle: '项目 A', quote: '把循环去掉' }),
    makeItem({ id: 'c', status: 'done', workspaceTitle: '项目 B', sessionId: 's2', question: '日志级别' }),
  ]
  assert.equal(filterItems(items, { status: 'all', search: '', onlyWorkspace: false }).length, 3)
  assert.deepEqual(filterItems(items, { status: 'open' }).map((i) => i.id), ['a'])
  assert.deepEqual(filterItems(items, { status: 'sent' }).map((i) => i.id), ['b'])
  assert.deepEqual(filterItems(items, {
    onlyWorkspace: true,
    workspaceTitle: '项目 A',
    sessionIds: ['s1'],
    sessionId: 's1',
  }).map((i) => i.id), ['a', 'b', 'c'].filter((id) => id !== 'c'))
  assert.deepEqual(filterItems(items, { search: '日志' }).map((i) => i.id), ['c'])
  assert.deepEqual(filterItems(items, { search: '把循环' }).map((i) => i.id), ['b'])
})

test('onlyWorkspace scope keeps items whose session belongs to the workspace', () => {
  const { module } = loadClient()
  const { filterItems } = module.__test__
  const items = [
    makeItem({ id: 'same-session', workspaceTitle: '', sessionId: 's2' }),
    makeItem({ id: 'other', workspaceTitle: '别处', sessionId: 's9' }),
  ]
  const result = filterItems(items, {
    onlyWorkspace: true,
    workspaceTitle: '项目 A',
    sessionIds: ['s2'],
    sessionId: 's1',
  })
  assert.deepEqual(result.map((i) => i.id), ['same-session'])
})

test('sortForDisplay puts open first, then sent, then done', () => {
  const { module } = loadClient()
  const { sortForDisplay } = module.__test__
  const items = [
    makeItem({ id: 'done', status: 'done', createdAt: 1 }),
    makeItem({ id: 'o2', status: 'open', createdAt: 20 }),
    makeItem({ id: 'sent', status: 'sent', createdAt: 10 }),
    makeItem({ id: 'o1', status: 'open', createdAt: 5 }),
  ]
  assert.deepEqual(sortForDisplay(items).map((i) => i.id), ['o1', 'o2', 'sent', 'done'])
})

test('countByStatus and workspaceLabel summarise items', () => {
  const { module } = loadClient()
  const { countByStatus, workspaceLabel } = module.__test__
  const counts = countByStatus([
    makeItem({ status: 'open' }),
    makeItem({ status: 'open' }),
    makeItem({ status: 'sent' }),
    makeItem({ status: 'done' }),
  ])
  assert.deepEqual({ ...counts }, { open: 2, sent: 1, done: 1, total: 4 })
  assert.equal(workspaceLabel({ workspaceTitle: '项目 A', cwd: 'C:\\a' }), '项目 A')
  assert.equal(workspaceLabel({ workspaceTitle: '', cwd: 'C:\\a' }), 'C:\\a')
  assert.equal(workspaceLabel({}), '未知工作区')
})

test('formatDateTime renders a compact local timestamp', () => {
  const { module } = loadClient()
  const { formatDateTime } = module.__test__
  assert.match(formatDateTime(Date.now()), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  assert.equal(formatDateTime(null), '')
  assert.equal(formatDateTime(NaN), '')
})

test('the drawer width stays inside its bounds', () => {
  const { module } = loadClient()
  const { clampDrawerWidth, DRAWER_MIN_WIDTH, DRAWER_MAX_WIDTH } = module.__test__
  assert.equal(clampDrawerWidth(100), DRAWER_MIN_WIDTH)
  assert.equal(clampDrawerWidth(5000), DRAWER_MAX_WIDTH)
  assert.equal(clampDrawerWidth(520), 520)
  assert.equal(clampDrawerWidth('not a number'), 420)
})

test('groupByQuestion merges records produced by the same question in one session', () => {
  const { module } = loadClient()
  const { groupByQuestion } = module.__test__
  const items = [
    makeItem({ id: 'a1', sessionId: 's1', question: '为什么加锁？' }),
    makeItem({ id: 'b1', sessionId: 's1', question: '这里要判空吗？' }),
    makeItem({ id: 'a2', sessionId: 's1', question: '  为什么加锁？  ' }),
    makeItem({ id: 'a3', sessionId: 's1', question: '为什么加锁？' }),
  ]
  const groups = groupByQuestion(items)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].question, '为什么加锁？')
  assert.deepEqual([...groups[0].items.map((i) => i.id)], ['a1', 'a2', 'a3'])
  assert.deepEqual([...groups[1].items.map((i) => i.id)], ['b1'])
})

test('groupByQuestion keeps the same question from different sessions apart', () => {
  const { module } = loadClient()
  const { groupByQuestion } = module.__test__
  const groups = groupByQuestion([
    makeItem({ id: 'x1', sessionId: 's1', question: '同一个问题' }),
    makeItem({ id: 'x2', sessionId: 's2', question: '同一个问题' }),
  ])
  assert.equal(groups.length, 2)
  assert.deepEqual([...groups.map((g) => [...g.items.map((i) => i.id)])], [['x1'], ['x2']])
})

test('groupByQuestion never merges records without a recorded question', () => {
  const { module } = loadClient()
  const { groupByQuestion } = module.__test__
  const groups = groupByQuestion([
    makeItem({ id: 'e1', sessionId: 's1', question: '' }),
    makeItem({ id: 'e2', sessionId: 's1', question: '   ' }),
  ])
  assert.equal(groups.length, 2)
  assert.deepEqual([...groups.map((g) => g.question)], ['', ''])
})

test('groupByQuestion keeps first-appearance order and tolerates bad input', () => {
  const { module } = loadClient()
  const { groupByQuestion } = module.__test__
  assert.equal(groupByQuestion(null).length, 0)
  assert.equal(groupByQuestion('nope').length, 0)
  const groups = groupByQuestion([
    makeItem({ id: 'q2-a', question: 'Q2' }),
    makeItem({ id: 'q1-a', question: 'Q1' }),
    makeItem({ id: 'q2-b', question: 'Q2' }),
  ])
  assert.deepEqual([...groups.map((g) => g.question)], ['Q2', 'Q1'])
  assert.deepEqual([...groups[0].items.map((i) => i.id)], ['q2-a', 'q2-b'])
})

test('groupMeta shows the source labels once per group', () => {
  const { module } = loadClient()
  const { groupMeta } = module.__test__
  const meta = groupMeta([
    makeItem({ workspaceTitle: '', cwd: '', sessionTitle: '' }),
    makeItem({ workspaceTitle: '项目 A', cwd: 'C:\\proj-a', sessionTitle: '会话 A' }),
    makeItem({ workspaceTitle: '项目 B', cwd: 'C:\\proj-b', sessionTitle: '会话 B' }),
  ])
  assert.equal(meta.workspace, '项目 A')
  assert.equal(meta.session, '会话 A')
  assert.deepEqual({ ...groupMeta([]) }, { workspace: '未知工作区', session: '' })
  assert.deepEqual({ ...groupMeta(null) }, { workspace: '未知工作区', session: '' })
  const byCwd = groupMeta([makeItem({ workspaceTitle: '', cwd: 'C:\\only-cwd', sessionTitle: '  ' })])
  assert.equal(byCwd.workspace, 'C:\\only-cwd')
  assert.equal(byCwd.session, '')
})

test('includeQuestion defaults to true and remembers the choice', () => {
  const { module, localStorage } = loadClient()
  const { readIncludeQuestion, writeIncludeQuestion, INCLUDE_QUESTION_KEY } = module.__test__
  assert.equal(readIncludeQuestion(), true)
  writeIncludeQuestion(false)
  assert.equal(localStorage.getItem(INCLUDE_QUESTION_KEY), '0')
  assert.equal(readIncludeQuestion(), false)
  writeIncludeQuestion(true)
  assert.equal(readIncludeQuestion(), true)
})

test('archived helpers and status-tab visibility', () => {
  const { module } = loadClient()
  const { isArchivedItem, groupIsArchived, visibleForStatus, sortForDisplay, SEGMENTS } = module.__test__
  assert.equal(isArchivedItem(makeItem()), false)
  assert.equal(isArchivedItem(makeItem({ archivedAt: 0 })), true)
  assert.equal(isArchivedItem(makeItem({ archivedAt: null })), false)
  assert.equal(groupIsArchived({ key: 'g', items: [makeItem({ archivedAt: 1 }), makeItem({ archivedAt: 2 })] }), true)
  assert.equal(groupIsArchived({ key: 'g', items: [makeItem({ archivedAt: 1 }), makeItem()] }), false)
  assert.equal(groupIsArchived(null), false)

  const open = makeItem({ id: 'open', status: 'open' })
  const done = makeItem({ id: 'done', status: 'done' })
  const archivedDone = makeItem({ id: 'arch', status: 'done', archivedAt: 99 })
  const items = [archivedDone, done, open]
  assert.deepEqual(visibleForStatus(items, 'all').map((i) => i.id), ['arch', 'done', 'open'])
  assert.deepEqual(visibleForStatus(items, 'done').map((i) => i.id), ['done'])
  assert.deepEqual(visibleForStatus(items, 'open').map((i) => i.id), ['open'])
  assert.deepEqual(visibleForStatus(items, 'sent'), [])
  assert.deepEqual(visibleForStatus(items, 'archived').map((i) => i.id), ['arch'])
  assert.ok(SEGMENTS.some(([key, label]) => key === 'archived' && label === '归档'))
  assert.deepEqual(sortForDisplay(items).map((i) => i.id), ['open', 'done', 'arch'])
})

test('canSelectItem allows open records everywhere and archived records only in archive view', () => {
  const { module } = loadClient()
  const { canSelectItem } = module.__test__
  assert.equal(canSelectItem(makeItem({ status: 'open' }), false), true)
  assert.equal(canSelectItem(makeItem({ status: 'sent' }), false), false)
  assert.equal(canSelectItem(makeItem({ status: 'done' }), false), false)
  assert.equal(canSelectItem(makeItem({ status: 'done', archivedAt: 10 }), false), false)
  assert.equal(canSelectItem(makeItem({ status: 'done', archivedAt: 10 }), true), true)
  assert.equal(canSelectItem(makeItem({ status: 'open' }), true), true)
  assert.equal(canSelectItem(null, true), false)
})
