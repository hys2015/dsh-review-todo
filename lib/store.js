// Pure data model for the review TODO list: normalization, mutations, and the
// batch prompt text handed to the agent. No I/O lives here so node --test can
// exercise every rule without a running host.

export const STATUSES = Object.freeze(['open', 'sent', 'done'])

export const MAX_QUOTE = 20000
export const MAX_QUESTION = 4000
export const MAX_NOTE = 4000

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

/** Identity of the question group an item belongs to (mirrors the client). */
function archiveGroupKey(item) {
  const question = typeof item?.question === 'string' ? item.question.trim() : ''
  if (question === '') return 'item:' + String(item?.id ?? '')
  return 'q:' + String(item?.sessionId ?? '') + '\u0000' + question
}

export function isArchived(item) {
  return typeof item?.archivedAt === 'number' && Number.isFinite(item.archivedAt)
}

/**
 * Archive or restore every item sharing the group of `anchor`. A group is only
 * archived while all of its items are done; otherwise any archive mark is
 * cleared from all of them.
 */
function setGroupArchived(items, anchor, archived, now) {
  const key = archiveGroupKey(anchor)
  const members = items.filter((item) => archiveGroupKey(item) === key)
  if (members.length === 0) return items
  const shouldArchive = archived === true && members.every((item) => item.status === 'done')
  let changed = false
  const next = items.map((item) => {
    if (archiveGroupKey(item) !== key) return item
    if (shouldArchive) {
      if (isArchived(item)) return item
      changed = true
      return { ...item, archivedAt: now, updatedAt: now }
    }
    if (!isArchived(item)) return item
    changed = true
    return { ...item, archivedAt: null }
  })
  return changed ? next : items
}

/**
 * Bring persisted data in line with the archive rule (e.g. records completed
 * before archiving existed): all-done groups become archived, groups with an
 * unfinished record lose their archive mark. Bookkeeping does not bump updatedAt.
 */
export function reconcileArchive(items, now = Date.now()) {
  const list = Array.isArray(items) ? items : []
  const groups = new Map()
  for (const item of list) {
    const key = archiveGroupKey(item)
    const members = groups.get(key)
    if (members === undefined) groups.set(key, [item])
    else members.push(item)
  }
  const targets = new Map()
  let changed = false
  for (const [key, members] of groups) {
    const allDone = members.every((item) => item.status === 'done')
    if (allDone) {
      const existing = members.find((item) => isArchived(item))
      targets.set(key, existing === undefined ? now : existing.archivedAt)
      if (existing === undefined || members.some((item) => !isArchived(item))) changed = true
    } else {
      targets.set(key, null)
      if (members.some((item) => isArchived(item))) changed = true
    }
  }
  if (!changed) return { items: list, changed: false }
  const next = list.map((item) => {
    const target = targets.get(archiveGroupKey(item))
    if (target === null || target === undefined) {
      return isArchived(item) ? { ...item, archivedAt: null } : item
    }
    return item.archivedAt === target ? item : { ...item, archivedAt: target }
  })
  return { items: next, changed: true }
}

/** Normalize the persisted array, dropping anything that is not an item. */
export function normalizeItems(input) {
  if (!Array.isArray(input)) return []
  const items = []
  for (const raw of input) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue
    if (typeof raw.id !== 'string' || raw.id === '') continue
    items.push({
      id: raw.id,
      sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : '',
      sessionTitle: typeof raw.sessionTitle === 'string' ? raw.sessionTitle : '',
      workspaceTitle: typeof raw.workspaceTitle === 'string' ? raw.workspaceTitle : '',
      cwd: typeof raw.cwd === 'string' ? raw.cwd : '',
      question: typeof raw.question === 'string' ? raw.question : '',
      quote: typeof raw.quote === 'string' ? raw.quote : '',
      note: typeof raw.note === 'string' ? raw.note : '',
      status: STATUSES.includes(raw.status) ? raw.status : 'open',
      createdAt: finiteNumber(raw.createdAt),
      updatedAt: finiteNumber(raw.updatedAt),
      sentAt: finiteNumber(raw.sentAt),
      doneAt: finiteNumber(raw.doneAt),
      archivedAt: finiteNumber(raw.archivedAt),
    })
  }
  return items
}

