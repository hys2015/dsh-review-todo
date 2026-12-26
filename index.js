/**
 * dsh-review-todo — Host half.
 *
 * Stores review TODO items as one JSON document under the DSH home:
 *   $DSH_HOME/storages/dsh-review-todo/items.json
 *
 * Each item captures the quoted answer text, the user question that produced
 * that answer (resolved from the session's event log), the session title and
 * the workspace, plus a status: open -> sent -> done.
 *
 * The client talks to this half through same-origin JSON routes under
 * /dsh-review-todo (POST only, fenced by the Host's request rejection check):
 *   list, add, update, remove, send
 *
 * `send` builds one numbered prompt from the selected open items and hands it
 * to the session's agent via agent.followup(), then marks them sent.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import * as store from './lib/store.js'

export const name = 'dsh-review-todo'

const API_PREFIX = '/dsh-review-todo'
const BODY_LIMIT = 1024 * 1024
const MAX_QUESTION = store.MAX_QUESTION
const MAX_QUOTE = store.MAX_QUOTE

function dshHome() {
  return process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : path.join(os.homedir(), '.dsh')
}

function dataFile() {
  return path.join(dshHome(), 'storages', 'dsh-review-todo', 'items.json')
}

/** Resolve one Host service, tolerating both ctx.get(name) and ctx[name]. */
function serviceOf(ctx, serviceName) {
  try {
    if (ctx !== null && ctx !== undefined && typeof ctx.get === 'function') {
      const value = ctx.get(serviceName)
      if (value !== undefined && value !== null) return value
    }
  } catch {
    // Fall through to the property form.
  }
  try {
    const value = ctx === null || ctx === undefined ? undefined : ctx[serviceName]
    return value === undefined ? null : value
  } catch {
    return null
  }
}

async function readItems() {
  try {
    const parsed = JSON.parse(await fs.readFile(dataFile(), 'utf8'))
    const raw = Array.isArray(parsed) ? parsed : (parsed !== null && typeof parsed === 'object' && Array.isArray(parsed.items) ? parsed.items : [])
    return store.normalizeItems(raw)
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') return []
    // A corrupt or unreadable file is treated as empty rather than crashing the host;
    // the next mutation rewrites it atomically.
    return []
  }
}

async function writeItems(items) {
  const file = dataFile()
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  await fs.writeFile(tmp, JSON.stringify({ version: 1, items }, null, 2), 'utf8')
  await fs.rename(tmp, file)
}

/** Plain text of one user/message or assistant/message event. */
function messageTextOf(event) {
  const content = event?.type === 'user/message'
    ? event.data?.content
    : (event?.data?.message?.content ?? event?.data?.content)
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
      parts.push(block.text.trim())
    }
  }
  return parts.join(' ')
}

/**
 * Find the user prompt that produced the quoted answer: locate the assistant
 * message containing the quote, then walk back to the nearest real user
 * message (injected context and tool results are skipped).
 */
export function findPromptFor(events, quote) {
  if (!Array.isArray(events) || typeof quote !== 'string' || quote.trim() === '') return ''
  let hitIndex = -1
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i]
    if (event?.type !== 'assistant/message') continue
    const body = messageTextOf(event)
    if (body === '') continue
    if (body.includes(quote) || quote.includes(body)) {
      hitIndex = i
      break
    }
  }
  if (hitIndex === -1) hitIndex = events.length
  for (let i = hitIndex - 1; i >= 0; i -= 1) {
    const event = events[i]
    if (event?.type !== 'user/message') continue
    const sourceKind = event.data?.source?.kind
    if (typeof sourceKind === 'string' && sourceKind !== '' && sourceKind !== 'user') continue
    const body = messageTextOf(event)
    if (body !== '') return body.slice(0, MAX_QUESTION)
  }
  return ''
}

/**
 * Resolve session title, workspace title, cwd and the question behind a quote.
 * Client-supplied values are the starting point; Host services fill the gaps.
 */
