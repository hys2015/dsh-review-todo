import test from 'node:test'
import assert from 'node:assert/strict'
import * as store from '../lib/store.js'

test('normalizeItems keeps valid items, drops garbage and normalizes status', () => {
  const items = store.normalizeItems([
    null,
    'x',
    { id: 'a', quote: 'q', status: 'weird', createdAt: 5, sentAt: 'nope' },
    { id: '', quote: 'no id' },
  ])
  assert.equal(items.length, 1)
  assert.equal(items[0].id, 'a')
  assert.equal(items[0].status, 'open')
  assert.equal(items[0].createdAt, 5)
  assert.equal(items[0].sentAt, null)
})

test('normalizeItems returns [] for a non-array document', () => {
  assert.deepEqual(store.normalizeItems(null), [])
  assert.deepEqual(store.normalizeItems({ items: [] }), [])
})

test('createItem makes an open item and trims inputs', () => {
  const item = store.createItem({
    id: 'rt_1',
    now: 100,
    sessionId: ' s1 ',
    quote: '  quoted answer  ',
    question: '  why?  ',
    sessionTitle: ' session ',
    workspaceTitle: ' repo ',
    cwd: ' C:\\repo ',
    note: '  fix it ',
  })
  assert.equal(item.id, 'rt_1')
  assert.equal(item.status, 'open')
  assert.equal(item.createdAt, 100)
  assert.equal(item.quote, 'quoted answer')
  assert.equal(item.question, 'why?')
  assert.equal(item.workspaceTitle, 'repo')
  assert.equal(item.cwd, 'C:\\repo')
  assert.equal(item.note, 'fix it')
  assert.equal(item.sentAt, null)
  assert.equal(item.doneAt, null)
})

test('addItem appends a new item and dedups the same quote in the same session', () => {
  const first = store.createItem({ id: 'rt_1', now: 1, sessionId: 's1', quote: 'same' })
  const added = store.addItem([], first)
  assert.equal(added.duplicate, false)
  assert.equal(added.items.length, 1)

  const again = store.addItem(added.items, store.createItem({ id: 'rt_2', now: 2, sessionId: 's1', quote: 'same' }))
  assert.equal(again.duplicate, true)
  assert.equal(again.item.id, 'rt_1')
  assert.equal(again.items.length, 1)

  const otherSession = store.addItem(added.items, store.createItem({ id: 'rt_3', now: 3, sessionId: 's2', quote: 'same' }))
  assert.equal(otherSession.duplicate, false)
  assert.equal(otherSession.items.length, 2)
})

test('updateItem transitions open -> sent -> done -> open and stamps times', () => {
  const item = store.createItem({ id: 'rt_1', now: 1, sessionId: 's1', quote: 'q' })
  let items = [item]
  const sent = store.updateItem(items, 'rt_1', { status: 'sent' }, 10)
  assert.equal(sent.updated.status, 'sent')
  assert.equal(sent.updated.sentAt, 10)
  assert.equal(sent.updated.doneAt, null)
  items = sent.items

  const done = store.updateItem(items, 'rt_1', { status: 'done' }, 20)
  assert.equal(done.updated.status, 'done')
  assert.equal(done.updated.doneAt, 20)
  assert.equal(done.updated.sentAt, 10)
  items = done.items

  const reopened = store.updateItem(items, 'rt_1', { status: 'open' }, 30)
  assert.equal(reopened.updated.status, 'open')
  assert.equal(reopened.updated.sentAt, null)
  assert.equal(reopened.updated.doneAt, null)
})

test('updateItem edits the note and ignores unknown statuses', () => {
  const item = store.createItem({ id: 'rt_1', now: 1, sessionId: 's1', quote: 'q' })
  const edited = store.updateItem([item], 'rt_1', { note: '改成 X', status: 'bogus' }, 5)
  assert.equal(edited.updated.note, '改成 X')
  assert.equal(edited.updated.status, 'open')
  assert.equal(edited.updated.updatedAt, 5)
  assert.equal(store.updateItem([item], 'missing', { note: 'x' }).updated, null)
})

test('removeItem deletes by id and reports whether it existed', () => {
  const a = store.createItem({ id: 'a', now: 1, sessionId: 's', quote: 'qa' })
  const b = store.createItem({ id: 'b', now: 2, sessionId: 's', quote: 'qb' })
  const removed = store.removeItem([a, b], 'a')
  assert.equal(removed.removed, true)
  assert.deepEqual(removed.items.map((i) => i.id), ['b'])
  assert.equal(store.removeItem([a, b], 'zzz').removed, false)
})

