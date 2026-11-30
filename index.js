/**
 * Host half of the task board.
 *
 * The page needs two facts the browser cannot know by itself: when a Session's
 * current run started, and how long its queued input has been waiting. Both are
 * live Host state, so this half keeps one small record per Session and serves
 * the whole board through one package-private Remote the browser half mounts:
 * `snapshot()` returns `{ now, host, sessions }`, keyed by Session id.
 *
 * Run boundaries come from `agent/status` (idle <-> running), which the loop
 * emits exactly at turn start and settlement; queued input is read live from
 * the driver-owned inbox projection (`next-turn` plus `next-step`). Sessions
 * that are not live Agents have no record and appear on the board as idle, from
 * the Client's own list data.
 *
 * @module @local/dsh-taskboard
 */

import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'

/** The Host runs inside the desktop app's main process, where Electron is reachable. */
const requireFromHere = createRequire(import.meta.url)

export const name = 'dsh-taskboard'

/** The registry of live Agents is the only Host dependency. */
export const inject = ['agents']

/** The package that owns the Typert contribution and the wire namespace of the board. */
const PACKAGE = '@local/dsh-taskboard'
const NAMESPACE = 'taskBoard'
const TYPE_PREFIX = PACKAGE + '/types/' + NAMESPACE

/** A wire codec shape both Typert registries accept: hand-written, no schema library. */
function codec(typeSymbol, parse) {
  return { mode: 'strict', typeSymbol, create: () => ({ parse }) }
}

function parseRecord(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError('expected an object')
  return value
}

/** The one invocation the browser half calls; both halves must carry the same descriptor. */
const SNAPSHOT = {
  id: PACKAGE + '#' + NAMESPACE + '/snapshot',
  service: NAMESPACE,
  namespace: NAMESPACE,
  method: 'snapshot',
  invocation: { kind: 'direct' },
  parameters: [],
  result: codec(TYPE_PREFIX + '/Snapshot', parseRecord),
}

/**
 * The second invocation: put the person in front of the operating system's
 * notification switch. A page cannot do that itself — Electron denies every
 * window-open or navigation whose URL is not http(s) — so the Host opens it
 * with the desktop shell, falling back to the platform's own opener.
 */
const OPEN_SETTINGS = {
  id: PACKAGE + '#' + NAMESPACE + '/openNotificationSettings',
  service: NAMESPACE,
  namespace: NAMESPACE,
  method: 'openNotificationSettings',
  invocation: { kind: 'direct' },
  parameters: [],
  result: codec(TYPE_PREFIX + '/OpenResult', parseRecord),
}

/** The Host face of the contribution. */
const HOST_CONTRIBUTION = {
  package: PACKAGE,
  face: 'host',
  schemas: [],
  invocations: [SNAPSHOT, OPEN_SETTINGS],
  model: { services: [], events: [], objects: [] },
}

/**
 * Mount the Host half: the per-Session timing records, the board service, and
 * its Typert contribution.
 * @param ctx - Host plugin context carrying `agents`.
 */