/** Build a fresh open item from a capture request. */
export function createItem(input) {
  const now = finiteNumber(input.now) ?? Date.now()
  return {
    id: input.id,
    sessionId: text(input.sessionId, 200),
    sessionTitle: text(input.sessionTitle, 2000),
    workspaceTitle: text(input.workspaceTitle, 500),
    cwd: text(input.cwd, 2000),
    question: text(input.question, MAX_QUESTION),
    quote: text(input.quote, MAX_QUOTE),
    note: text(input.note, MAX_NOTE),
    status: 'open',
    createdAt: now,
    updatedAt: now,
    sentAt: null,
    doneAt: null,
    archivedAt: null,
  }
}

/**
 * Append an item unless the same quote from the same session is already
 * recorded — a double click or repeated selection should not create a twin.
 */
export function addItem(items, item) {
  const duplicate = items.find(
    (existing) => existing.sessionId === item.sessionId && existing.quote === item.quote,
  )
  if (duplicate !== undefined) return { items, item: duplicate, duplicate: true }
  // A fresh pending record under an archived question reopens that group.
  const key = archiveGroupKey(item)
  const restored = items.map((existing) =>
    archiveGroupKey(existing) === key && isArchived(existing) ? { ...existing, archivedAt: null } : existing)
  return { items: [...restored, item], item, duplicate: false }
}

/**
 * Patch one item. Only note / question / status are editable; transitions
 * stamp sentAt (when handed to the agent) and doneAt (when finished), and
 * reopening clears both stamps. When every item of a question group becomes
 * done the whole group is archived; reopening one item unarchives it again.
 */
export function updateItem(items, id, patch, now = Date.now()) {
  const index = items.findIndex((item) => item.id === id)
  if (index === -1) return { items, updated: null }
  const current = items[index]
  const next = { ...current, updatedAt: now }
  if (typeof patch?.note === 'string') next.note = text(patch.note, MAX_NOTE)
  if (typeof patch?.question === 'string') next.question = text(patch.question, MAX_QUESTION)
  const statusChanged = typeof patch?.status === 'string' && STATUSES.includes(patch.status) && patch.status !== current.status
  if (statusChanged) {
    next.status = patch.status
    if (patch.status === 'sent') {
      next.sentAt = now
      next.doneAt = null
    } else if (patch.status === 'done') {
      next.doneAt = now
    } else {
      next.sentAt = null
      next.doneAt = null
    }
  }
  let result = items.slice()
  result[index] = next
  if (statusChanged) result = setGroupArchived(result, result[index], true, now)
  return { items: result, updated: result[index] }
}

export function removeItem(items, id, now = Date.now()) {
  const index = items.findIndex((item) => item.id === id)
  if (index === -1) return { items, removed: false }
  const removed = items[index]
  const remaining = items.filter((item) => item.id !== id)
  // Removing the last unfinished record leaves an all-done group, which is archived.
  return { items: setGroupArchived(remaining, removed, true, now), removed: true }
}

function questionOf(item) {
  return item.question !== '' ? item.question : '（未记录）'
}

function noteOf(item, zh, includeQuestion = true) {
  if (item.note !== '') return item.note
  if (zh) {
    return includeQuestion
      ? '（未备注，请结合引用内容和我的提问判断要改什么）'
      : '（未备注，请结合引用内容判断要改什么）'
  }
  return includeQuestion
    ? '(no note; infer the fix from the quote and my question)'
    : '(no note; infer the fix from the quote)'
}

/**
 * The single message sent to the agent for a batch: numbered items with the
 * quoted answer and the requested change, plus the original question unless
 * the caller turns it off.
 */