export async function resolveSessionMeta(ctx, sessionId, quote, payload = {}) {
  let sessionTitle = typeof payload.sessionTitle === 'string' ? payload.sessionTitle.trim() : ''
  let workspaceTitle = typeof payload.workspaceTitle === 'string' ? payload.workspaceTitle.trim() : ''
  let question = typeof payload.question === 'string' ? payload.question.trim() : ''
  let cwd = typeof payload.cwd === 'string' ? payload.cwd.trim() : ''
  let events = null
  let session = null

  try {
    const agents = serviceOf(ctx, 'agents')
    const handle = agents !== null && typeof agents.get === 'function' ? agents.get(sessionId) : null
    session = handle?.session ?? null
    if (session) {
      events = typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : null
      if (typeof session.header?.title === 'string' && session.header.title.trim() !== '') {
        sessionTitle = session.header.title.trim()
      }
      if (cwd === '' && typeof session.header?.cwd === 'string' && session.header.cwd.trim() !== '') {
        cwd = session.header.cwd.trim()
      }
    }
  } catch {
    // No live agent; keep client values.
  }

  try {
    const sessions = serviceOf(ctx, 'sessions')
    const stored = sessions !== null && typeof sessions.get === 'function' ? sessions.get(sessionId) : null
    if (stored !== null && stored !== undefined) {
      if (session === null) session = stored
      if (typeof stored.header?.title === 'string' && stored.header.title.trim() !== '') {
        sessionTitle = stored.header.title.trim()
      }
      if (cwd === '' && typeof stored.header?.cwd === 'string' && stored.header.cwd.trim() !== '') {
        cwd = stored.header.cwd.trim()
      }
    }
    const titleService = serviceOf(ctx, 'sessionTitle')
    if (stored !== null && stored !== undefined && titleService !== null && typeof titleService.get === 'function') {
      const snap = titleService.get(stored)
      if (snap !== null && snap !== undefined && typeof snap.title === 'string' && snap.title.trim() !== '') {
        sessionTitle = snap.title.trim()
      }
    }
  } catch {
    // Continue with other resolvers.
  }

  try {
    const sessionQuery = serviceOf(ctx, 'sessionQuery')
    if (sessionQuery !== null && typeof sessionQuery.readTitleSnapshot === 'function') {
      const snap = await sessionQuery.readTitleSnapshot(sessionId)
      if (snap !== null && snap !== undefined && typeof snap.title === 'string' && snap.title.trim() !== '') {
        sessionTitle = snap.title.trim()
      }
    }
  } catch {
    // Continue with other resolvers.
  }

  try {
    const workingDirectory = serviceOf(ctx, 'workingDirectory')
    if (workingDirectory !== null && typeof workingDirectory.get === 'function' && session !== null) {
      const dir = workingDirectory.get(session)
      if (typeof dir === 'string' && dir.trim() !== '') cwd = dir.trim()
    }
  } catch {
    // Continue.
  }

  if (Array.isArray(events)) {
    const found = findPromptFor(events, quote)
    if (found !== '') question = found
  }

  try {
    const registry = serviceOf(ctx, 'workspaceRegistry')
    const list = registry !== null && typeof registry.list === 'function' ? await registry.list() : null
    if (Array.isArray(list)) {
      for (const workspace of list) {
        if (workspace !== null && typeof workspace === 'object' && Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(sessionId)) {
          if (typeof workspace.title === 'string' && workspace.title.trim() !== '') {
            workspaceTitle = workspace.title.trim()
          }
          if (cwd === '' && typeof workspace.path === 'string' && workspace.path.trim() !== '') {
            cwd = workspace.path.trim()
          }
          break
        }
      }
    }
  } catch {
    // Continue with client values.
  }

  return {
    sessionTitle,
    workspaceTitle,
    cwd,
    question: String(question).slice(0, MAX_QUESTION),
  }
}

