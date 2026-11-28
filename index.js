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

/** The Host face of the contribution. */
const HOST_CONTRIBUTION = {
  package: PACKAGE,
  face: 'host',
  schemas: [],
  invocations: [SNAPSHOT],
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
      return { now, host: true, sessions }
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
