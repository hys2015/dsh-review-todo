// Exercises the Host half through the real route handler with a fake Host:
// temp DSH_HOME, a captured prefix handler, a fake agent and fake session
// events. Verifies add (quote + question + workspace resolution), update,
// send (one prompt handed to agent.followup, items marked sent) and remove.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'

const home = await mkdtemp(join(tmpdir(), 'dsh-review-todo-host-'))
process.env.DSH_HOME = home
const hostModule = await import('../index.js')

const events = [
  { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '为什么这里要加锁？' }] } },
  { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '因为两个线程会同时写这个 map，所以要加锁。' }] } } },
]

const sentMessages = []

function makeHost() {
  let route = null
  const ctx = {
    effect: (fn) => fn(),
    inject: (services, callback) => callback(ctx),
    get: (name) => {
      if (name === 'webServer') {
        return {
          register: (options) => {
            route = options
            return () => { route = null }
          },
        }
      }
      if (name === 'connection') return { requestRejection: () => null }
      if (name === 'agents') {
        return {
          get: (sessionId) => sessionId === 's1' ? {
            session: {
              header: { title: '修复并发写', cwd: 'E:\\proj' },
              snapshotEvents: () => events,
            },
            followup: (message) => { sentMessages.push(message) },
          } : undefined,
        }
      }
      if (name === 'workspaceRegistry') {
        return { list: async () => [{ title: '演示项目', sessionIds: ['s1'], path: 'E:\\proj' }] }
      }
      return null
    },
  }
  hostModule.apply(ctx)
  assert.ok(route !== null, 'apply must register a prefix route')
  assert.equal(route.kind, 'prefix')
  assert.equal(route.path, '/dsh-review-todo')
  return route.handler
}

function call(handler, method, body) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter()
    req.method = 'POST'
    req.url = '/dsh-review-todo/' + method
    req.headers = {}
    req.destroy = () => {}
    let payload = ''
    const res = {
      writeHead: (status) => { res.status = status },
      end: (text) => {
        try {
          resolve({ status: res.status, body: JSON.parse(text) })
        } catch (error) {
          reject(error)
        }
      },
    }
    handler(req, res)
    setImmediate(() => {
      req.emit('data', Buffer.from(JSON.stringify(body ?? {})))
      req.emit('end')
    })
  })
}

test('the full add -> note -> send -> done flow works through the route', async () => {
  const handler = makeHost()

  const empty = await call(handler, 'list')
  assert.equal(empty.status, 200)
  assert.deepEqual(empty.body.items, [])

  const added = await call(handler, 'add', { sessionId: 's1', quote: '因为两个线程会同时写这个 map' })
  assert.equal(added.status, 200)
  assert.equal(added.body.duplicate, false)
  const item = added.body.item
  assert.equal(item.question, '为什么这里要加锁？')
  assert.equal(item.workspaceTitle, '演示项目')
  assert.equal(item.sessionTitle, '修复并发写')
  assert.equal(item.status, 'open')

  const dup = await call(handler, 'add', { sessionId: 's1', quote: '因为两个线程会同时写这个 map' })
  assert.equal(dup.body.duplicate, true)
  assert.equal(dup.body.item.id, item.id)

  const noted = await call(handler, 'update', { id: item.id, note: '改成用 sync.Mutex' })
  assert.equal(noted.status, 200)
  assert.equal(noted.body.item.note, '改成用 sync.Mutex')

  const sent = await call(handler, 'send', { sessionId: 's1', ids: [item.id] })
  assert.equal(sent.status, 200)
  assert.equal(sent.body.count, 1)
  assert.equal(sentMessages.length, 1)
  const text = sentMessages[0].content[0].text
  assert.match(text, /我的提问：为什么这里要加锁？/)
  assert.match(text, /回答引用：因为两个线程会同时写这个 map/)
  assert.match(text, /要改的：改成用 sync.Mutex/)
  assert.equal(sentMessages[0].source.kind, 'user')

  const afterSend = await call(handler, 'list')
  assert.equal(afterSend.body.items[0].status, 'sent')

  const done = await call(handler, 'update', { id: item.id, status: 'done' })
  assert.equal(done.body.item.status, 'done')
  assert.equal(typeof done.body.item.archivedAt, 'number')

  const reopened = await call(handler, 'update', { id: item.id, status: 'open' })
  assert.equal(reopened.body.item.status, 'open')
  assert.equal(reopened.body.item.archivedAt, null)
  const doneAgain = await call(handler, 'update', { id: item.id, status: 'done' })
  assert.equal(doneAgain.body.item.status, 'done')
  assert.equal(typeof doneAgain.body.item.archivedAt, 'number')

  const removed = await call(handler, 'remove', { id: item.id })
  assert.equal(removed.body.removed, true)
  const afterRemove = await call(handler, 'list')
  assert.equal(afterRemove.body.items.length, 0)
})