test('completing every item of a question group auto-archives the whole group', () => {
  const a = store.createItem({ id: 'a', now: 1, sessionId: 's1', question: '为什么加锁？' })
  const b = store.createItem({ id: 'b', now: 2, sessionId: 's1', question: '为什么加锁？' })
  const c = store.createItem({ id: 'c', now: 3, sessionId: 's1', question: '另一个问题' })
  const afterA = store.updateItem([a, b, c], 'a', { status: 'done' }, 10)
  assert.equal(store.isArchived(afterA.updated), false)
  assert.equal(afterA.items.some(store.isArchived), false)

  const afterB = store.updateItem(afterA.items, 'b', { status: 'done' }, 20)
  const group = afterB.items.filter((i) => i.id === 'a' || i.id === 'b')
  assert.ok(group.every(store.isArchived))
  assert.ok(group.every((i) => i.archivedAt === 20))
  assert.equal(store.isArchived(afterB.items.find((i) => i.id === 'c')), false)

  const reopened = store.updateItem(afterB.items, 'a', { status: 'open' }, 30)
  assert.ok(reopened.items.every((i) => !store.isArchived(i)))
  assert.equal(reopened.updated.archivedAt, null)

  const again = store.updateItem(reopened.items, 'a', { status: 'done' }, 40)
  assert.ok(again.items.filter((i) => i.id === 'a' || i.id === 'b').every((i) => i.archivedAt === 40))
})

test('archive state is scoped to one session + question and adding revives it', () => {
  const a = store.createItem({ id: 'a', now: 1, sessionId: 's1', question: 'Q' })
  const b = store.createItem({ id: 'b', now: 2, sessionId: 's2', question: 'Q' })
  const afterA = store.updateItem([a, b], 'a', { status: 'done' }, 10)
  assert.equal(afterA.items.find((i) => i.id === 'a').archivedAt, 10)
  assert.equal(store.isArchived(afterA.items.find((i) => i.id === 'b')), false)

  const fresh = store.createItem({ id: 'c', now: 20, sessionId: 's1', question: 'Q', quote: 'new' })
  const added = store.addItem(afterA.items, fresh)
  assert.equal(added.duplicate, false)
  assert.ok(added.items.every((i) => !store.isArchived(i)))
  assert.equal(added.item.archivedAt, null)
})

test('removing the last unfinished record archives the remaining done group', () => {
  const done = store.createItem({ id: 'a', now: 1, sessionId: 's1', question: 'Q' })
  const open = store.createItem({ id: 'b', now: 2, sessionId: 's1', question: 'Q', quote: 'b' })
  const withDone = store.updateItem([done, open], 'a', { status: 'done' }, 10).items
  assert.equal(store.isArchived(withDone.find((i) => i.id === 'a')), false)
  const removed = store.removeItem(withDone, 'b', 20)
  assert.equal(removed.removed, true)
  assert.equal(removed.items.length, 1)
  assert.equal(removed.items[0].archivedAt, 20)
})

test('reconcileArchive brings legacy and stale records in line', () => {
  const base = (id, question, patch) => ({
    ...store.createItem({ id, now: 1, sessionId: 's1', quote: id, question }),
    ...patch,
  })
  const legacyA = base('a', 'Q', { status: 'done' })
  const legacyB = base('b', 'Q', { status: 'done' })
  const stale = base('c', 'R', { status: 'open', archivedAt: 5 })
  const legacy = store.reconcileArchive([legacyA, legacyB, stale], 100)
  assert.equal(legacy.changed, true)
  assert.equal(legacy.items.find((i) => i.id === 'a').archivedAt, 100)
  assert.equal(legacy.items.find((i) => i.id === 'b').archivedAt, 100)
  assert.equal(legacy.items.find((i) => i.id === 'c').archivedAt, null)

  const stable = store.reconcileArchive(legacy.items, 200)
  assert.equal(stable.changed, false)
  assert.equal(stable.items, legacy.items)

  const mixed = store.reconcileArchive([{ ...legacyA, archivedAt: 50 }, legacyB], 300)
  assert.equal(mixed.changed, true)
  assert.ok([...mixed.items].every((i) => i.archivedAt === 50))
})

test('normalizeItems keeps archivedAt and sortItems puts archived last', () => {
  const normalized = store.normalizeItems([{ id: 'a', archivedAt: 123 }, { id: 'b', archivedAt: 'bad' }])
  assert.equal(normalized[0].archivedAt, 123)
  assert.equal(normalized[1].archivedAt, null)
  const done = { id: 'done', status: 'done', createdAt: 1 }
  const archived = { ...done, id: 'arch', archivedAt: 5 }
  const open = { id: 'open', status: 'open', createdAt: 2 }
  const sent = { id: 'sent', status: 'sent', createdAt: 0 }
  assert.deepEqual(store.sortItems([archived, done, open, sent]).map((i) => i.id), ['open', 'sent', 'done', 'arch'])
})