export function apply(ctx) {
  /** Session id -> `{ runningSince?, lastEndedAt?, lastDurationMs?, queuedSince? }`. */
  const records = new Map()

  function recordOf(sessionId) {
    let record = records.get(sessionId)
    if (record === undefined) {
      record = {}
      records.set(sessionId, record)
    }
    return record
  }

  function openRun(sessionId, at) {
    const record = recordOf(sessionId)
    // A status edge can repeat while the turn keeps running; the first start wins.
    if (record.runningSince === undefined) record.runningSince = at
  }

  function closeRun(sessionId, at) {
    const record = records.get(sessionId)
    if (record === undefined || record.runningSince === undefined) return
    record.lastDurationMs = Math.max(0, at - record.runningSince)
    record.lastEndedAt = at
    record.runningSince = undefined
  }

  /**
   * The committed `turn/start` time of a Session's open turn. A plugin that
   * loads mid-run, or reloads, gets the exact start instead of its own load
   * time; anything unreadable falls back to the caller's clock.
   */
  function openTurnStartedAt(agent) {
    try {
      const boundary = ctx.agents.turnBoundaryOf(agent.session)
      const seq = boundary?.openTurnStartSeq
      if (typeof seq !== 'number') return undefined
      const event = agent.session.eventAt(seq)
      return typeof event?.time === 'number' ? event.time : undefined
    } catch {
      return undefined
    }
  }

  ctx.on('agent/status', (payload) => {
    const sessionId = payload?.agent?.session?.id
    if (typeof sessionId !== 'string' || sessionId === '') return
    if (payload.status === 'running') openRun(sessionId, openTurnStartedAt(payload.agent) ?? Date.now())
    else closeRun(sessionId, Date.now())
  })

  ctx.on('agent/disposed', (payload) => {
    const sessionId = payload?.agent?.session?.id
    if (typeof sessionId === 'string' && sessionId !== '') records.delete(sessionId)
  })

  // ── Today's spend ────────────────────────────────────────────────────────
  // The browser sees only the lifetime `tokenUsage` projection on each roster
  // row, so a "today" view has to be built here. Provider usage rides on the
  // committed `assistant/message` events, each with its own `time`, so one pass
  // over a Session's own events is enough to bucket a day. The ledger is rebuilt
  // at local midnight and filled once from the Sessions already in memory; live
  // events top it up afterwards. `seen` keeps a replay and the live listener
  // from counting the same event twice.
  const DAY_MS = 24 * 60 * 60 * 1000
  /** @type {{ dayStart: number, sessions: Map<string, object>, seen: Map<string, number> } | null} */
  let ledger = null

  function dayStartOf(time) {
    const date = new Date(time)
    date.setHours(0, 0, 0, 0)
    return date.getTime()
  }

  function countOf(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
  }

  /** Provider usage as the four buckets the token meter reports. */
  function bucketsOf(usage) {
    return {
      uncachedInputTokens: countOf(usage?.inputTokens),
      outputTokens: countOf(usage?.outputTokens),
      cacheReadTokens: countOf(usage?.cacheReadTokens),
      cacheWriteTokens: countOf(usage?.cacheWriteTokens),
    }
  }

  function liveSessions() {
    try {
      const store = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined
      return store !== null && store !== undefined && typeof store.list === 'function' ? store.list() : []
    } catch {
      return []
    }
  }

  function addUsage(entry) {
    const current = ledger.sessions.get(entry.id)
    if (current === undefined) {
      ledger.sessions.set(entry.id, entry)
      return
    }
    current.uncachedInputTokens += entry.uncachedInputTokens
    current.outputTokens += entry.outputTokens
    current.cacheReadTokens += entry.cacheReadTokens
    current.cacheWriteTokens += entry.cacheWriteTokens
  }

  /** Replay the day once from the Sessions already loaded in this process. */
  function backfill() {
    for (const session of liveSessions()) {
      const sessionId = session?.id
      if (typeof sessionId !== 'string' || sessionId === '') continue
      let events
      try {
        events = typeof session.ownEvents === 'function' ? session.ownEvents() : []
      } catch {
        continue
      }
      for (const event of events) {
        if (event?.type !== 'assistant/message') continue
        if (event.data?.usage === undefined || event.data.usage === null) continue
        const time = typeof event.time === 'number' ? event.time : undefined
        if (time === undefined || time < ledger.dayStart) continue
        const seq = typeof event.seq === 'number' ? event.seq : undefined
        const seen = ledger.seen.get(sessionId)
        if (seen !== undefined && seq !== undefined && seq <= seen) continue
        if (seq !== undefined) ledger.seen.set(sessionId, seq)
        addUsage({ id: sessionId, ...bucketsOf(event.data.usage) })
      }
    }
  }

  function ledgerNow(now) {
    const dayStart = dayStartOf(now)
    if (ledger === null || ledger.dayStart !== dayStart) {
      ledger = { dayStart, sessions: new Map(), seen: new Map() }
      backfill()
    }
    return ledger
  }

  function todayView(now) {
    const current = ledgerNow(now)
    const sessions = {}
    const total = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
    for (const [id, buckets] of current.sessions) {
      // Only the four buckets cross the wire; the ledger's own bookkeeping
      // (`id`) stays on this side.
      sessions[id] = {
        uncachedInputTokens: buckets.uncachedInputTokens,
        outputTokens: buckets.outputTokens,
        cacheReadTokens: buckets.cacheReadTokens,
        cacheWriteTokens: buckets.cacheWriteTokens,
      }
      total.uncachedInputTokens += buckets.uncachedInputTokens
      total.outputTokens += buckets.outputTokens
      total.cacheReadTokens += buckets.cacheReadTokens
      total.cacheWriteTokens += buckets.cacheWriteTokens
    }
    const prompt = total.uncachedInputTokens + total.cacheReadTokens + total.cacheWriteTokens
    return {
      dayStart: current.dayStart,
      sessions,
      total: { ...total, total: prompt + total.outputTokens },
    }
  }

  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'assistant/message') return
    if (event.data?.usage === undefined || event.data.usage === null) return
    const sessionId = session?.id
    if (typeof sessionId !== 'string' || sessionId === '') return
    const time = typeof event.time === 'number' ? event.time : Date.now()
    const current = ledgerNow(Date.now())
    if (time < current.dayStart) return
    const seq = typeof event.seq === 'number' ? event.seq : undefined
    const seen = current.seen.get(sessionId)
    if (seen !== undefined && seq !== undefined && seq <= seen) return
    if (seq !== undefined) current.seen.set(sessionId, seq)
    addUsage({ id: sessionId, ...bucketsOf(event.data.usage) })
  })

  const methods = {
    /**
     * The whole board's live Host state. Ids and titles stay with the Client's
     * Session list; this answers only what the Client cannot derive.
     * @returns `{ now, host: true, sessions }` with one entry per live Agent.
     */
    snapshot() {
      const now = Date.now()
      const sessions = {}
      for (const agent of ctx.agents.list()) {
        const sessionId = agent?.session?.id
        if (typeof sessionId !== 'string' || sessionId === '') continue
        const record = recordOf(sessionId)
        const running = agent.status === 'running'
        if (running) openRun(sessionId, openTurnStartedAt(agent) ?? now)
        else closeRun(sessionId, now)

        const inbox = agent.inbox
        const nextTurn = inbox?.nextTurn
        const nextStep = inbox?.nextStep
        const queued =
          (Array.isArray(nextTurn) ? nextTurn.length : 0) + (Array.isArray(nextStep) ? nextStep.length : 0)
        if (queued > 0) {
          if (record.queuedSince === undefined) record.queuedSince = now
        } else {
          record.queuedSince = undefined
        }

        const entry = { running, queued }
        if (record.runningSince !== undefined) entry.runningSince = record.runningSince
        if (record.queuedSince !== undefined) entry.queuedSince = record.queuedSince
        if (record.lastEndedAt !== undefined) entry.lastEndedAt = record.lastEndedAt
        if (record.lastDurationMs !== undefined) entry.lastDurationMs = record.lastDurationMs
        sessions[sessionId] = entry
      }
      return { now, host: true, sessions, today: todayView(now) }
    },

    /**
     * Open the notifications pane of the operating system. Returns whether a
     * target exists and a launch was attempted; a desktop shell that refuses is
     * still a board that keeps working, so nothing here throws.
     */
    openNotificationSettings() {
      const target =
        process.platform === 'darwin'
          ? 'x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=com.deepseek.dsh'
          : process.platform === 'win32'
            ? 'ms-settings:notifications'
            : ''
      if (target === '') return { opened: false, reason: 'unsupported-platform' }
      // Preferred inside the desktop app: Electron's own external opener, which
      // knows how to hand a URL scheme to the OS.
      try {
        const electron = requireFromHere('electron')
        if (electron !== null && electron !== undefined && electron.shell !== undefined && typeof electron.shell.openExternal === 'function') {
          void Promise.resolve(electron.shell.openExternal(target)).catch(() => {})
          return { opened: true }
        }
      } catch {}
      // Fallback for a Host running outside the desktop shell.
      try {
        const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open'
        const child = spawn(command, [target], { detached: true, stdio: 'ignore' })
        child.unref()
        return { opened: true }
      } catch {
        return { opened: false, reason: 'launch-failed' }
      }
    },

  }

  // The gateway dispatches to the service's own `typertRemote` binding, and the
  // service key is the wire namespace, exactly like the viewer channels.
  const service = Object.assign(methods, {
    typertRemote: Object.freeze({ service: methods, serviceKey: NAMESPACE, namespace: NAMESPACE }),
  })
  ctx.provide(NAMESPACE, service)

  ctx.inject(['typert'], (child) => {
    child.effect(() => child.typert.register(HOST_CONTRIBUTION), 'task board: ' + NAMESPACE)
  })
}