/** Fill missing title / workspace / cwd on older items, once per session. */
async function hydrateItems(ctx, items) {
  let changed = false
  const cache = new Map()
  const next = []
  for (const item of items) {
    const needsMeta = item.sessionTitle === '' || item.workspaceTitle === '' || item.cwd === ''
    if (item.sessionId === '' || !needsMeta) {
      next.push(item)
      continue
    }
    let meta = cache.get(item.sessionId)
    if (meta === undefined) {
      meta = await resolveSessionMeta(ctx, item.sessionId, item.quote, {
        sessionTitle: item.sessionTitle,
        workspaceTitle: item.workspaceTitle,
        cwd: item.cwd,
        question: item.question,
      })
      cache.set(item.sessionId, meta)
    }
    const merged = {
      ...item,
      sessionTitle: item.sessionTitle !== '' ? item.sessionTitle : meta.sessionTitle,
      workspaceTitle: item.workspaceTitle !== '' ? item.workspaceTitle : meta.workspaceTitle,
      cwd: item.cwd !== '' ? item.cwd : meta.cwd,
      question: item.question !== '' ? item.question : meta.question,
    }
    if (
      merged.sessionTitle !== item.sessionTitle
      || merged.workspaceTitle !== item.workspaceTitle
      || merged.cwd !== item.cwd
      || merged.question !== item.question
    ) {
      changed = true
    }
    next.push(merged)
  }
  if (changed) await writeItems(next)
  return next
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(error)
      if (typeof req.destroy === 'function') req.destroy()
    }
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > BODY_LIMIT) {
        fail(Object.assign(new Error('request body is too large'), { status: 413, code: 'too-large' }))
        return
      }
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      const textBody = Buffer.concat(chunks).toString('utf8')
      if (textBody.trim() === '') {
        resolve({})
        return
      }
      try {
        const parsed = JSON.parse(textBody)
        resolve(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {})
      } catch {
        reject(Object.assign(new Error('invalid JSON body'), { status: 400, code: 'bad-json' }))
      }
    })
    req.on('error', () => {
      if (settled) return
      settled = true
      reject(Object.assign(new Error('the request body could not be read'), { status: 400, code: 'bad-request' }))
    })
  })
}

function writeJson(res, status, body) {
  try {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(body))
  } catch {
    // Connection already closed.
  }
}

function methodOf(req) {
  try {
    const pathname = new URL(req.url ?? '/', 'http://dsh.internal').pathname
    if (!pathname.startsWith(API_PREFIX + '/')) return ''
    return pathname.slice(API_PREFIX.length + 1)
  } catch {
    return ''
  }
}

/** One frozen user message accepted by the Agent inbox (same shape the host accepts). */
function userMessage(textBody) {
  return deepFreeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: textBody }],
    source: { kind: 'user' },
  })
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