test('send refuses a session with no live agent', async () => {
  const handler = makeHost()
  const added = await call(handler, 'add', { sessionId: 's1', quote: '因为两个线程会同时写这个 map' })
  const result = await call(handler, 'send', { sessionId: 'not-live', ids: [added.body.item.id] })
  assert.equal(result.status, 409)
  assert.equal(result.body.error.code, 'session-not-live')
})

test('send can omit the original question when includeQuestion is false', async () => {
  const handler = makeHost()
  const added = await call(handler, 'add', { sessionId: 's1', quote: '因为两个线程会同时写这个 map' })
  assert.equal(added.status, 200)
  const before = sentMessages.length
  const sent = await call(handler, 'send', {
    sessionId: 's1',
    ids: [added.body.item.id],
    includeQuestion: false,
  })
  assert.equal(sent.status, 200)
  assert.equal(sent.body.count, 1)
  assert.equal(sentMessages.length, before + 1)
  const text = sentMessages[sentMessages.length - 1].content[0].text
  assert.doesNotMatch(text, /我的提问/)
  assert.match(text, /回答引用：因为两个线程会同时写这个 map/)
  assert.match(text, /要改的：/)

  const removed = await call(handler, 'remove', { id: added.body.item.id })
  assert.equal(removed.body.removed, true)
})

test('unknown routes and empty adds are rejected', async () => {
  const handler = makeHost()
  const unknown = await call(handler, 'nope')
  assert.equal(unknown.status, 404)
  const bad = await call(handler, 'add', { sessionId: 's1', quote: '' })
  assert.equal(bad.status, 400)
})

test('summarize sends archived items to the live session without changing their status', async () => {
  const handler = makeHost()
  const added = await call(handler, 'add', { sessionId: 's1', quote: '因为两个线程会同时写这个 map' })
  const id = added.body.item.id
  const before = sentMessages.length

  const early = await call(handler, 'summarize', { sessionId: 's1', ids: [id] })
  assert.equal(early.status, 400)
  assert.equal(early.body.error.code, 'no-items')
  assert.equal(sentMessages.length, before)

  await call(handler, 'update', { id, status: 'done' })
  const result = await call(handler, 'summarize', { sessionId: 's1', ids: [id] })
  assert.equal(result.status, 200)
  assert.equal(result.body.count, 1)
  assert.equal(sentMessages.length, before + 1)
  const text = sentMessages[sentMessages.length - 1].content[0].text
  assert.match(text, /已经完成了下面 1 条事项/)
  assert.match(text, /我的提问：为什么这里要加锁？/)
  assert.match(text, /回答引用：因为两个线程会同时写这个 map/)
  assert.match(text, /只做汇总，不需要修改代码/)
  assert.equal(sentMessages[sentMessages.length - 1].source.kind, 'user')

  const after = await call(handler, 'list')
  const item = after.body.items.find((entry) => entry.id === id)
  assert.equal(item.status, 'done')
  assert.equal(typeof item.archivedAt, 'number')

  const withoutQuestion = await call(handler, 'summarize', {
    sessionId: 's1',
    ids: [id],
    includeQuestion: false,
  })
  assert.equal(withoutQuestion.status, 200)
  const noQ = sentMessages[sentMessages.length - 1].content[0].text
  assert.doesNotMatch(noQ, /我的提问/)
  assert.match(noQ, /回答引用：因为两个线程会同时写这个 map/)

  await call(handler, 'remove', { id })
})

test('summarize refuses a session with no live agent', async () => {
  const handler = makeHost()
  const added = await call(handler, 'add', { sessionId: 's1', quote: '因为两个线程会同时写这个 map' })
  await call(handler, 'update', { id: added.body.item.id, status: 'done' })
  const result = await call(handler, 'summarize', { sessionId: 'not-live', ids: [added.body.item.id] })
  assert.equal(result.status, 409)
  assert.equal(result.body.error.code, 'session-not-live')
  await call(handler, 'remove', { id: added.body.item.id })
})

test('list archives legacy all-done groups on read', async () => {
  const handler = makeHost()
  const file = join(home, 'storages', 'dsh-review-todo', 'items.json')
  const legacy = [
    { id: 'lg1', sessionId: 's1', quote: 'q1', question: '旧问题', status: 'done', createdAt: 1, updatedAt: 1, sentAt: null, doneAt: 2, archivedAt: null },
    { id: 'lg2', sessionId: 's1', quote: 'q2', question: '旧问题', status: 'done', createdAt: 3, updatedAt: 3, sentAt: null, doneAt: 4, archivedAt: null },
  ]
  await writeFile(file, JSON.stringify({ items: legacy }), 'utf8')
  const listed = await call(handler, 'list')
  assert.equal(listed.status, 200)
  const archived = listed.body.items.filter((i) => i.id === 'lg1' || i.id === 'lg2')
  assert.equal(archived.length, 2)
  assert.ok(archived.every((i) => typeof i.archivedAt === 'number'))
  const stored = JSON.parse(await readFile(file, 'utf8'))
  assert.ok(stored.items.every((i) => typeof i.archivedAt === 'number'))
  await rm(file, { force: true })
})

test.after(async () => {
  await rm(home, { recursive: true, force: true })
})