test('buildPrompt numbers items with question, quote and note', () => {
  const items = [
    { question: '为什么加锁？', quote: '因为并发写', note: '换成队列', status: 'open' },
    { question: '', quote: '删掉死代码', note: '', status: 'open' },
  ]
  const prompt = store.buildPrompt(items)
  assert.match(prompt, /2 条待处理事项/)
  assert.match(prompt, /1\. 我的提问：为什么加锁？/)
  assert.match(prompt, /回答引用：因为并发写/)
  assert.match(prompt, /要改的：换成队列/)
  assert.match(prompt, /2\. 我的提问：（未记录）/)
  assert.match(prompt, /回答引用：删掉死代码/)
  assert.match(prompt, /未备注/)
  assert.match(prompt, /编号与上面一致/)
})

test('buildPrompt switches to English for an en locale', () => {
  const prompt = store.buildPrompt([{ question: 'why', quote: 'because', note: 'fix', status: 'open' }], 'en-US')
  assert.match(prompt, /I noted 1 follow-up items/)
  assert.match(prompt, /My question: why/)
})

test('buildPrompt can omit the original question', () => {
  const items = [
    { question: '为什么加锁？', quote: '因为并发写', note: '', status: 'open' },
    { question: '', quote: '', note: '补测试', status: 'open' },
  ]
  const zh = store.buildPrompt(items, 'zh', false)
  assert.doesNotMatch(zh, /我的提问/)
  assert.match(zh, /1\. 回答引用：因为并发写/)
  assert.doesNotMatch(zh, /我的提问判断/)
  assert.match(zh, /引用内容判断要改什么/)
  assert.match(zh, /2\. 回答引用：（无）/)
  assert.match(zh, /要改的：补测试/)
  assert.match(zh, /2 条待处理事项/)

  const en = store.buildPrompt(items, 'en-US', false)
  assert.doesNotMatch(en, /My question/)
  assert.match(en, /1\. Quoted answer: 因为并发写/)
  assert.match(en, /infer the fix from the quote\)/)
  assert.match(en, /2\. Quoted answer: \(none\)/)

  const fallback = store.buildPrompt(items, 'zh', true)
  assert.match(fallback, /我的提问：为什么加锁？/)
})

test('sortItems orders open, then sent, then done, oldest first inside each', () => {
  const items = [
    { id: 'd1', status: 'done', createdAt: 1 },
    { id: 's1', status: 'sent', createdAt: 3 },
    { id: 'o2', status: 'open', createdAt: 5 },
    { id: 'o1', status: 'open', createdAt: 2 },
  ]
  assert.deepEqual(store.sortItems(items).map((i) => i.id), ['o1', 'o2', 's1', 'd1'])
})

test('buildSummaryPrompt lists archived items and asks for a summary', () => {
  const items = [
    { question: '为什么加锁？', quote: '因为并发写', note: '改成队列', status: 'done', archivedAt: 10 },
    { question: '', quote: '', note: '', status: 'done', archivedAt: 11 },
  ]
  const prompt = store.buildSummaryPrompt(items)
  assert.match(prompt, /已经完成了下面 2 条事项/)
  assert.match(prompt, /1\. 我的提问：为什么加锁？/)
  assert.match(prompt, /回答引用：因为并发写/)
  assert.match(prompt, /要改的：改成队列/)
  assert.match(prompt, /2\. 我的提问：（未记录）/)
  assert.match(prompt, /要改的：（未备注）/)
  assert.match(prompt, /只做汇总，不需要修改代码/)
  assert.doesNotMatch(prompt, /请一起处理/)

  const noQuestion = store.buildSummaryPrompt(items, 'zh', false)
  assert.doesNotMatch(noQuestion, /我的提问/)
  assert.match(noQuestion, /1\. 回答引用：因为并发写/)
  assert.match(noQuestion, /2\. 回答引用：（无）/)

  const en = store.buildSummaryPrompt(items, 'en-US', false)
  assert.match(en, /I finished the 2 review items/)
  assert.doesNotMatch(en, /My question/)
  assert.match(en, /Quoted answer: 因为并发写/)
  assert.match(en, /\(no note\)/)
  assert.match(en, /do not change code/)
})