async function handleRequest(ctx, req, res, mutate) {
  const connection = serviceOf(ctx, 'connection')
  if (connection !== null && typeof connection.requestRejection === 'function') {
    let rejection
    try {
      rejection = connection.requestRejection(req)
    } catch {
      rejection = true
    }
    if (rejection !== undefined && rejection !== null) {
      writeJson(res, 403, { ok: false, error: { code: 'forbidden', message: 'forbidden' } })
      return
    }
  }
  if (req.method !== 'POST') {
    writeJson(res, 405, { ok: false, error: { code: 'method-error', message: 'POST only' } })
    return
  }
  const method = methodOf(req)
  try {
    const payload = await readJsonBody(req)

    if (method === 'list') {
      const items = await mutate(async () => {
        const current = await readItems()
        const reconciled = store.reconcileArchive(current)
        if (reconciled.changed) await writeItems(reconciled.items)
        const hydrated = await hydrateItems(ctx, reconciled.items)
        // Hydration can fill in a missing question, which changes group membership.
        const settled = store.reconcileArchive(hydrated)
        if (settled.changed) await writeItems(settled.items)
        return settled.items
      })
      writeJson(res, 200, { ok: true, items: store.sortItems(items) })
      return
    }

    if (method === 'add') {
      const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : ''
      const quote = typeof payload.quote === 'string' ? payload.quote.trim().slice(0, MAX_QUOTE) : ''
      if (sessionId === '' || quote === '') {
        writeJson(res, 400, { ok: false, error: { code: 'bad-item', message: 'sessionId and quote are required' } })
        return
      }
      const meta = await resolveSessionMeta(ctx, sessionId, quote, payload)
      const item = store.createItem({
        id: 'rt_' + Date.now().toString(36) + '_' + randomUUID().slice(0, 8),
        now: Date.now(),
        sessionId,
        quote,
        note: payload.note,
        question: meta.question,
        sessionTitle: meta.sessionTitle,
        workspaceTitle: meta.workspaceTitle,
        cwd: meta.cwd,
      })
      const result = await mutate(async () => {
        const current = await readItems()
        const next = store.addItem(current, item)
        if (!next.duplicate) await writeItems(next.items)
        return next
      })
      writeJson(res, 200, { ok: true, item: result.item, duplicate: result.duplicate })
      return
    }

    if (method === 'update') {
      const id = typeof payload.id === 'string' ? payload.id : ''
      if (id === '') {
        writeJson(res, 400, { ok: false, error: { code: 'bad-id', message: 'id is required' } })
        return
      }
      const patch = {
        note: typeof payload.note === 'string' ? payload.note : undefined,
        question: typeof payload.question === 'string' ? payload.question : undefined,
        status: typeof payload.status === 'string' ? payload.status : undefined,
      }
      const result = await mutate(async () => {
        const current = await readItems()
        const next = store.updateItem(current, id, patch)
        if (next.updated !== null) await writeItems(next.items)
        return next
      })
      if (result.updated === null) {
        writeJson(res, 404, { ok: false, error: { code: 'not-found', message: 'item not found' } })
        return
      }
      writeJson(res, 200, { ok: true, item: result.updated })
      return
    }

    if (method === 'remove') {
      const id = typeof payload.id === 'string' ? payload.id : ''
      if (id === '') {
        writeJson(res, 400, { ok: false, error: { code: 'bad-id', message: 'id is required' } })
        return
      }
      const result = await mutate(async () => {
        const current = await readItems()
        const next = store.removeItem(current, id)
        if (next.removed) await writeItems(next.items)
        return next
      })
      writeJson(res, 200, { ok: true, removed: result.removed })
      return
    }

    if (method === 'send') {
      const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : ''
      const ids = Array.isArray(payload.ids) ? payload.ids.filter((id) => typeof id === 'string') : []
      if (sessionId === '' || ids.length === 0) {
        writeJson(res, 400, { ok: false, error: { code: 'bad-send', message: 'sessionId and ids are required' } })
        return
      }
      const agents = serviceOf(ctx, 'agents')
      const agent = agents !== null && typeof agents.get === 'function' ? agents.get(sessionId) : undefined
      if (agent === undefined || agent === null || typeof agent.followup !== 'function') {
        writeJson(res, 409, { ok: false, error: { code: 'session-not-live', message: '当前会话不在运行中，请先打开该会话再发送' } })
        return
      }
      const result = await mutate(async () => {
        const current = await readItems()
        const chosen = current.filter((item) => ids.includes(item.id) && item.status !== 'done')
        if (chosen.length === 0) return { empty: true }
        const promptText = store.buildPrompt(
          chosen,
          typeof payload.locale === 'string' ? payload.locale : 'zh',
          payload.includeQuestion !== false,
        )
        try {
          agent.followup(userMessage(promptText))
        } catch (error) {
          throw Object.assign(
            new Error('当前会话不在运行中，请先打开该会话再发送'),
            { status: 409, code: 'session-not-live', cause: error },
          )
        }
        const now = Date.now()
        let next = current
        for (const item of chosen) {
          next = store.updateItem(next, item.id, { status: 'sent' }, now).items
        }
        await writeItems(next)
        return { empty: false, count: chosen.length }
      })
      if (result.empty) {
        writeJson(res, 400, { ok: false, error: { code: 'no-items', message: '没有可发送的待处理事项' } })
        return
      }
      writeJson(res, 200, { ok: true, count: result.count })
      return
    }

    if (method === 'summarize') {
      const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : ''
      const ids = Array.isArray(payload.ids) ? payload.ids.filter((id) => typeof id === 'string') : []
      if (sessionId === '' || ids.length === 0) {
        writeJson(res, 400, { ok: false, error: { code: 'bad-summarize', message: 'sessionId and ids are required' } })
        return
      }
      const agents = serviceOf(ctx, 'agents')
      const agent = agents !== null && typeof agents.get === 'function' ? agents.get(sessionId) : undefined
      if (agent === undefined || agent === null || typeof agent.followup !== 'function') {
        writeJson(res, 409, { ok: false, error: { code: 'session-not-live', message: '当前会话不在运行中，请先打开该会话再发送' } })
        return
      }
      const result = await mutate(async () => {
        const current = await readItems()
        // Only archived records can be summarized; their status stays done/archived.
        const chosen = current.filter((item) => ids.includes(item.id) && store.isArchived(item))
        if (chosen.length === 0) return { empty: true }
        const promptText = store.buildSummaryPrompt(
          chosen,
          typeof payload.locale === 'string' ? payload.locale : 'zh',
          payload.includeQuestion !== false,
        )
        try {
          agent.followup(userMessage(promptText))
        } catch (error) {
          throw Object.assign(
            new Error('当前会话不在运行中，请先打开该会话再发送'),
            { status: 409, code: 'session-not-live', cause: error },
          )
        }
        return { empty: false, count: chosen.length }
      })
      if (result.empty) {
        writeJson(res, 400, { ok: false, error: { code: 'no-items', message: '没有可汇总的已归档事项' } })
        return
      }
      writeJson(res, 200, { ok: true, count: result.count })
      return
    }

    writeJson(res, 404, { ok: false, error: { code: 'not-found', message: 'unknown API method' } })
  } catch (error) {
    const status = typeof error?.status === 'number' ? error.status : 500
    const message = error instanceof Error ? error.message : String(error)
    writeJson(res, status, { ok: false, error: { code: error?.code ?? 'error', message } })
  }
}