export function buildPrompt(items, locale = 'zh', includeQuestion = true) {
  const zh = !String(locale ?? '').toLowerCase().startsWith('en')
  const withQuestion = includeQuestion !== false
  const lines = []
  const quoteText = (item, cn) => (item.quote !== '' ? item.quote : (cn ? '（无）' : '(none)'))
  if (zh) {
    lines.push(`我在复核时记了下面 ${items.length} 条待处理事项，请一起处理：`)
    lines.push('')
    items.forEach((item, index) => {
      if (withQuestion) {
        lines.push(`${index + 1}. 我的提问：${questionOf(item)}`)
        lines.push(`   回答引用：${quoteText(item, true)}`)
      } else {
        lines.push(`${index + 1}. 回答引用：${quoteText(item, true)}`)
      }
      lines.push(`   要改的：${noteOf(item, true, withQuestion)}`)
      lines.push('')
    })
    lines.push('请逐条处理并简要说明每条的改动，编号与上面一致；改动要落到代码或文件里，而不只是解释。做完后告诉我哪些编号已经完成。')
  } else {
    lines.push(`I noted ${items.length} follow-up items during review. Please handle them together:`)
    lines.push('')
    items.forEach((item, index) => {
      if (withQuestion) {
        lines.push(`${index + 1}. My question: ${questionOf(item)}`)
        lines.push(`   Quoted answer: ${quoteText(item, false)}`)
      } else {
        lines.push(`${index + 1}. Quoted answer: ${quoteText(item, false)}`)
      }
      lines.push(`   To change: ${noteOf(item, false, withQuestion)}`)
      lines.push('')
    })
    lines.push('Handle each item and briefly describe what changed, keeping the numbering above. Make the changes in code or files, not just an explanation. Tell me which numbers are done when finished.')
  }
  return lines.join('\n')
}

function summaryNoteOf(item, zh) {
  if (item.note !== '') return item.note
  return zh ? '（未备注）' : '(no note)'
}

/**
 * Prompt for summarizing a selection of archived items in the main
 * conversation: numbered records with their question, quoted answer and note,
 * asking the model for a concise summary without changing any code.
 */
export function buildSummaryPrompt(items, locale = 'zh', includeQuestion = true) {
  const zh = !String(locale ?? '').toLowerCase().startsWith('en')
  const withQuestion = includeQuestion !== false
  const lines = []
  const quoteText = (item, cn) => (item.quote !== '' ? item.quote : (cn ? '（无）' : '(none)'))
  if (zh) {
    lines.push(`我在复核时已经完成了下面 ${items.length} 条事项，请把它们汇总成一份简要总结（按提问归并，说明每项的结论或改动，并指出值得注意的地方）：`)
    lines.push('')
    items.forEach((item, index) => {
      if (withQuestion) {
        lines.push(`${index + 1}. 我的提问：${questionOf(item)}`)
        lines.push(`   回答引用：${quoteText(item, true)}`)
      } else {
        lines.push(`${index + 1}. 回答引用：${quoteText(item, true)}`)
      }
      lines.push(`   要改的：${summaryNoteOf(item, true)}`)
      lines.push('')
    })
    lines.push('请用简洁的分点总结，编号与上面一致，不要遗漏任何一条；只做汇总，不需要修改代码。')
  } else {
    lines.push(`I finished the ${items.length} review items below. Please summarize them briefly (group by question, describe the outcome or change for each, and note anything worth attention):`)
    lines.push('')
    items.forEach((item, index) => {
      if (withQuestion) {
        lines.push(`${index + 1}. My question: ${questionOf(item)}`)
        lines.push(`   Quoted answer: ${quoteText(item, false)}`)
      } else {
        lines.push(`${index + 1}. Quoted answer: ${quoteText(item, false)}`)
      }
      lines.push(`   To change: ${summaryNoteOf(item, false)}`)
      lines.push('')
    })
    lines.push('Summarize in concise bullet points with the same numbering, without omitting any item. Only summarize; do not change code.')
  }
  return lines.join('\n')
}

/** Ordering used by the sidebar: open, then sent, then done, archived last. */
export function sortItems(items) {
  const rank = { open: 0, sent: 1, done: 2 }
  return items.slice().sort((a, b) => {
    const archivedDelta = (isArchived(a) ? 1 : 0) - (isArchived(b) ? 1 : 0)
    if (archivedDelta !== 0) return archivedDelta
    const delta = (rank[a.status] ?? 3) - (rank[b.status] ?? 3)
    if (delta !== 0) return delta
    return (a.createdAt ?? 0) - (b.createdAt ?? 0)
  })
}
