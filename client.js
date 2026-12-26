// dsh-review-todo — Client half.
//
// Surfaces:
//   1. A selection action in the chat's native text-selection pill ("记入复核待办"),
//      and — inside the DS Bot interface, which draws its own toolbar — a capture
//      pill beside the selected text.
//   2. The review TODO panel: a DSH right-sidebar tab, plus a floating handle and
//      drawer in the DS Bot interface, where the right sidebar is DS Bot's own.
//
// The client only talks to its own Host prefix (/dsh-review-todo); the Host
// validates the request fence, persists the items and calls agent.followup().
//
// Panel zones: 标题栏 / 筛选 / 列表 / 底部操作栏. Each question group is one card:
// 组头（我的提问，两行截断）/ 合并的记录行（默认单行，点击一条才展开引用与备注）/
// 组底部来源（工作区、会话只显示一次）. Styling uses the host's theme tokens
// (--dsw-* first, --bt-* as fallback) so it follows DSH and DS Bot themes.
window.__ModuleLoader__.load({
  id: 'dsh-review-todo',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useMemo, useRef, useLayoutEffect } = React

    const API_PREFIX = '/dsh-review-todo'
    const TAB_KIND = 'dsh-review-todo:review'
    const TAB_TYPE_ID = TAB_KIND
    const EVENT_CHANGED = 'dsh-review-todo:changed'

    const STATUS_LABEL = { open: '待处理', sent: '已发送', done: '已完成' }
    const STATUS_RANK = { open: 0, sent: 1, done: 2 }
    const SEGMENTS = [['all', '全部'], ['open', '待处理'], ['sent', '已发送'], ['done', '已完成'], ['archived', '归档']]
    const DRAWER_WIDTH_KEY = 'dsh-review-todo:drawer-width'
    const INCLUDE_QUESTION_KEY = 'dsh-review-todo:include-question'
    const DRAWER_DEFAULT_WIDTH = 420
    const DRAWER_MIN_WIDTH = 300
    const DRAWER_MAX_WIDTH = 900

    function clampDrawerWidth(value) {
      const viewW = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1200
      const min = DRAWER_MIN_WIDTH
      const max = Math.max(min, Math.min(DRAWER_MAX_WIDTH, viewW - 80))
      const number = Number(value)
      if (!Number.isFinite(number)) return Math.min(DRAWER_DEFAULT_WIDTH, max)
      return Math.round(Math.min(max, Math.max(min, number)))
    }

    function readDrawerWidth() {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(DRAWER_WIDTH_KEY) : null
        return raw === null ? clampDrawerWidth(DRAWER_DEFAULT_WIDTH) : clampDrawerWidth(Number(raw))
      } catch {
        return clampDrawerWidth(DRAWER_DEFAULT_WIDTH)
      }
    }

    function readIncludeQuestion() {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(INCLUDE_QUESTION_KEY) : null
        return raw !== '0'
      } catch {
        return true
      }
    }

    function writeIncludeQuestion(value) {
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(INCLUDE_QUESTION_KEY, value ? '1' : '0')
      } catch {
        // Remembering the choice is best effort.
      }
    }

    let pluginCtx = null

    // --------------------------------------------------------------- helpers

    function emitChanged() {
      try {
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(new Event(EVENT_CHANGED))
        }
      } catch {
        // Listener trouble should not break the action.
      }
    }

    async function api(method, body) {
      const response = await fetch(API_PREFIX + '/' + method, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body === undefined ? {} : body),
      })
      let data = {}
      try {
        data = await response.json()
      } catch {
        data = {}
      }
      if (!response.ok || data.ok === false) {
        const message = data && data.error && data.error.message
          ? data.error.message
          : 'HTTP ' + response.status
        const error = new Error(message)
        error.code = data && data.error ? data.error.code : undefined
        throw error
      }
      return data
    }

    function showToast(message, kind) {
      try {
        const node = document.createElement('div')
        node.className = 'drt-root drt-toast' + (kind === 'error' ? ' drt-toast-error' : '')
        node.textContent = message
        document.body.appendChild(node)
        window.setTimeout(() => {
          try {
            node.classList.add('drt-toast-leave')
          } catch {
            // Ignore.
          }
          window.setTimeout(() => {
            try {
              if (node.parentNode) node.parentNode.removeChild(node)
            } catch {
              // Already removed.
            }
          }, 240)
        }, 2200)
      } catch {
        // Toast is cosmetic.
      }
    }

    function pad2(value) {
      return value < 10 ? '0' + value : String(value)
    }

    function formatDateTime(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
      try {
        const d = new Date(ms)
        return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
      } catch {
        return ''
      }
    }

    function workspaceLabel(item) {
      if (item && typeof item.workspaceTitle === 'string' && item.workspaceTitle.trim() !== '') return item.workspaceTitle.trim()
      if (item && typeof item.cwd === 'string' && item.cwd.trim() !== '') return item.cwd.trim()
      return '未知工作区'
    }

    /**
     * Source labels shown once per question group, not once per record.
     * The first recorded value wins; workspace falls back to "未知工作区".
     */
    function groupMeta(items) {
      const list = Array.isArray(items) ? items : []
      let workspace = ''
      let session = ''
      for (const item of list) {
        if (item === null || typeof item !== 'object') continue
        if (workspace === '') {
          const label = workspaceLabel(item)
          if (label !== '未知工作区') workspace = label
        }
        if (session === '' && typeof item.sessionTitle === 'string' && item.sessionTitle.trim() !== '') {
          session = item.sessionTitle.trim()
        }
      }
      return { workspace: workspace === '' ? '未知工作区' : workspace, session }
    }

    function countByStatus(items) {
      const counts = { open: 0, sent: 0, done: 0, total: 0 }
      for (const item of Array.isArray(items) ? items : []) {
        if (item === null || typeof item !== 'object') continue
        if (counts[item.status] !== undefined) counts[item.status] += 1
        counts.total += 1
      }
      return counts
    }

    function isArchivedItem(item) {
      return typeof item?.archivedAt === 'number' && Number.isFinite(item.archivedAt)
    }

    function groupIsArchived(group) {
      return Boolean(
        group
        && Array.isArray(group.items)
        && group.items.length > 0
        && group.items.every(isArchivedItem),
      )
    }

    /** Archived records are selectable only in the archive view; open ones are selectable as before. */
    function canSelectItem(item, allowArchived) {
      if (item === null || typeof item !== 'object') return false
      if (isArchivedItem(item)) return allowArchived === true
      return item.status === 'open'
    }

    function sortForDisplay(items) {
      return (Array.isArray(items) ? items : []).slice().sort((a, b) => {
        const archivedDelta = (isArchivedItem(a) ? 1 : 0) - (isArchivedItem(b) ? 1 : 0)
        if (archivedDelta !== 0) return archivedDelta
        const delta = (STATUS_RANK[a.status] ?? 3) - (STATUS_RANK[b.status] ?? 3)
        if (delta !== 0) return delta
        return (a.createdAt ?? 0) - (b.createdAt ?? 0)
      })
    }

    /**
     * Identity under which two items share one question block: same session and
     * the same non-empty question text. Items without a recorded question each
     * stand alone, so unrelated empty-question records are never merged.
     */
    function questionGroupKey(item) {
      const question = typeof item?.question === 'string' ? item.question.trim() : ''
      if (question === '') return 'item:' + String(item?.id ?? '')
      return 'q:' + String(item?.sessionId ?? '') + '\u0000' + question
    }

    /**
     * Merge consecutive-in-sort items produced by the same question into one
     * group. The outer order follows each group's first appearance in `items`,
     * so callers pass an already sorted list and keep its priority.
     */
    function groupByQuestion(items) {
      const groups = []
      const byKey = new Map()
      for (const item of Array.isArray(items) ? items : []) {
        if (item === null || typeof item !== 'object') continue
        const key = questionGroupKey(item)
        let group = byKey.get(key)
        if (group === undefined) {
          group = {
            key,
            question: typeof item.question === 'string' ? item.question.trim() : '',
            sessionId: typeof item.sessionId === 'string' ? item.sessionId : '',
            items: [],
          }
          byKey.set(key, group)
          groups.push(group)
        }
        group.items.push(item)
      }
      return groups
    }

    /**
     * Filter the list by status, workspace scope and a free-text query.
     * `onlyWorkspace` matches either the workspace title or a session that
     * belongs to the current workspace snapshot (or is the current session).
     */
    function filterItems(items, options) {
      const opts = options || {}
      const status = opts.status || 'all'
      const search = String(opts.search || '').trim().toLowerCase()
      const onlyWorkspace = opts.onlyWorkspace === true
      const workspaceTitle = typeof opts.workspaceTitle === 'string' ? opts.workspaceTitle.trim() : ''
      const sessionIds = Array.isArray(opts.sessionIds) ? opts.sessionIds : []
      const sessionId = typeof opts.sessionId === 'string' ? opts.sessionId : ''
      return (Array.isArray(items) ? items : []).filter((item) => {
        if (item === null || typeof item !== 'object') return false
        if (status !== 'all' && item.status !== status) return false
        if (onlyWorkspace && workspaceTitle !== '') {
          const sameWorkspace = typeof item.workspaceTitle === 'string' && item.workspaceTitle.trim() === workspaceTitle
          const sameSession = item.sessionId !== '' && (item.sessionId === sessionId || sessionIds.includes(item.sessionId))
          if (!sameWorkspace && !sameSession) return false
        }
        if (search !== '') {
          const haystack = [item.question, item.quote, item.note, item.sessionTitle, item.workspaceTitle, item.cwd]
            .filter((value) => typeof value === 'string')
            .join('\n')
            .toLowerCase()
          if (!haystack.includes(search)) return false
        }
        return true
      })
    }

    /**
     * Rows visible under a status tab. "全部" keeps archived groups; the other
     * tabs show live records only, so an archived group is hidden there.
     */
    function visibleForStatus(items, status) {
      const list = Array.isArray(items) ? items : []
      if (status === 'all') return list
      if (status === 'archived') return list.filter(isArchivedItem)
      return list.filter((item) => !isArchivedItem(item) && item.status === status)
    }

    function resolveSessionId(props) {
      if (props && typeof props.sessionId === 'string' && props.sessionId !== '') return props.sessionId
      try {
        const sessions = pluginCtx && typeof pluginCtx.get === 'function' ? pluginCtx.get('sessions') : null
        const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding() : null
        if (binding && binding.session && typeof binding.session.id === 'string') return binding.session.id
      } catch {
        // No current session hint.
      }
      return ''
    }

    // ------------------------------------------------------------------ icons
    // 20×20 stroke glyphs drawn on currentColor, matching the host's icon weight.

    function glyph(paths) {
      return function Glyph(props) {
        const size = props && typeof props.size === 'number' ? props.size : 14
        const extra = props && typeof props.className === 'string' && props.className !== '' ? ' ' + props.className : ''
        return h('svg', {
          className: 'drt-icon' + extra,
          width: size,
          height: size,
          viewBox: '0 0 20 20',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: false,
        }, paths.map((d, index) => h('path', { key: index, d })))
      }
    }

    const IconList = glyph(['M4 5.5h2M4 10h2M4 14.5h2', 'M9 5.5h7M9 10h7M9 14.5h7'])
    const IconRefresh = glyph(['M16.2 10a6.2 6.2 0 1 1-1.9-4.5', 'M16.4 3.4v3.4H13'])
    const IconClose = glyph(['M5.5 5.5l9 9M14.5 5.5l-9 9'])
    const IconSearch = glyph(['M9.2 15.2a6 6 0 1 0 0-12 6 6 0 0 0 0 12z', 'M13.7 13.7l3.3 3.3'])
    const IconCheck = glyph(['M4.5 10.5l3.6 3.6 7.4-8'])
    const IconUndo = glyph(['M6.5 9.5H12a3.5 3.5 0 0 1 0 7H9.5', 'M8.8 7.2L6.5 9.5l2.3 2.3'])
    const IconTrash = glyph(['M4.5 6h11', 'M8 6V4.4h4V6', 'M6.2 6l.6 9.6h6.4l.6-9.6', 'M8.6 9v4M11.4 9v4'])
    const IconSend = glyph(['M16.8 3.2L3.4 9.2l5.2 2 2 5.2 6.2-13.2z', 'M8.6 11.2l8.2-8'])
    const IconFolder = glyph(['M3.2 6.2h4.6l1.6 2h7.4v7.6H3.2z'])
    const IconClock = glyph(['M10 16.4a6.4 6.4 0 1 0 0-12.8 6.4 6.4 0 0 0 0 12.8z', 'M10 6.6V10l2.4 1.4'])
    const IconChat = glyph(['M4 4.6h12v8.6H9.4L6 16.4v-3.2H4z'])
    const IconLines = glyph(['M4 6h12M4 10h12M4 14h7'])
    const IconPencil = glyph(['M4 16l.9-3.6L13 4.3l2.7 2.7-8.1 8.1z', 'M11.4 5.9l2.7 2.7'])
    const IconInbox = glyph(['M3.5 11.5h3.6l1 2h3.8l1-2h3.6', 'M5 4.5h10l1.5 7v4H3.5v-4z'])
    const IconAlert = glyph(['M10 3.4l7 12.2H3z', 'M10 8v3.6M10 13.6v.1'])
    const IconChevron = glyph(['M5.5 8l4.5 4.5L14.5 8'])
    const IconArchive = glyph(['M3.2 4.6h13.6v3.2H3.2z', 'M4.6 7.8v7.6h10.8V7.8', 'M8 10.6h4'])

    // ---------------------------------------------------------- selection pill

    function CaptureSurface(props) {
      const { readText, clearSelection, dismiss } = props || {}
      const [busy, setBusy] = useState(false)
      const btnRef = useRef(null)

      useLayoutEffect(() => {
        const btn = btnRef.current
        if (!btn) return
        let frame = 0
        const compute = () => {
          try {
            const surface = btn.closest ? btn.closest('[data-text-interaction-surface]') : null
            const selection = typeof window !== 'undefined' && window.getSelection ? window.getSelection() : null
            if (!surface || !selection || selection.rangeCount === 0) {
              btn.style.visibility = 'hidden'
              return
            }
            const range = selection.getRangeAt(0)
            const selRect = range.getBoundingClientRect()
            if (!selRect || (selRect.width === 0 && selRect.height === 0)) {
              btn.style.visibility = 'hidden'
              return
            }
            const surfaceRect = surface.getBoundingClientRect()
            const root = surface.parentElement
            const rootRect = root ? root.getBoundingClientRect() : null
            const viewW = window.innerWidth || 0
            const viewH = window.innerHeight || 0
            const box = btn.getBoundingClientRect()
            const w = btn.offsetWidth || box.width || 120
            const h = btn.offsetHeight || box.height || 28
            const gap = 8
            let left = selRect.left + selRect.width / 2 - w / 2
            let top = selRect.bottom + gap
            let minLeft = 4
            let maxRight = viewW - 4
            if (rootRect) {
              minLeft = Math.max(minLeft, rootRect.left)
              maxRight = Math.min(maxRight, rootRect.right)
            }
            let maxBottom = viewH - 4
            try {
              const composer = document.querySelector('[data-composer-seat]')
              if (composer) {
                const composerRect = composer.getBoundingClientRect()
                if (composerRect.height > 0) maxBottom = Math.min(maxBottom, composerRect.top - 4)
              }
            } catch {
              // No composer bound.
            }
            left = Math.max(minLeft, Math.min(left, maxRight - w))
            top = Math.max(0, Math.min(top, maxBottom - h))
            const scaleX = surface.offsetWidth === 0 ? 1 : surfaceRect.width / surface.offsetWidth
            const scaleY = surface.offsetHeight === 0 ? 1 : surfaceRect.height / surface.offsetHeight
            btn.style.position = 'absolute'
            btn.style.left = (left - surfaceRect.left) / scaleX + 'px'
            btn.style.top = (top - surfaceRect.top) / scaleY + 'px'
            btn.style.visibility = 'visible'
          } catch {
            btn.style.visibility = 'hidden'
          }
        }
        compute()
        frame = window.requestAnimationFrame(() => {
          frame = 0
          compute()
        })
        const schedule = () => {
          if (frame) return
          frame = window.requestAnimationFrame(() => {
            frame = 0
            compute()
          })
        }
        document.addEventListener('scroll', schedule, true)
        window.addEventListener('resize', schedule)
        return () => {
          if (frame) window.cancelAnimationFrame(frame)
          document.removeEventListener('scroll', schedule, true)
          window.removeEventListener('resize', schedule)
        }
      }, [readText])

      const save = useCallback(async () => {
        const textBody = typeof readText === 'function' ? readText() : ''
        if (typeof textBody !== 'string' || textBody.trim() === '') return
        const sessionId = resolveSessionId(props)
        if (sessionId === '') {
          showToast('无法确定当前会话', 'error')
          return
        }
        setBusy(true)
        try {
          const data = await api('add', { sessionId, quote: textBody })
          showToast(data && data.duplicate ? '这条已经在复核待办里了' : '已记入复核待办')
          if (typeof clearSelection === 'function') clearSelection()
          if (typeof dismiss === 'function') dismiss()
          emitChanged()
        } catch (error) {
          showToast('保存失败：' + (error && error.message ? error.message : String(error)), 'error')
        } finally {
          setBusy(false)
        }
      }, [readText, clearSelection, dismiss, props])

      return h('button', {
        ref: btnRef,
        className: 'drt-root drt-float-btn drt-pill',
        type: 'button',
        title: '把这段回答引用和对应提问记入复核待办',
        disabled: busy,
        onPointerDown: (event) => event.preventDefault(),
        onClick: () => {
          void save()
        },
      }, [
        h(IconInbox, { key: 'icon', size: 13 }),
        h('span', { key: 'label' }, busy ? '保存中…' : '记入复核待办'),
      ])
    }

    // ----------------------------------------------------------- item editor

    function NoteInput({ item, onSave }) {
      const [value, setValue] = useState(typeof item.note === 'string' ? item.note : '')
      const [saved, setSaved] = useState(false)
      const timerRef = useRef(null)

      useEffect(() => {
        setValue(typeof item.note === 'string' ? item.note : '')
        setSaved(false)
      }, [item.id, item.note])

      useEffect(() => () => {
        if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      }, [])

      const commit = () => {
        const next = String(value ?? '')
        if (next.trim() === (item.note || '').trim()) return
        onSave(next)
        setSaved(true)
        if (timerRef.current !== null) window.clearTimeout(timerRef.current)
        timerRef.current = window.setTimeout(() => setSaved(false), 1600)
      }

      return h('div', { className: 'drt-note-wrap' }, [
        h('textarea', {
          key: 'field',
          className: 'drt-note',
          rows: 2,
          value,
          placeholder: '写清楚要 agent 怎么改，例如「把循环换成 map」「这里要判空」',
          'aria-label': '要改的备注',
          onChange: (event) => setValue(event.target.value),
          onBlur: commit,
        }),
        saved ? h('span', { key: 'saved', className: 'drt-note-saved' }, '已保存') : null,
      ])
    }

    /**
     * A question clamped to two lines by default. `overflows` is measured on
     * the clamped element (Chromium reports the full content height through
     * scrollHeight), so the toggle only appears when there is hidden text.
     */
    function ClampedQuestion({ text, empty }) {
      const [expanded, setExpanded] = useState(false)
      const [overflows, setOverflows] = useState(false)
      const textRef = useRef(null)

      useEffect(() => {
        setExpanded(false)
      }, [text])

      useLayoutEffect(() => {
        const el = textRef.current
        if (!el) return undefined
        const measure = () => {
          if (expanded) return
          try {
            setOverflows(el.scrollHeight > el.clientHeight + 1)
          } catch {
            // Measurement is best effort; keep the clamped state.
          }
        }
        measure()
        let observer = null
        if (typeof ResizeObserver === 'function') {
          observer = new ResizeObserver(measure)
          observer.observe(el)
        } else {
          window.addEventListener('resize', measure)
        }
        return () => {
          if (observer !== null) observer.disconnect()
          else window.removeEventListener('resize', measure)
        }
      }, [text, expanded])

      const showToggle = overflows || expanded
      return h('div', { className: 'drt-question-wrap' }, [
        h('div', {
          key: 'text',
          ref: textRef,
          className: 'drt-question'
            + (empty ? ' drt-text-empty' : '')
            + (empty || expanded ? '' : ' drt-question-clamped'),
          title: empty ? undefined : text,
        }, empty ? '（未记录）' : text),
        showToggle
          ? h('button', {
              key: 'toggle',
              type: 'button',
              className: 'drt-inline-link drt-question-toggle',
              'aria-expanded': expanded,
              onClick: (event) => {
                if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
                setExpanded(!expanded)
              },
              onKeyDown: (event) => {
                if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
              },
            }, expanded ? '收起' : '展开全文')
          : null,
      ])
    }

    function hasTextSelection() {
      try {
        const selection = typeof window !== 'undefined' && typeof window.getSelection === 'function'
          ? window.getSelection()
          : null
        return Boolean(selection && !selection.isCollapsed && selection.toString().trim() !== '')
      } catch {
        return false
      }
    }

    function QuestionGroup({
      group,
      activeItemId,
      selected,
      selectedArchived,
      allowArchivedSelection,
      archiving,
      leaving,
      onActivateItem,
      onToggle,
      onToggleArchivedGroup,
      onStatus,
      onNote,
      onRemove,
    }) {
      const count = group.items.length
      const selectedCount = group.items.filter((item) => selected.has(item.id) || selectedArchived.has(item.id)).length
      const meta = groupMeta(group.items)
      const archived = groupIsArchived(group)
      const archivedAt = archived ? group.items.find(isArchivedItem)?.archivedAt : null
      const archivedItems = group.items.filter(isArchivedItem)
      const allGroupSelected = archivedItems.length > 0 && archivedItems.every((item) => selectedArchived.has(item.id))
      const className = 'drt-group'
        + (archived ? ' drt-group-archived' : '')
        + (archiving ? ' drt-group-archiving' : '')
        + (leaving ? ' drt-group-leaving' : '')
      return h('section', { className }, [
        h('header', { key: 'head', className: 'drt-group-head' }, [
          h('div', { key: 'label', className: 'drt-block-label' }, [
            allowArchivedSelection && archivedItems.length > 0
              ? h('input', {
                  key: 'group-check',
                  type: 'checkbox',
                  className: 'drt-check drt-group-check',
                  checked: allGroupSelected,
                  'aria-label': allGroupSelected ? '取消选择本组归档' : '选择本组全部归档',
                  title: allGroupSelected ? '取消选择本组归档' : `选择本组全部 ${archivedItems.length} 条归档`,
                  onChange: () => onToggleArchivedGroup(archivedItems),
                })
              : null,
            h(IconChat, { key: 'icon', size: 12 }),
            h('span', { key: 'text' }, '我的提问'),
            h('span', { key: 'spacer', className: 'drt-spacer' }),
            selectedCount > 0
              ? h('span', { key: 'selected', className: 'drt-group-selected' }, `已选 ${selectedCount}`)
              : null,
            archived
              ? h('span', {
                  key: 'archived',
                  className: 'drt-archived-badge',
                  title: typeof archivedAt === 'number' && Number.isFinite(archivedAt)
                    ? `该提问下的任务已全部完成，自动归档于 ${formatDateTime(archivedAt)}`
                    : '该提问下的任务已全部完成，已自动归档',
                }, [
                  h(IconArchive, { key: 'icon', size: 11 }),
                  h('span', { key: 'text' }, '已归档'),
                ])
              : null,
            count > 1
              ? h('span', { key: 'count', className: 'drt-group-count' }, `${count} 条记录`)
              : null,
          ]),
          h(ClampedQuestion, {
            key: 'question-' + group.key,
            text: group.question,
            empty: group.question === '',
          }),
        ]),
        h('div', { key: 'records', className: 'drt-group-records' },
          group.items.map((item) => h(RecordRow, {
            key: item.id,
            item,
            active: item.id === activeItemId,
            selectable: canSelectItem(item, allowArchivedSelection),
            selected: selected.has(item.id) || selectedArchived.has(item.id),
            onActivate: onActivateItem,
            onToggle,
            onStatus,
            onNote,
            onRemove,
          }))),
        h('footer', { key: 'meta', className: 'drt-group-meta' }, [
          h('span', { key: 'workspace', className: 'drt-chip', title: meta.workspace }, [
            h(IconFolder, { key: 'icon', size: 12 }),
            h('span', { key: 'text' }, meta.workspace),
          ]),
          meta.session !== ''
            ? h('span', { key: 'session', className: 'drt-chip', title: meta.session }, [
                h(IconChat, { key: 'icon', size: 12 }),
                h('span', { key: 'text' }, meta.session),
              ])
            : null,
        ]),
      ])
    }

    /**
     * One record inside a question group. Collapsed it is a single line
     * (status, time, quote preview); clicking the line reveals the quote,
     * the "要改的" editor and the per-record actions — one row at a time.
     */
    function RecordRow({ item, active, selectable, selected, onActivate, onToggle, onStatus, onNote, onRemove }) {
      const [expanded, setExpanded] = useState(false)
      const [confirmRemove, setConfirmRemove] = useState(false)

      useEffect(() => {
        if (!active) {
          setExpanded(false)
          setConfirmRemove(false)
        }
      }, [active])

      useEffect(() => {
        if (!confirmRemove) return undefined
        const timer = window.setTimeout(() => setConfirmRemove(false), 4000)
        return () => window.clearTimeout(timer)
      }, [confirmRemove])

      const stop = (event) => {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
      }

      const quote = typeof item.quote === 'string' ? item.quote : ''
      const noteText = typeof item.note === 'string' ? item.note : ''
      const archivedRow = isArchivedItem(item)
      const long = quote.length > 360
      const shownQuote = long && !expanded ? quote.slice(0, 360) + '…' : quote
      const snippet = (quote !== '' ? quote : '（无引用）').replace(/\s+/g, ' ').trim()
      const status = item.status || 'open'
      const hoverTitle = [
        active ? '点击收起操作' : '点击展开操作',
        quote,
        noteText !== '' ? '要改的：' + noteText : '',
      ].filter((part) => part !== '').join('\n\n')

      return h('article', {
        className: 'drt-record drt-record-' + status
          + (active ? ' drt-record-active' : '')
          + (selected ? ' drt-record-selected' : ''),
        'data-status': status,
      }, [
        h('div', {
          key: 'row',
          className: 'drt-record-row',
          role: 'button',
          tabIndex: 0,
          'aria-expanded': active,
          title: hoverTitle,
          onClick: () => {
            // Selecting text inside the row should not toggle it.
            if (hasTextSelection()) return
            onActivate(item.id)
          },
          onKeyDown: (event) => {
            if (event.target !== event.currentTarget) return
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onActivate(item.id)
            }
          },
        }, [
          active && selectable
            ? h('input', {
                key: 'check',
                type: 'checkbox',
                className: 'drt-check',
                checked: selected === true,
                'aria-label': archivedRow ? '选中后汇总' : '选中后一起发送',
                title: archivedRow ? '选中后汇总' : '选中后一起发送',
                onClick: stop,
                onChange: () => onToggle(item.id),
              })
            : null,
          h('span', { key: 'status', className: 'drt-status drt-status-' + status }, [
            h('span', { key: 'dot', className: 'drt-status-dot' }),
            STATUS_LABEL[status] || status,
          ]),
          h('span', { key: 'time', className: 'drt-record-time' }, [
            h(IconClock, { key: 'icon', size: 12 }),
            formatDateTime(item.createdAt),
          ]),
          active
            ? null
            : h('span', { key: 'snippet', className: 'drt-record-snippet' }, snippet),
          h('span', { key: 'spacer', className: 'drt-spacer' }),
          !active && noteText !== ''
            ? h('span', { key: 'note-flag', className: 'drt-record-note-flag', title: '已填写要改的' }, h(IconPencil, { size: 12 }))
            : null,
          active
            ? h('div', { key: 'actions', className: 'drt-record-actions' }, [
                status === 'done'
                  ? h('button', {
                      key: 'reopen',
                      type: 'button',
                      className: 'drt-icon-btn',
                      title: '重新打开',
                      'aria-label': '重新打开',
                      onClick: (event) => {
                        stop(event)
                        onStatus(item.id, 'open')
                      },
                    }, h(IconUndo, { size: 15 }))
                  : h('button', {
                      key: 'done',
                      type: 'button',
                      className: 'drt-icon-btn drt-icon-btn-ok',
                      title: '标为已完成',
                      'aria-label': '标为已完成',
                      onClick: (event) => {
                        stop(event)
                        onStatus(item.id, 'done')
                      },
                    }, h(IconCheck, { size: 15 })),
                confirmRemove
                  ? h('button', {
                      key: 'remove-confirm',
                      type: 'button',
                      className: 'drt-btn drt-btn-mini drt-btn-danger',
                      title: '再点一次确认删除',
                      onClick: (event) => {
                        stop(event)
                        setConfirmRemove(false)
                        onRemove(item.id)
                      },
                    }, '确认删除')
                  : h('button', {
                      key: 'remove',
                      type: 'button',
                      className: 'drt-icon-btn drt-icon-btn-danger',
                      title: '删除',
                      'aria-label': '删除',
                      onClick: (event) => {
                        stop(event)
                        setConfirmRemove(true)
                      },
                    }, h(IconTrash, { size: 15 })),
              ])
            : h('span', { key: 'chevron', className: 'drt-record-chevron' }, h(IconChevron, { size: 14 })),
        ]),

        active
          ? h('div', { key: 'body', className: 'drt-record-body' }, [
              // 回答引用
              h('section', { key: 'quote', className: 'drt-block' }, [
                h('div', { key: 'label', className: 'drt-block-label' }, [
                  h(IconLines, { key: 'icon', size: 12 }),
                  h('span', { key: 'text' }, '回答引用'),
                  long
                    ? h('button', {
                        key: 'expand',
                        type: 'button',
                        className: 'drt-inline-link drt-block-action',
                        onClick: () => setExpanded(!expanded),
                      }, expanded ? '收起' : '展开全文')
                    : null,
                ]),
                h('blockquote', {
                  key: 'body',
                  className: 'drt-quote' + (long && !expanded ? ' drt-quote-clamped' : '') + (quote === '' ? ' drt-text-empty' : ''),
                }, quote !== '' ? shownQuote : '（无引用）'),
              ]),

              // 要改的
              h('section', { key: 'note', className: 'drt-block' }, [
                h('div', { key: 'label', className: 'drt-block-label' }, [
                  h(IconPencil, { key: 'icon', size: 12 }),
                  h('span', { key: 'text' }, '要改的'),
                  h('span', { key: 'hint', className: 'drt-block-hint' }, '失焦自动保存'),
                ]),
                h(NoteInput, { key: 'input', item, onSave: (note) => onNote(item.id, note) }),
              ]),
            ])
          : null,
      ])
    }

    // ------------------------------------------------------------ review panel

    function ReviewPanel(props) {
      const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
      const onClose = props && typeof props.onClose === 'function' ? props.onClose : null
      const [items, setItems] = useState([])
      const [loaded, setLoaded] = useState(false)
      const [error, setError] = useState(null)
      const [search, setSearch] = useState('')
      const [status, setStatus] = useState('all')
      const [onlyWorkspace, setOnlyWorkspace] = useState(false)
      const [selected, setSelected] = useState(() => new Set())
      const [selectedArchived, setSelectedArchived] = useState(() => new Set())
      const [sending, setSending] = useState(false)
      // Browse by default: null means every record is a single read-only line.
      const [activeItemId, setActiveItemId] = useState(null)
      const [includeQuestion, setIncludeQuestion] = useState(readIncludeQuestion)
      const [archivingKeys, setArchivingKeys] = useState(() => new Set())
      const archivedSeenRef = useRef(null)

      const wsSnapshot = props && typeof props.useWorkspaces === 'function' ? props.useWorkspaces((s) => s) : null
      const wsItems = wsSnapshot && Array.isArray(wsSnapshot.items) ? wsSnapshot.items : null
      const localWs = useMemo(() => {
        if (!Array.isArray(wsItems) || sessionId === '') return { workspaceTitle: '', sessionIds: [] }
        const hit = wsItems.find((w) => w && Array.isArray(w.sessionIds) && w.sessionIds.includes(sessionId))
        return {
          workspaceTitle: hit && typeof hit.title === 'string' ? hit.title : '',
          sessionIds: hit && Array.isArray(hit.sessionIds) ? hit.sessionIds : [],
        }
      }, [wsItems, sessionId])

      const load = useCallback(() => {
        api('list')
          .then((data) => {
            setItems(Array.isArray(data.items) ? data.items : [])
            setLoaded(true)
            setError(null)
          })
          .catch((err) => {
            setLoaded(true)
            setError(err && err.message ? err.message : String(err))
          })
      }, [])

      useEffect(() => {
        load()
        const onChange = () => load()
        window.addEventListener(EVENT_CHANGED, onChange)
        const timer = window.setInterval(() => {
          if (typeof document !== 'undefined' && document.hidden === true) return
          load()
        }, 45000)
        return () => {
          window.removeEventListener(EVENT_CHANGED, onChange)
          window.clearInterval(timer)
        }
      }, [load])

      // Detect question groups that just became fully archived. The first list
      // after mount is only a baseline, so old archives do not animate again.
      useEffect(() => {
        if (!loaded) return
        const current = new Set()
        for (const group of groupByQuestion(items)) {
          if (groupIsArchived(group)) current.add(group.key)
        }
        if (archivedSeenRef.current === null) {
          archivedSeenRef.current = current
          return
        }
        const newly = []
        for (const key of current) {
          if (!archivedSeenRef.current.has(key)) newly.push(key)
        }
        archivedSeenRef.current = current
        if (newly.length === 0) return
        setArchivingKeys((previous) => {
          const next = new Set(previous)
          for (const key of newly) next.add(key)
          return next
        })
        showToast(newly.length > 1 ? `已自动归档 ${newly.length} 组` : '该提问下的任务已全部完成，已自动归档')
      }, [items, loaded])

      useEffect(() => {
        if (archivingKeys.size === 0) return undefined
        const timer = window.setTimeout(() => setArchivingKeys(new Set()), 1200)
        return () => window.clearTimeout(timer)
      }, [archivingKeys])

      useEffect(() => {
        setSelected((previous) => {
          if (previous.size === 0) return previous
          const openIds = new Set(items.filter((i) => i.status === 'open').map((i) => i.id))
          const next = new Set()
          let changed = false
          for (const id of previous) {
            if (openIds.has(id)) next.add(id)
            else changed = true
          }
          return changed ? next : previous
        })
      }, [items])

      // Archived selection only lives in the archive tab and drops records that
      // are no longer archived (e.g. reopened elsewhere).
      useEffect(() => {
        setSelectedArchived((previous) => {
          if (previous.size === 0) return previous
          const archivedIds = new Set(items.filter(isArchivedItem).map((i) => i.id))
          const next = new Set()
          let changed = false
          for (const id of previous) {
            if (archivedIds.has(id)) next.add(id)
            else changed = true
          }
          return changed ? next : previous
        })
      }, [items])

      useEffect(() => {
        if (status === 'archived') return
        setSelectedArchived((previous) => (previous.size === 0 ? previous : new Set()))
      }, [status])

      // Scope first (workspace + search), then status: segment counts describe the scope.
      const scoped = useMemo(
        () => filterItems(items, {
          status: 'all',
          search,
          onlyWorkspace,
          workspaceTitle: localWs.workspaceTitle,
          sessionIds: localWs.sessionIds,
          sessionId,
        }),
        [items, search, onlyWorkspace, localWs, sessionId],
      )
      // Archived records count toward "全部" only; status tabs ignore them.
      const liveScoped = useMemo(() => scoped.filter((item) => !isArchivedItem(item)), [scoped])
      const liveCounts = useMemo(() => countByStatus(liveScoped), [liveScoped])
      const archivedScopedCount = scoped.length - liveScoped.length
      const filtered = useMemo(
        () => sortForDisplay(visibleForStatus(scoped, status)),
        [scoped, status],
      )
      // Same-question records are merged under one question header.
      const groups = useMemo(() => groupByQuestion(filtered), [filtered])
      // Archived groups stay visible in "全部"; a status tab drops them at once,
      // so a freshly archived group is kept for one animation beat before it goes.
      const displayGroups = useMemo(() => {
        const entries = groups.map((group) => ({
          key: group.key,
          group,
          archiving: archivingKeys.has(group.key),
          leaving: false,
        }))
        if (archivingKeys.size > 0) {
          const present = new Set(groups.map((group) => group.key))
          const archivedGroups = groupByQuestion(sortForDisplay(scoped.filter(isArchivedItem)))
          for (const group of archivedGroups) {
            if (archivingKeys.has(group.key) && !present.has(group.key)) {
              entries.push({ key: group.key, group, archiving: true, leaving: true })
            }
          }
        }
        return entries
      }, [groups, archivingKeys, scoped])
      const activeGroup = useMemo(
        () => (activeItemId === null
          ? null
          : (groups.find((group) => group.items.some((item) => item.id === activeItemId)) || null)),
        [groups, activeItemId],
      )
      const activeKey = activeGroup === null ? null : activeGroup.key
      const openSelected = useMemo(
        () => items.filter((i) => selected.has(i.id) && i.status === 'open'),
        [items, selected],
      )
      const archivedSelected = useMemo(
        () => items.filter((i) => selectedArchived.has(i.id) && isArchivedItem(i)),
        [items, selectedArchived],
      )
      const activeOpen = useMemo(() => {
        if (activeGroup === null) return []
        return activeGroup.items.filter((item) => item.status === 'open')
      }, [activeGroup])
      const activeArchived = useMemo(() => {
        if (activeGroup === null) return []
        return activeGroup.items.filter(isArchivedItem)
      }, [activeGroup])
      const allActiveSelected = activeOpen.length > 0 && activeOpen.every((i) => selected.has(i.id))
      const allActiveArchivedSelected = activeArchived.length > 0 && activeArchived.every((i) => selectedArchived.has(i.id))

      const toggleActiveItem = useCallback((id) => {
        setActiveItemId((previous) => (previous === id ? null : id))
      }, [])

      const toggleSelect = (id) => {
        const target = items.find((entry) => entry.id === id)
        if (isArchivedItem(target)) {
          setSelectedArchived((previous) => {
            const next = new Set(previous)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
          })
          return
        }
        setSelected((previous) => {
          const next = new Set(previous)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }

      const toggleArchivedGroup = (groupItems) => {
        const ids = (Array.isArray(groupItems) ? groupItems : []).filter(isArchivedItem).map((item) => item.id)
        if (ids.length === 0) return
        setSelectedArchived((previous) => {
          const next = new Set(previous)
          const all = ids.every((id) => next.has(id))
          for (const id of ids) {
            if (all) next.delete(id)
            else next.add(id)
          }
          return next
        })
      }

      const toggleIncludeQuestion = () => {
        const next = !includeQuestion
        setIncludeQuestion(next)
        writeIncludeQuestion(next)
      }

      const selectAllActive = () => {
        if (status === 'archived') {
          setSelectedArchived((previous) => {
            const next = new Set(previous)
            for (const item of activeArchived) {
              if (allActiveArchivedSelected) next.delete(item.id)
              else next.add(item.id)
            }
            return next
          })
          return
        }
        setSelected((previous) => {
          const next = new Set(previous)
          for (const item of activeOpen) {
            if (allActiveSelected) next.delete(item.id)
            else next.add(item.id)
          }
          return next
        })
      }

      const clearSelection = () => {
        setSelected(new Set())
        setSelectedArchived(new Set())
      }

      const resetFilters = () => {
        setStatus('all')
        setSearch('')
        setOnlyWorkspace(false)
        setActiveItemId(null)
      }

      const updateStatus = (id, nextStatus) => {
        api('update', { id, status: nextStatus })
          .then(() => emitChanged())
          .catch((err) => showToast('更新失败：' + (err && err.message ? err.message : String(err)), 'error'))
      }

      const saveNote = (id, note) => {
        api('update', { id, note })
          .then(() => emitChanged())
          .catch((err) => showToast('保存备注失败：' + (err && err.message ? err.message : String(err)), 'error'))
      }

      const remove = (id) => {
        api('remove', { id })
          .then(() => {
            emitChanged()
            showToast('已删除')
          })
          .catch((err) => showToast('删除失败：' + (err && err.message ? err.message : String(err)), 'error'))
      }

      const sendBatch = async () => {
        const ids = openSelected.map((i) => i.id)
        if (ids.length === 0 || sending) return
        if (sessionId === '') {
          showToast('请先打开一个会话', 'error')
          return
        }
        setSending(true)
        try {
          const data = await api('send', { sessionId, ids, includeQuestion })
          setSelected(new Set())
          showToast(`已发送 ${data.count} 条到当前会话`)
          emitChanged()
        } catch (err) {
          showToast('发送失败：' + (err && err.message ? err.message : String(err)), 'error')
        } finally {
          setSending(false)
        }
      }

      const summarizeBatch = async () => {
        const ids = archivedSelected.map((i) => i.id)
        if (ids.length === 0 || sending) return
        if (sessionId === '') {
          showToast('请先打开一个会话', 'error')
          return
        }
        setSending(true)
        try {
          const data = await api('summarize', { sessionId, ids, includeQuestion })
          setSelectedArchived(new Set())
          showToast(`已发出 ${data.count} 条归档记录，让当前会话汇总`)
          emitChanged()
        } catch (err) {
          showToast('汇总失败：' + (err && err.message ? err.message : String(err)), 'error')
        } finally {
          setSending(false)
        }
      }

      // ---- 标题栏
      const top = h('header', { key: 'top', className: 'drt-top' }, [
        h('div', { key: 'title', className: 'drt-top-title' }, [
          h(IconList, { key: 'icon', size: 16 }),
          h('span', { key: 'name', className: 'drt-top-name' }, '复核待办'),
          h('span', { key: 'sub', className: 'drt-top-sub' },
            `${scoped.length} 条 · 待处理 ${liveCounts.open}`
            + (archivedScopedCount > 0 ? ` · 已归档 ${archivedScopedCount}` : '')),
        ]),
        h('div', { key: 'actions', className: 'drt-top-actions' }, [
          h('button', {
            key: 'refresh',
            type: 'button',
            className: 'drt-icon-btn',
            title: '刷新',
            'aria-label': '刷新',
            onClick: load,
          }, h(IconRefresh, { size: 15 })),
          onClose === null
            ? null
            : h('button', {
                key: 'close',
                type: 'button',
                className: 'drt-icon-btn',
                title: '关闭',
                'aria-label': '关闭',
                onClick: onClose,
              }, h(IconClose, { size: 15 })),
        ]),
      ])

      // ---- 筛选
      const filters = h('section', { key: 'filters', className: 'drt-filters', 'aria-label': '筛选' }, [
        h('div', { key: 'seg', className: 'drt-seg', role: 'group', 'aria-label': '按状态筛选' },
          SEGMENTS.map(([key, label]) => {
            const count = key === 'all'
              ? scoped.length
              : (key === 'archived' ? archivedScopedCount : liveCounts[key])
            return h('button', {
              key,
              type: 'button',
              className: 'drt-seg-btn' + (status === key ? ' drt-seg-on' : ''),
              'aria-pressed': status === key,
              onClick: () => setStatus(key),
            }, [
              h('span', { key: 'label', className: 'drt-seg-label' }, label),
              h('span', { key: 'count', className: 'drt-seg-count' }, String(count)),
            ])
          })),
        h('div', { key: 'search', className: 'drt-search' }, [
          h(IconSearch, { key: 'icon', size: 14 }),
          h('input', {
            key: 'input',
            type: 'search',
            className: 'drt-search-input',
            placeholder: '搜索提问、引用、备注…',
            'aria-label': '搜索',
            value: search,
            onChange: (event) => setSearch(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Escape' && search !== '') {
                event.stopPropagation()
                setSearch('')
              }
            },
          }),
          search !== ''
            ? h('button', {
                key: 'clear',
                type: 'button',
                className: 'drt-search-clear',
                title: '清空搜索',
                'aria-label': '清空搜索',
                onClick: () => setSearch(''),
              }, h(IconClose, { size: 12 }))
            : null,
        ]),
        localWs.workspaceTitle !== ''
          ? h('button', {
              key: 'scope',
              type: 'button',
              role: 'switch',
              'aria-checked': onlyWorkspace,
              className: 'drt-scope' + (onlyWorkspace ? ' drt-scope-on' : ''),
              title: `当前工作区：${localWs.workspaceTitle}`,
              onClick: () => setOnlyWorkspace(!onlyWorkspace),
            }, [
              h(IconFolder, { key: 'icon', size: 14 }),
              h('span', { key: 'text', className: 'drt-scope-text' }, '仅当前工作区'),
              h('span', { key: 'ws', className: 'drt-scope-ws' }, localWs.workspaceTitle),
              h('span', {
                key: 'switch',
                className: 'drt-switch' + (onlyWorkspace ? ' drt-switch-on' : ''),
                'aria-hidden': true,
              }, h('span', { className: 'drt-switch-thumb' })),
            ])
          : null,
      ])

      // ---- 列表
      const listChildren = []
      if (error !== null) {
        listChildren.push(h('div', { key: 'error', className: 'drt-banner', role: 'alert' }, [
          h(IconAlert, { key: 'icon', size: 14 }),
          h('span', { key: 'text', className: 'drt-banner-text' }, '读取失败：' + error),
          h('button', { key: 'retry', type: 'button', className: 'drt-inline-link', onClick: load }, '重试'),
        ]))
      } else if (!loaded) {
        listChildren.push(h('div', { key: 'loading', className: 'drt-loading' }, [
          h(IconRefresh, { key: 'icon', size: 15, className: 'drt-spin' }),
          h('span', { key: 'text' }, '加载中…'),
        ]))
      } else if (filtered.length === 0) {
        const hasAny = items.length > 0
        listChildren.push(h('div', { key: 'empty', className: 'drt-empty' }, [
          h('span', { key: 'icon', className: 'drt-empty-icon' }, h(hasAny ? IconSearch : IconInbox, { size: 18 })),
          h('div', { key: 'title', className: 'drt-empty-title' }, hasAny ? '没有符合筛选条件的事项' : '还没有复核待办'),
          h('div', { key: 'hint', className: 'drt-empty-hint' }, hasAny
            ? (status === 'archived' && archivedScopedCount === 0
                ? '一个提问下的任务全部完成后会自动归档到这里。'
                : (status === 'done' && archivedScopedCount > 0
                    ? '已完成的任务已自动归档，可在「全部」或「归档」页签查看。'
                    : '换个状态或搜索词，或者关掉「仅当前工作区」。'))
            : '在对话里划选回答中的一段文字，点「记入复核待办」；攒几条后勾选并一次性发给 agent。'),
          hasAny
            ? h('button', { key: 'reset', type: 'button', className: 'drt-btn drt-btn-ghost', onClick: resetFilters }, '清除筛选')
            : null,
        ]))
      }
      for (const entry of displayGroups) {
        listChildren.push(h(QuestionGroup, {
          key: entry.key,
          group: entry.group,
          archiving: entry.archiving,
          leaving: entry.leaving,
          activeItemId,
          selected,
          selectedArchived,
          allowArchivedSelection: status === 'archived',
          onActivateItem: toggleActiveItem,
          onToggle: toggleSelect,
          onToggleArchivedGroup: toggleArchivedGroup,
          onStatus: updateStatus,
          onNote: saveNote,
          onRemove: remove,
        }))
      }

      // ---- 底部操作栏
      const archivedMode = status === 'archived'
      const hasSelection = selected.size > 0 || selectedArchived.size > 0
      const activeAllChecked = archivedMode ? allActiveArchivedSelected : allActiveSelected
      const hasActiveSelectable = archivedMode ? activeArchived.length > 0 : activeOpen.length > 0
      const infoText = archivedMode
        ? (archivedSelected.length > 0
            ? `已选 ${archivedSelected.length} 条归档`
            : (sessionId === '' ? '打开一个会话后可汇总' : '勾选已归档记录后汇总'))
        : (openSelected.length > 0
            ? `已选 ${openSelected.length} 项待处理`
            : (sessionId === '' ? '打开一个会话后可发送'
              : (activeKey === null ? '点击某条记录展开操作'
                : (activeOpen.length === 0 ? '本组没有待处理项' : '勾选待处理项后一起发送'))))
      const bottom = h('footer', { key: 'bottom', className: 'drt-bottom' }, [
        h('div', { key: 'info', className: 'drt-bottom-info' }, [
          h('span', { key: 'text' }, infoText),
          hasActiveSelectable
            ? h('button', {
                key: 'all',
                type: 'button',
                className: 'drt-inline-link',
                onClick: selectAllActive,
              }, archivedMode
                ? (allActiveArchivedSelected ? '取消本组全选' : `全选本组归档（${activeArchived.length}）`)
                : (allActiveSelected ? '取消本组全选' : `全选本组待处理（${activeOpen.length}）`))
            : null,
          hasSelection && !activeAllChecked
            ? h('button', { key: 'clear', type: 'button', className: 'drt-inline-link', onClick: clearSelection }, '清空选择')
            : null,
        ]),
        h('div', { key: 'actions', className: 'drt-bottom-actions' }, [
          h('label', {
            key: 'include-question',
            className: 'drt-option' + (includeQuestion ? ' drt-option-on' : ''),
            title: includeQuestion
              ? (archivedMode ? '汇总时会带上每条记录的原始提问；取消勾选则只发回答引用和要改的' : '发送时会带上每条记录的原始提问；取消勾选则只发回答引用和要改的')
              : (archivedMode ? '当前不汇总原始提问，只发回答引用和要改的；勾选可带上原始提问' : '当前不发送原始提问，只发回答引用和要改的；勾选可带上原始提问'),
          }, [
            h('input', {
              key: 'input',
              type: 'checkbox',
              className: 'drt-check',
              checked: includeQuestion,
              'aria-label': '附带原始提问',
              onChange: toggleIncludeQuestion,
            }),
            h('span', { key: 'text', className: 'drt-option-text' }, '附带原始提问'),
          ]),
          archivedMode
            ? h('button', {
                key: 'summarize',
                type: 'button',
                className: 'drt-btn drt-btn-primary',
                title: '把选中的归档记录发到当前会话，让大模型汇总',
                disabled: sending || archivedSelected.length === 0 || sessionId === '',
                onClick: () => {
                  void summarizeBatch()
                },
              }, [
                h(IconSend, { key: 'icon', size: 14 }),
                h('span', { key: 'label' }, sending ? '汇总中…' : '汇总到当前会话'),
                archivedSelected.length > 0
                  ? h('span', { key: 'count', className: 'drt-btn-count' }, String(archivedSelected.length))
                  : null,
              ])
            : h('button', {
                key: 'send',
                type: 'button',
                className: 'drt-btn drt-btn-primary',
                disabled: sending || openSelected.length === 0 || sessionId === '',
                onClick: () => {
                  void sendBatch()
                },
              }, [
                h(IconSend, { key: 'icon', size: 14 }),
                h('span', { key: 'label' }, sending ? '发送中…' : '发送到当前会话'),
                openSelected.length > 0
                  ? h('span', { key: 'count', className: 'drt-btn-count' }, String(openSelected.length))
                  : null,
              ]),
        ]),
      ])

      return h('div', { className: 'drt-panel drt-root' }, [
        top,
        filters,
        h('div', { key: 'list', className: 'drt-list' }, listChildren),
        bottom,
      ])
    }

    // --------------------------------------------- DS Bot interface entry
    //
    // In DS Bot mode inside DSH Desktop the right-hand panel and its "+" menu
    // belong to DS Bot itself; it does not list DSH right-sidebar tab types,
    // and DS Bot's own text-selection toolbar does not render DSH's
    // `conversation.chat.selection-actions` slot. This shell overlay provides
    // both entry points inside the Bot UI: a floating handle opening our panel
    // as a drawer, and a capture pill beside any text selected in a Bot message.
    // It renders only when the Bot UI is actually on screen.

    function selectMainSessionId(list) {
      try {
        const byId = list && list.byId ? Object.values(list.byId) : []
        const hit = byId.find((session) => session && session.retainedBy && session.retainedBy.mainView > 0)
        return hit && typeof hit.id === 'string' ? hit.id : ''
      } catch {
        return ''
      }
    }

    function isBotUiPresent() {
      try {
        if (typeof document === 'undefined') return false
        if (document.body && typeof document.body.hasAttribute === 'function' && document.body.hasAttribute('data-bt-layout')) return true
        return Boolean(typeof document.querySelector === 'function' && document.querySelector('[data-bt-message-role]'))
      } catch {
        return false
      }
    }

    function readBotSelection() {
      try {
        if (typeof window === 'undefined' || typeof window.getSelection !== 'function') return null
        const selection = window.getSelection()
        if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null
        const textValue = selection.toString().trim()
        if (textValue === '') return null
        const node = selection.anchorNode
        const element = node && node.nodeType === 1 ? node : (node && node.parentElement ? node.parentElement : null)
        if (!element || typeof element.closest !== 'function') return null
        if (element.closest('[data-review-todo-ui]')) return null
        if (element.closest('[data-bt-composer], textarea, input, [contenteditable="true"]')) return null
        const message = element.closest('[data-bt-message-role]')
        if (!message) return null
        const rect = selection.getRangeAt(0).getBoundingClientRect()
        return {
          text: textValue.slice(0, 20000),
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          sessionId: typeof message.getAttribute === 'function' ? (message.getAttribute('data-bt-message-session') || '') : '',
        }
      } catch {
        return null
      }
    }

    function ShellOverlay(props) {
      const currentSessionId = props && typeof props.useSessions === 'function'
        ? props.useSessions(selectMainSessionId)
        : ''
      const [botMode, setBotMode] = useState(false)
      const [items, setItems] = useState([])
      const [open, setOpen] = useState(false)
      const [selection, setSelection] = useState(null)
      const [drawerWidth, setDrawerWidth] = useState(readDrawerWidth)

      useEffect(() => {
        const onResize = () => setDrawerWidth((value) => clampDrawerWidth(value))
        window.addEventListener('resize', onResize)
        return () => window.removeEventListener('resize', onResize)
      }, [])

      const startResize = useCallback((event) => {
        if (typeof event.preventDefault === 'function') event.preventDefault()
        const startX = event.clientX
        const startWidth = drawerWidth
        const move = (moveEvent) => {
          setDrawerWidth(clampDrawerWidth(startWidth + (startX - moveEvent.clientX)))
        }
        const stop = () => {
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', stop)
          window.removeEventListener('pointercancel', stop)
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', stop)
        window.addEventListener('pointercancel', stop)
      }, [drawerWidth])

      useEffect(() => {
        try {
          if (open) localStorage.setItem(DRAWER_WIDTH_KEY, String(drawerWidth))
        } catch {
          // Persistence is best effort.
        }
      }, [open, drawerWidth])

      const load = useCallback(() => {
        api('list')
          .then((data) => setItems(Array.isArray(data.items) ? data.items : []))
          .catch(() => {})
      }, [])

      useEffect(() => {
        const check = () => {
          const next = isBotUiPresent()
          setBotMode((previous) => (previous === next ? previous : next))
        }
        check()
        const timer = window.setInterval(check, 1500)
        return () => window.clearInterval(timer)
      }, [])

      useEffect(() => {
        if (!botMode) return undefined
        load()
        const onChange = () => load()
        window.addEventListener(EVENT_CHANGED, onChange)
        return () => window.removeEventListener(EVENT_CHANGED, onChange)
      }, [botMode, load])

      useEffect(() => {
        if (!botMode) {
          setSelection((previous) => (previous === null ? previous : null))
          return undefined
        }
        let frame = 0
        const refresh = () => {
          if (frame) return
          frame = window.requestAnimationFrame(() => {
            frame = 0
            const next = readBotSelection()
            setSelection((previous) => {
              if (previous === null && next === null) return previous
              if (
                previous !== null && next !== null
                && previous.text === next.text
                && previous.left === next.left
                && previous.top === next.top
                && previous.sessionId === next.sessionId
              ) return previous
              return next
            })
          })
        }
        refresh()
        document.addEventListener('mouseup', refresh, true)
        document.addEventListener('keyup', refresh, true)
        document.addEventListener('selectionchange', refresh, true)
        window.addEventListener('scroll', refresh, true)
        window.addEventListener('resize', refresh)
        return () => {
          if (frame) window.cancelAnimationFrame(frame)
          document.removeEventListener('mouseup', refresh, true)
          document.removeEventListener('keyup', refresh, true)
          document.removeEventListener('selectionchange', refresh, true)
          window.removeEventListener('scroll', refresh, true)
          window.removeEventListener('resize', refresh)
        }
      }, [botMode])

      if (!botMode) return null
      const counts = countByStatus(items)

      const capture = async () => {
        if (selection === null) return
        const sessionId = selection.sessionId || currentSessionId || ''
        if (sessionId === '') {
          showToast('无法确定当前会话', 'error')
          return
        }
        try {
          const data = await api('add', { sessionId, quote: selection.text })
          showToast(data && data.duplicate ? '这条已经在复核待办里了' : '已记入复核待办')
          try {
            const sel = window.getSelection ? window.getSelection() : null
            if (sel && typeof sel.removeAllRanges === 'function') sel.removeAllRanges()
          } catch {
            // Selection might already be gone.
          }
          setSelection(null)
          emitChanged()
        } catch (error) {
          showToast('保存失败：' + (error && error.message ? error.message : String(error)), 'error')
        }
      }

      let pill = null
      if (selection !== null) {
        const width = 140
        const viewW = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1200
        const viewH = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 800
        const left = Math.max(8, Math.min(selection.left + (selection.right - selection.left) / 2 - width / 2, viewW - width - 8))
        const top = Math.max(8, Math.min(selection.bottom + 8, viewH - 44))
        pill = h('button', {
          key: 'capture',
          type: 'button',
          className: 'drt-float-btn drt-capture-pill',
          style: { position: 'fixed', left, top },
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => {
            void capture()
          },
        }, [
          h(IconInbox, { key: 'icon', size: 13 }),
          h('span', { key: 'label' }, '记入复核待办'),
        ])
      }

      const fab = h('button', {
        key: 'fab',
        type: 'button',
        className: 'drt-fab',
        title: `复核待办：待处理 ${counts.open} · 已发送 ${counts.sent}`,
        'aria-label': '打开复核待办',
        onClick: () => {
          setOpen(!open)
          if (!open) load()
        },
      }, [
        h(IconList, { key: 'icon', size: 14 }),
        h('span', { key: 'label', className: 'drt-fab-label' }, '复核待办'),
        counts.open > 0 ? h('span', { key: 'badge', className: 'drt-fab-badge' }, String(counts.open)) : null,
      ])

      const drawer = open
        ? h('div', {
            key: 'drawer',
            className: 'drt-drawer',
            'data-review-todo-ui': 'drawer',
            style: { width: `${drawerWidth}px` },
          },
            h('div', {
              key: 'resizer',
              className: 'drt-resizer',
              title: '拖动调整宽度',
              onPointerDown: startResize,
            }),
            h(ReviewPanel, {
              sessionId: currentSessionId || '',
              useWorkspaces: props && props.useWorkspaces,
              onClose: () => setOpen(false),
            }))
        : null

      return h('div', { className: 'drt-overlay-root drt-root', 'data-review-todo-ui': 'root' }, fab, pill, drawer)
    }

    const safe = (label, Component) => (props) => {
      try {
        return Component(props)
      } catch (error) {
        try {
          console.error('[dsh-review-todo] render ' + label + ' failed:', error)
        } catch {
          // Ignore.
        }
        return null
      }
    }

    // ------------------------------------------------------------------ styles

    const CSS_TEXT = `
    /* ---- tokens: the host's DSH aliases first, DS Bot tokens as fallback ---- */
    .drt-root {
      --drt-bg: var(--dsw-alias-bg-base, var(--bt-main, #1b1f24));
      --drt-surface: var(--dsw-alias-bg-layer-1, var(--bt-card, #23272e));
      --drt-surface-2: var(--dsw-alias-bg-layer-2, var(--bt-hover, rgba(255, 255, 255, 0.06)));
      --drt-surface-3: var(--dsw-alias-bg-layer-3, rgba(255, 255, 255, 0.1));
      --drt-border: var(--dsw-alias-border-l3, var(--bt-line-2, rgba(255, 255, 255, 0.12)));
      --drt-border-2: var(--dsw-alias-border-l2, var(--bt-line, rgba(255, 255, 255, 0.18)));
      --drt-ink: var(--dsw-alias-label-primary, var(--bt-ink, #e6e6e6));
      --drt-ink-2: var(--dsw-alias-label-secondary, var(--bt-ink-2, #b3b3b3));
      --drt-ink-3: var(--dsw-alias-label-tertiary, var(--bt-ink-3, #8b8b8b));
      --drt-accent: var(--dsw-alias-state-business-primary, var(--bt-accent, #4d6bfe));
      --drt-accent-ink: var(--dsw-alias-label-on-color, var(--bt-accent-ink, #ffffff));
      --drt-primary: var(--dsw-alias-button-primary-fill, var(--bt-accent, #4d6bfe));
      --drt-primary-hover: var(--dsw-alias-button-primary-hover, var(--bt-accent, #5c79ff));
      --drt-hover: var(--dsw-alias-interactive-bg-hover, var(--bt-hover, rgba(255, 255, 255, 0.08)));
      --drt-active: var(--dsw-alias-interactive-bg-active, rgba(255, 255, 255, 0.12));
      --drt-hover-accent: var(--dsw-alias-interactive-bg-hover-accent, rgba(77, 107, 254, 0.12));
      --drt-hover-danger: var(--dsw-alias-interactive-bg-hover-danger, rgba(229, 83, 75, 0.14));
      --drt-warn: var(--dsw-alias-state-warn-primary, #d29922);
      --drt-success: var(--dsw-alias-state-success-primary, #3fb950);
      --drt-error: var(--dsw-alias-state-error-primary, var(--bt-danger, #e5534b));
      --drt-sep: var(--dsw-alias-separator-primary, var(--drt-border));
      --drt-r-xs: var(--dsw-radius-xs, 4px);
      --drt-r-sm: var(--dsw-radius-sm, 6px);
      --drt-r-md: var(--dsw-radius-md, 8px);
      --drt-r-lg: var(--dsw-radius-lg, 10px);
      --drt-r-xl: var(--dsw-radius-xl, 12px);
      --drt-elev: var(--dsw-elevation-soft, 0 1px 2px rgba(0, 0, 0, 0.1));
      --drt-elev-panel: var(--dsw-elevation-panel, 0 8px 28px rgba(0, 0, 0, 0.28));
      --drt-font: var(--dsw-font-family, var(--bt-font, system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif));
    }
    .drt-icon { display: block; flex: none; }

    /* ---- panel frame ---- */
    .drt-panel {
      display: flex; flex-direction: column; height: 100%; width: 100%; min-height: 0; box-sizing: border-box;
      background: var(--drt-bg); color: var(--drt-ink);
      font: var(--dsw-font-xs-13, 13px/1.5 var(--drt-font));
      -webkit-font-smoothing: antialiased;
      container-type: inline-size;
    }
    /* Zero-specificity reset so the component rules below still win on ties. */
    .drt-panel :where(button, input, textarea) { font: inherit; color: inherit; }
    .drt-spacer { flex: 1 1 auto; min-width: 0; }

    /* ---- zone: 标题栏 ---- */
    .drt-top {
      flex: none; display: flex; align-items: center; gap: 8px;
      padding: 10px 10px 10px 14px;
      border-bottom: 0.5px solid var(--drt-sep);
    }
    .drt-top-title { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 8px; }
    .drt-top-title > .drt-icon { color: var(--drt-ink-2); }
    .drt-top-name { font: var(--dsw-font-s-strong-14, 600 14px/20px var(--drt-font)); white-space: nowrap; }
    .drt-top-sub {
      min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      color: var(--drt-ink-3); font: var(--dsw-font-xxs-12, 12px/16px var(--drt-font));
      font-variant-numeric: tabular-nums;
    }
    .drt-top-actions { flex: none; display: flex; align-items: center; gap: 2px; }

    /* ---- controls ---- */
    .drt-icon-btn {
      display: inline-flex; align-items: center; justify-content: center;
      width: 28px; height: 28px; padding: 0; border: 0; border-radius: var(--drt-r-sm);
      background: transparent; color: var(--drt-ink-2); cursor: pointer;
      transition: background-color .12s ease, color .12s ease;
    }
    .drt-icon-btn:hover { background: var(--drt-hover); color: var(--drt-ink); }
    .drt-icon-btn:active { background: var(--drt-active); }
    .drt-icon-btn-ok:hover { color: var(--drt-success); }
    .drt-icon-btn-danger:hover { background: var(--drt-hover-danger); color: var(--drt-error); }
    .drt-panel :focus-visible { outline: 2px solid var(--drt-accent); outline-offset: 1px; }

    .drt-btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      height: 32px; padding: 0 14px; box-sizing: border-box;
      border: 0.5px solid transparent; border-radius: var(--drt-r-md);
      font: var(--dsw-font-xs-13, 13px/18px var(--drt-font));
      white-space: nowrap; cursor: pointer;
      transition: background-color .12s ease, border-color .12s ease, opacity .12s ease;
    }
    .drt-btn:disabled { opacity: .45; cursor: default; }
    .drt-btn-mini { height: 24px; padding: 0 8px; font-size: 11px; border-radius: var(--drt-r-sm); }
    .drt-btn-primary { background: var(--drt-primary); color: var(--drt-accent-ink); }
    .drt-btn-primary:hover:not(:disabled) { background: var(--drt-primary-hover); }
    .drt-btn-ghost { border-color: var(--drt-border); background: transparent; color: var(--drt-ink); }
    .drt-btn-ghost:hover:not(:disabled) { background: var(--drt-hover); }
    .drt-btn-danger { background: var(--drt-error); color: #fff; }
    .drt-btn-danger:hover:not(:disabled) { filter: brightness(1.08); }
    .drt-btn-count {
      padding: 0 6px; min-width: 18px; box-sizing: border-box; border-radius: 999px;
      background: rgba(255, 255, 255, 0.22); font-size: 11px; line-height: 16px;
      font-variant-numeric: tabular-nums;
    }
    .drt-inline-link {
      padding: 0; border: 0; background: transparent; color: var(--drt-accent);
      font: inherit; cursor: pointer; white-space: nowrap;
    }
    .drt-inline-link:hover { text-decoration: underline; }

    /* ---- zone: 筛选 ---- */
    .drt-filters {
      flex: none; display: flex; flex-direction: column; gap: 8px;
      padding: 10px 12px; border-bottom: 0.5px solid var(--drt-sep);
    }
    .drt-seg {
      display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 2px;
      padding: 2px; border-radius: var(--drt-r-md); background: var(--drt-surface-2);
    }
    .drt-seg-btn {
      display: flex; align-items: center; justify-content: center; gap: 4px;
      height: 28px; padding: 0 4px; min-width: 0; border: 0; border-radius: var(--drt-r-sm);
      background: transparent; color: var(--drt-ink-2); cursor: pointer; white-space: nowrap;
      font: var(--dsw-font-xxs-12, 12px/16px var(--drt-font));
      transition: background-color .12s ease, color .12s ease;
    }
    .drt-seg-btn:hover { color: var(--drt-ink); }
    .drt-seg-on { background: var(--drt-surface); color: var(--drt-ink); box-shadow: var(--drt-elev); }
    .drt-seg-label { overflow: hidden; text-overflow: ellipsis; }
    .drt-seg-count {
      flex: none; min-width: 16px; padding: 0 4px; box-sizing: border-box; border-radius: 999px;
      background: var(--drt-surface-3); color: var(--drt-ink-3);
      font-size: 11px; line-height: 14px; text-align: center; font-variant-numeric: tabular-nums;
    }
    .drt-seg-on .drt-seg-count { background: var(--drt-hover-accent); color: var(--drt-accent); }

    .drt-search { position: relative; display: flex; align-items: center; }
    .drt-search > .drt-icon { position: absolute; left: 9px; color: var(--drt-ink-3); pointer-events: none; }
    .drt-search-input {
      width: 100%; height: 30px; box-sizing: border-box; padding: 0 28px 0 30px;
      border: 0.5px solid var(--drt-border); border-radius: var(--drt-r-md);
      background: var(--drt-surface-2); color: var(--drt-ink); outline: none;
      transition: border-color .12s ease, background-color .12s ease;
    }
    .drt-search-input::placeholder { color: var(--drt-ink-3); }
    .drt-search-input:focus { border-color: var(--drt-accent); background: var(--drt-bg); }
    .drt-search-input::-webkit-search-cancel-button { -webkit-appearance: none; appearance: none; }
    .drt-search-clear {
      position: absolute; right: 4px; display: inline-flex; align-items: center; justify-content: center;
      width: 22px; height: 22px; padding: 0; border: 0; border-radius: 50%;
      background: transparent; color: var(--drt-ink-3); cursor: pointer;
    }
    .drt-search-clear:hover { background: var(--drt-hover); color: var(--drt-ink); }

    .drt-scope {
      display: flex; align-items: center; gap: 8px; width: 100%;
      padding: 6px 8px 6px 10px; box-sizing: border-box;
      border: 0.5px solid transparent; border-radius: var(--drt-r-md);
      background: transparent; color: var(--drt-ink-2); cursor: pointer; text-align: left;
      transition: background-color .12s ease, border-color .12s ease;
    }
    .drt-scope:hover { background: var(--drt-hover); }
    .drt-scope-on { border-color: var(--drt-border); background: var(--drt-surface-2); color: var(--drt-ink); }
    .drt-scope > .drt-icon { color: var(--drt-ink-3); }
    .drt-scope-text { flex: none; }
    .drt-scope-ws {
      flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      color: var(--drt-ink-3); font-size: 12px;
    }
    .drt-switch {
      flex: none; position: relative; width: 28px; height: 16px; border-radius: 999px;
      background: var(--drt-surface-3); transition: background-color .15s ease;
    }
    .drt-switch-thumb {
      position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%;
      background: var(--dsw-alias-switch-thumb, #ffffff); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
      transition: transform .15s ease;
    }
    .drt-switch-on { background: var(--drt-accent); }
    .drt-switch-on .drt-switch-thumb { transform: translateX(12px); }

    /* ---- zone: 列表 ---- */
    .drt-list {
      flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
      display: flex; flex-direction: column; gap: 10px; padding: 10px 12px;
    }
    .drt-list::-webkit-scrollbar { width: 8px; }
    .drt-list::-webkit-scrollbar-thumb { border: 2px solid transparent; border-radius: 8px; background: var(--drt-border-2); background-clip: padding-box; }
    .drt-list, .drt-quote { scrollbar-width: thin; scrollbar-color: var(--drt-border-2) transparent; }
    .drt-quote::-webkit-scrollbar { width: 8px; }
    .drt-quote::-webkit-scrollbar-thumb { border: 2px solid transparent; border-radius: 8px; background: var(--drt-border-2); background-clip: padding-box; }

    /* one question block: question header, merged record lines, source chips once */
    .drt-group {
      flex: none; display: flex; flex-direction: column; min-width: 0;
      border: 0.5px solid var(--drt-border); border-radius: var(--drt-r-xl);
      background: var(--drt-surface); overflow: hidden;
      transition: border-color .12s ease;
    }
    .drt-group:hover { border-color: var(--drt-border-2); }
    .drt-group-head {
      display: flex; flex-direction: column; gap: 4px; min-width: 0;
      padding: 9px 12px 8px; box-sizing: border-box;
    }
    .drt-group-count {
      flex: none; padding: 0 6px; height: 16px; line-height: 16px;
      border-radius: 999px; background: var(--drt-surface-2); color: var(--drt-ink-2);
      font-size: 10px; letter-spacing: 0; font-variant-numeric: tabular-nums;
    }
    .drt-group-selected {
      flex: none; padding: 0 6px; height: 16px; line-height: 16px;
      border-radius: 999px; background: var(--drt-hover-accent); color: var(--drt-accent);
      font-size: 10px; letter-spacing: 0; font-variant-numeric: tabular-nums;
    }
    .drt-archived-badge {
      flex: none; display: inline-flex; align-items: center; gap: 3px;
      height: 16px; padding: 0 6px; box-sizing: border-box; border-radius: 999px;
      border: 0.5px solid var(--drt-border); background: var(--drt-surface-2); color: var(--drt-ink-2);
      font-size: 10px; line-height: 16px; white-space: nowrap; transform-origin: center;
    }
    .drt-archived-badge > .drt-icon { color: var(--drt-ink-3); }
    .drt-group-archived .drt-record:not(.drt-record-active) { opacity: .72; }
    .drt-group-archiving { animation: drt-archive-pop 520ms ease; }
    .drt-group-archiving .drt-archived-badge { animation: drt-archive-badge 620ms cubic-bezier(.2, .9, .3, 1.35); }
    .drt-group-leaving { animation: drt-archive-leave 1100ms ease forwards; pointer-events: none; }
    .drt-group-records { display: flex; flex-direction: column; min-width: 0; border-top: 0.5px solid var(--drt-border); }
    .drt-question-wrap { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-width: 0; }
    .drt-question-clamped {
      display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
      overflow: hidden; max-width: 100%;
    }
    .drt-question-toggle { font-size: 12px; line-height: 16px; }

    /* record lines: one compact row each; click a row to reveal its editor */
    .drt-record { display: flex; flex-direction: column; min-width: 0; transition: background-color .12s ease; }
    .drt-record + .drt-record { border-top: 0.5px dashed var(--drt-border); }
    .drt-record-selected { background: var(--drt-hover-accent); box-shadow: inset 2px 0 0 var(--drt-accent); }
    .drt-record-done:not(.drt-record-active) > .drt-record-row { opacity: .74; }
    .drt-record-row {
      display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 34px;
      padding: 4px 12px; box-sizing: border-box; cursor: pointer;
      transition: background-color .12s ease;
    }
    .drt-record-row:hover { background: var(--drt-hover); }
    .drt-record-row:focus-visible { outline: 1.5px solid var(--drt-accent); outline-offset: -1.5px; }
    .drt-record-active > .drt-record-row { cursor: default; }
    .drt-record-active > .drt-record-row:hover { background: transparent; }
    .drt-record-snippet {
      flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      color: var(--drt-ink-2); font-size: 12px; line-height: 16px;
    }
    .drt-record-chevron {
      flex: none; display: inline-flex; color: var(--drt-ink-3);
      transition: transform .15s ease, color .12s ease;
    }
    .drt-record-row:hover .drt-record-chevron { color: var(--drt-ink); }
    .drt-record-note-flag { flex: none; display: inline-flex; color: var(--drt-ink-3); }
    .drt-record-body { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 2px 12px 10px; }

    .drt-check {
      -webkit-appearance: none; appearance: none; flex: none; margin: 0;
      width: 16px; height: 16px; box-sizing: border-box; display: inline-grid; place-content: center;
      border: 1.5px solid var(--drt-border-2); border-radius: var(--drt-r-xs);
      background: transparent; color: transparent; cursor: pointer;
      transition: background-color .1s ease, border-color .1s ease, color .1s ease;
    }
    .drt-check::before {
      content: ''; width: 8px; height: 4px; margin-top: -2px;
      border-left: 1.8px solid currentColor; border-bottom: 1.8px solid currentColor;
      transform: rotate(-45deg) scale(0); transition: transform .1s ease;
    }
    .drt-check:checked { background: var(--drt-accent); border-color: var(--drt-accent); color: var(--drt-accent-ink); }
    .drt-check:checked::before { transform: rotate(-45deg) scale(1); }

    .drt-status {
      flex: none; display: inline-flex; align-items: center; gap: 5px;
      height: 20px; padding: 0 8px 0 7px; box-sizing: border-box; border-radius: 999px;
      background: var(--drt-surface-2); color: var(--drt-ink-2);
      font: var(--dsw-font-xxxs-11, 11px/14px var(--drt-font)); white-space: nowrap;
    }
    .drt-status-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex: none; }
    .drt-status-open { color: var(--drt-warn); background: rgba(210, 153, 34, 0.14); background: color-mix(in srgb, var(--drt-warn) 14%, transparent); }
    .drt-status-sent { color: var(--drt-accent); background: rgba(77, 107, 254, 0.14); background: color-mix(in srgb, var(--drt-accent) 14%, transparent); }
    .drt-status-done { color: var(--drt-success); background: rgba(63, 185, 80, 0.14); background: color-mix(in srgb, var(--drt-success) 14%, transparent); }

    .drt-record-time {
      flex: none; display: inline-flex; align-items: center; gap: 4px;
      color: var(--drt-ink-3); font-size: 11px; line-height: 14px;
      font-variant-numeric: tabular-nums; white-space: nowrap;
    }
    .drt-record-actions { flex: none; display: inline-flex; align-items: center; gap: 2px; }

    .drt-block { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .drt-block-label {
      display: flex; align-items: center; gap: 5px; min-width: 0;
      color: var(--drt-ink-3); font: var(--dsw-font-xxxs-11, 11px/14px var(--drt-font));
      letter-spacing: .02em;
    }
    .drt-block-action { margin-left: auto; }
    .drt-block-hint { margin-left: auto; opacity: .8; }
    .drt-question {
      color: var(--drt-ink); word-break: break-word;
      white-space: pre-wrap; overflow-wrap: anywhere;
    }
    .drt-text-empty { color: var(--drt-ink-3); font-style: italic; }
    .drt-quote {
      margin: 0; padding: 6px 10px; max-height: 168px; overflow: auto; box-sizing: border-box;
      border-left: 2px solid var(--drt-border-2); border-radius: 0 var(--drt-r-sm) var(--drt-r-sm) 0;
      background: var(--drt-surface-2); color: var(--drt-ink-2);
      white-space: pre-wrap; word-break: break-word;
    }
    .drt-quote-clamped {
      overflow: hidden;
      -webkit-mask-image: linear-gradient(to bottom, #000 72%, transparent);
      mask-image: linear-gradient(to bottom, #000 72%, transparent);
    }

    .drt-note-wrap { position: relative; display: flex; flex-direction: column; }
    .drt-note {
      width: 100%; min-height: 46px; resize: vertical; box-sizing: border-box;
      padding: 6px 8px; border: 0.5px solid var(--drt-border); border-radius: var(--drt-r-sm);
      background: var(--drt-bg); color: var(--drt-ink); outline: none;
      transition: border-color .12s ease;
    }
    .drt-note::placeholder { color: var(--drt-ink-3); }
    .drt-note:focus { border-color: var(--drt-accent); }
    .drt-note-read { color: var(--drt-ink); white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
    .drt-note-saved {
      position: absolute; right: 6px; bottom: 6px; pointer-events: none;
      padding: 1px 6px; border-radius: 999px; background: var(--drt-surface-3); color: var(--drt-ink-2);
      font-size: 10px; line-height: 14px; animation: drt-fade 1.6s ease forwards;
    }

    .drt-group-meta {
      display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0;
      padding: 7px 12px 9px; box-sizing: border-box; border-top: 0.5px dashed var(--drt-border);
    }
    .drt-chip {
      display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 100%;
      height: 20px; padding: 0 8px; box-sizing: border-box; border-radius: 999px;
      background: var(--drt-surface-2); color: var(--drt-ink-2);
      font-size: 11px; line-height: 14px;
    }
    .drt-chip > .drt-icon { color: var(--drt-ink-3); }
    .drt-chip > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    /* ---- states ---- */
    .drt-banner {
      display: flex; align-items: center; gap: 8px; padding: 8px 10px; box-sizing: border-box;
      border-radius: var(--drt-r-md); color: var(--drt-error);
      background: rgba(229, 83, 75, 0.12); background: color-mix(in srgb, var(--drt-error) 12%, transparent);
      font-size: 12px;
    }
    .drt-banner-text { flex: 1 1 auto; min-width: 0; word-break: break-word; }
    .drt-loading { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 36px 0; color: var(--drt-ink-3); }
    .drt-spin { animation: drt-spin 1s linear infinite; }
    .drt-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 36px 16px; text-align: center; }
    .drt-empty-icon {
      display: inline-flex; align-items: center; justify-content: center;
      width: 40px; height: 40px; border-radius: 50%; background: var(--drt-surface-2); color: var(--drt-ink-2);
    }
    .drt-empty-title { color: var(--drt-ink); font-weight: 600; }
    .drt-empty-hint { max-width: 270px; color: var(--drt-ink-3); font-size: 12px; line-height: 1.6; }

    /* ---- zone: 底部操作栏 ---- */
    .drt-bottom {
      flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 10px 12px; border-top: 0.5px solid var(--drt-sep); background: var(--drt-bg);
    }
    .drt-bottom-info {
      flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
      color: var(--drt-ink-3); font-size: 12px; line-height: 16px;
    }
    .drt-bottom-actions { flex: none; display: flex; align-items: center; gap: 8px; }
    .drt-option {
      display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px;
      box-sizing: border-box; border-radius: var(--drt-r-md);
      color: var(--drt-ink-3); font-size: 12px; line-height: 16px;
      white-space: nowrap; cursor: pointer; user-select: none;
      transition: background-color .12s ease, color .12s ease;
    }
    .drt-option:hover { background: var(--drt-hover); color: var(--drt-ink); }
    .drt-option-on { color: var(--drt-ink-2); }

    /* ---- floating surfaces (selection pill, DS Bot handle, drawer) ---- */
    .drt-float-btn {
      display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px;
      border: 0; border-radius: 999px; white-space: nowrap; cursor: pointer; pointer-events: auto;
      background: var(--dsw-alias-button-floating-fill, var(--drt-surface, #2a2f37));
      color: var(--drt-ink); font: var(--dsw-font-xs-13, 13px/18px var(--drt-font));
      box-shadow: var(--drt-elev-panel);
      --dsw-elevation-stroke-color: var(--drt-border-2);
    }
    .drt-float-btn:hover { background: var(--dsw-alias-button-floating-hover, var(--drt-surface-3, #333)); }
    .drt-float-btn:disabled { opacity: .6; cursor: default; }
    .drt-pill { position: absolute; visibility: hidden; }
    .drt-capture-pill { z-index: 2147482100; }

    .drt-overlay-root { pointer-events: none; }
    .drt-fab {
      position: fixed; right: 0; top: 38%; transform: translateY(-50%);
      display: inline-flex; flex-direction: column; align-items: center; gap: 6px;
      padding: 10px 5px; border: 0.5px solid var(--drt-border-2); border-right: 0;
      border-radius: var(--drt-r-lg) 0 0 var(--drt-r-lg);
      background: var(--drt-surface); color: var(--drt-ink-2); cursor: pointer; pointer-events: auto;
      z-index: 2147482000; box-shadow: var(--drt-elev);
      transition: background-color .12s ease, color .12s ease;
    }
    .drt-fab:hover { background: var(--drt-hover); color: var(--drt-ink); }
    .drt-fab-label { writing-mode: vertical-rl; letter-spacing: 1px; font-size: 12px; line-height: 1.2; }
    .drt-fab-badge {
      min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box; border-radius: 999px;
      background: var(--drt-accent); color: var(--drt-accent-ink);
      font-size: 10px; line-height: 16px; text-align: center; font-variant-numeric: tabular-nums;
    }
    .drt-drawer {
      position: fixed; top: var(--dsh-frame-top-clearance, 0px); right: 0; bottom: 0;
      width: 420px; max-width: calc(100vw - 24px); box-sizing: border-box;
      z-index: 2147482000; pointer-events: auto; display: flex; flex-direction: column;
      background: var(--drt-bg); color: var(--drt-ink);
      border-left: 0.5px solid var(--drt-border-2);
      box-shadow: var(--drt-elev-panel);
    }
    .drt-drawer > .drt-panel { flex: 1 1 auto; min-height: 0; }
    .drt-resizer {
      position: absolute; left: -4px; top: 0; bottom: 0; width: 9px;
      cursor: ew-resize; z-index: 10; pointer-events: auto; touch-action: none;
    }
    .drt-resizer::after {
      content: ''; position: absolute; left: 4px; top: 50%; transform: translateY(-50%);
      width: 2px; height: 40px; border-radius: 2px; background: var(--drt-border-2);
      opacity: 0; transition: opacity .15s ease;
    }
    .drt-resizer:hover::after, .drt-resizer:active::after { opacity: 1; }

    .drt-toast {
      position: fixed; left: 50%; bottom: 96px; transform: translateX(-50%); z-index: 2147483000;
      padding: 9px 16px; border-radius: var(--drt-r-md); pointer-events: none;
      background: var(--dsw-alias-toast-bg, var(--dsw-alias-inverse-surface, #1f2328));
      color: var(--dsw-alias-toast-label, var(--dsw-alias-inverse-on-surface, #ffffff));
      font: var(--dsw-font-xs-13, 13px/18px var(--drt-font));
      max-width: min(80vw, 560px); box-shadow: var(--drt-elev-panel);
      transition: opacity .25s ease, transform .25s ease;
    }
    .drt-toast-leave { opacity: 0; transform: translateX(-50%) translateY(6px); }
    .drt-toast-error { background: var(--drt-error); color: #fff; }

    /* ---- narrow panel ---- */
    @container (max-width: 380px) {
      .drt-option { padding: 0 4px; }
      .drt-option-text { display: none; }
    }
    @container (max-width: 360px) {
      .drt-top-sub { display: none; }
      .drt-seg-btn { gap: 2px; padding: 0 2px; font-size: 11px; }
      .drt-seg-count { min-width: 14px; padding: 0 3px; font-size: 10px; }
      .drt-record-time { display: none; }
    }
    @container (max-width: 340px) {
      .drt-seg-count { display: none; }
    }
    @keyframes drt-spin { to { transform: rotate(360deg); } }
    @keyframes drt-fade { 0%, 60% { opacity: 1; } 100% { opacity: 0; } }
    @keyframes drt-archive-pop {
      0% { transform: scale(1); box-shadow: 0 0 0 0 transparent; }
      35% { transform: scale(0.988); box-shadow: 0 0 0 2px color-mix(in srgb, var(--drt-accent) 40%, transparent); }
      100% { transform: scale(1); box-shadow: 0 0 0 0 transparent; }
    }
    @keyframes drt-archive-badge {
      0% { transform: scale(0.5) rotate(-10deg); opacity: 0; }
      55% { transform: scale(1.15) rotate(2deg); opacity: 1; }
      100% { transform: scale(1) rotate(0deg); opacity: 1; }
    }
    @keyframes drt-archive-leave {
      0% { opacity: 1; transform: translateY(0) scale(1); }
      55% { opacity: .92; transform: translateY(-1px) scale(0.995); }
      100% { opacity: 0; transform: translateY(-8px) scale(0.98); }
    }
    @media (prefers-reduced-motion: reduce) {
      .drt-panel *, .drt-drawer *, .drt-fab, .drt-toast { transition: none !important; animation: none !important; }
    }
    `

    // ------------------------------------------------------------------- apply

    function apply(ctx) {
      pluginCtx = ctx
      try {
        const installStyle = () => {
          const style = document.createElement('style')
          style.setAttribute('data-dsh-review-todo', 'style')
          style.textContent = CSS_TEXT
          document.head.appendChild(style)
          return () => {
            try {
              if (style.parentNode) style.parentNode.removeChild(style)
            } catch {
              // Already removed.
            }
          }
        }
        if (ctx && typeof ctx.effect === 'function') ctx.effect(installStyle, 'dsh-review-todo: styles')
        else installStyle()
      } catch {
        // Styling failure is not fatal.
      }

      // Selection pill entry beside the host's own quote action.
      try {
        ctx.effect(
          () => ctx.slots.inject('conversation.chat.selection-actions', () => ctx.slots.register({
            name: 'conversation.chat.selection-actions',
            id: 'review-todo',
            order: 20,
          }, safe('CaptureSurface', CaptureSurface))),
          'dsh-review-todo: selection action',
        )
      } catch (error) {
        try { console.error('[dsh-review-todo] selection action failed:', error) } catch {}
      }

      // DS Bot interface entry: the Bot UI replaces DSH's right sidebar and
      // its own "+" menu offers only DS Bot's built-in items, so provide a
      // floating handle + drawer and a selection pill through the shell overlay.
      try {
        ctx.effect(
          () => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
            name: 'shell.overlay',
            id: 'review-todo-entry',
            order: 60,
          }, safe('ShellOverlay', ShellOverlay))),
          'dsh-review-todo: bot-mode entry',
        )
      } catch (error) {
        try { console.error('[dsh-review-todo] bot-mode entry failed:', error) } catch {}
      }

      // Right-sidebar tab: register the tab type and the panes under that key.
      try {
        ctx.effect(() => {
          const disposers = []
          disposers.push(ctx.sidebarRightTabs.register({
            id: TAB_TYPE_ID,
            kind: TAB_KIND,
            priority: 'extension',
            keepMounted: true,
            title: () => '复核待办',
            guide: [{
              id: 'review-todo',
              order: 55,
              title: () => '复核待办',
              description: () => '复核时记下的问题、回答引用与待处理事项',
            }],
          }))
          disposers.push(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: TAB_TYPE_ID,
          }, safe('ReviewPanel', ReviewPanel))))
          return () => {
            for (const dispose of disposers.reverse()) {
              try {
                if (typeof dispose === 'function') dispose()
              } catch {
                // Disposing a gone registration is fine.
              }
            }
          }
        }, 'dsh-review-todo: right-sidebar tab')
      } catch (error) {
        try { console.error('[dsh-review-todo] sidebar tab failed:', error) } catch {}
      }
    }

    return {
      inject: ['slots', 'sidebarRightTabs'],
      apply,
      __test__: {
        filterItems,
        visibleForStatus,
        sortForDisplay,
        groupByQuestion,
        questionGroupKey,
        countByStatus,
        isArchivedItem,
        groupIsArchived,
        canSelectItem,
        formatDateTime,
        workspaceLabel,
        groupMeta,
        clampDrawerWidth,
        readDrawerWidth,
        DRAWER_WIDTH_KEY,
        DRAWER_MIN_WIDTH,
        DRAWER_MAX_WIDTH,
        readIncludeQuestion,
        writeIncludeQuestion,
        INCLUDE_QUESTION_KEY,
        SEGMENTS,
        TAB_KIND,
        TAB_TYPE_ID,
        STATUS_LABEL,
      },
    }
  },
})