/**
 * The Host half's single effect: a same-origin prefix route disposed with the
 * plugin. webServer may mount after this plugin, so wait for it via ctx.inject.
 */
export function apply(ctx) {
  if (ctx === null || ctx === undefined || typeof ctx.effect !== 'function') return
  let queue = Promise.resolve()
  const mutate = (task) => {
    const next = queue.then(task, task)
    queue = next.catch(() => {})
    return next
  }
  const handler = (req, res) => {
    void handleRequest(ctx, req, res, mutate)
  }
  let installed = false
  const install = (hostCtx) => {
    if (installed) return
    const webServer = serviceOf(hostCtx, 'webServer') ?? serviceOf(ctx, 'webServer')
    if (webServer === null || webServer === undefined || typeof webServer.register !== 'function') return
    hostCtx.effect(() => {
      let disposeRoute = () => {}
      try {
        disposeRoute = webServer.register({ kind: 'prefix', path: API_PREFIX, handler })
      } catch (error) {
        console.warn('[dsh-review-todo] route registration failed:', error)
        return () => {}
      }
      installed = true
      return () => {
        try {
          if (typeof disposeRoute === 'function') disposeRoute()
        } catch {
          // Host is already tearing routes down.
        }
      }
    }, 'dsh-review-todo: API')
  }
  if (typeof ctx.inject === 'function' && typeof ctx.get === 'function') {
    try {
      ctx.inject(['webServer'], install)
      return
    } catch {
      // Fall through to direct lookup.
    }
  }
  install(ctx)
}
