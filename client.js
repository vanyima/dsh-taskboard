/**
 * Browser half of the task board.
 *
 * One root-scoped main panel plus its side-rail entry, both under the id
 * `tasks`. The panel reads the Client's own Session list and status map for the
 * roster (ids, titles, running flag, pending approvals/questions), and asks the
 * Host half for the two facts only the Host knows: when the current run started
 * and how long queued input has waited. The roster never activates a Session.
 *
 * Plugin work that is queued outside any Session — the market's Agent-safe
 * deferred installs, which wait for every live turn to settle before pnpm may
 * touch the profile — is read from the market's own status route and shown in
 * the queued lane beside the waiting Sessions. That lane is where a person
 * looks for "waiting, not started", and an install parked behind the Agents
 * was invisible there.
 *
 * A waiting Session can itself be the destination of a Host scheduled task. The
 * board reads the Host task catalog through the application's own Remote
 * assembly and marks that card with a short "定时" chip — the same chip grammar
 * the plugin lane uses — so it is visible where the wait is listed why work
 * arrives in that Session without anybody typing it.
 *
 * @module @local/dsh-taskboard/client
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-taskboard',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const PACKAGE = '@local/dsh-taskboard'
    const NAMESPACE = 'taskBoard'
    const TYPE_PREFIX = PACKAGE + '/types/' + NAMESPACE
    const PANEL_ID = 'tasks'
    const NS = 'taskboard'
    /** The notification popover's id, for the header chip's aria-controls. */
    const NOTIFY_POP_ID = 'tb-notify-pop'
    /** How long a Remote call waits for the namespace before giving up. */
    const READY_TIMEOUT_MS = 5000
    /** Finished Sessions shown per project before the rest fold away. */
    const DONE_PER_PROJECT = 5
    /** Rows a project card shows before its own body starts to scroll. */
    const PROJ_ROWS_VISIBLE = 5
    /**
     * How recently a Session must have finished to count as "finished, not yet
     * seen". A week is long enough that a Monday-morning look still catches last
     * Friday's handoffs, and short enough that the lane stays a handoff list
     * rather than an archive. Anything older is history and stays out.
     */
    const DONE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
    /**
     * The board's own record of finished work the person has put away:
     * Session id -> the finish time that was read. A finished Session whose
     * finish is later than its watermark is unread again and returns.
     *
     * One entry is not a time: {@link UNREAD_MARK}. It means the person put
     * this Session back by hand, so it is unread no matter how old its finish
     * is. Reading the Session writes a real finish time over it again.
     */
    const SEEN_KEY = 'dsh.taskboard.seen.v1'
    /**
     * One-time marker: the first run on a profile seeds the read watermarks
     * with every Session that already exists, so installing the board does not
     * turn the previous week into unread work. The flag stays after that; only a
     * finish newer than a Session's watermark returns it to the unread lane.
     */
    const SEED_KEY = 'dsh.taskboard.seeded.v1'
    /**
     * The watermark a hand-marked Session carries. Zero is not a finish time
     * any Session can have, and a real one always compares newer, so every read
     * path overwrites it without a special case.
     */
    const UNREAD_MARK = 0
    /** Read watermarks are a handoff, not a ledger; forget them after a month. */
    const SEEN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
    /**
     * The consumption band remembers one thing: whether the person folded it
     * away. Kept apart from the read watermarks so clearing one never touches
     * the other.
     */
    const BAND_KEY = 'dsh.taskboard.band.v1'
    /** Which figure the band's strip draws: lifetime spend, or the day's. */
    const BAND_MODE_KEY = 'dsh.taskboard.bandMode.v1'
    /** How many recent Sessions the band's burn strip shows, newest last. */
    const BAND_BARS = 30
    /**
     * The same strip on a phone-width shell. The bars are a way back into a
     * Session, so the narrow layout keeps a handful of them instead of hiding
     * the whole strip: ten is what fits beside the reading at 760px, and the
     * recent ones are the ones a person is looking for.
     */
    const BAND_BARS_NARROW = 10
    /**
     * How long the pointer must rest on a bar before the board asks the Session
     * store for that Session's turn count. Sweeping the strip used to fire one
     * projection read per bar crossed; a short rest keeps the card responsive
     * without a request per pixel.
     */
    const PEEK_DELAY_MS = 140
    /**
     * The header's "updated at" is a stamp, not a stopwatch: it is redrawn every
     * ten seconds and printed to the minute, while the roster underneath keeps
     * ticking once a second for the running durations.
     */
    const CLOCK_TICK_MS = 10 * 1000
    /** A ripple lives for one animation; keep the tail short. */
    const RIPPLE_MS = 1700
    /**
     * The market's own status route, resolved against the page like the market
     * client resolves it. Re-read slowly: the answer carries install progress
     * for the whole profile, and a queued operation can wait for minutes, so
     * the wait itself is counted locally from `createdAt` between reads.
     */
    const MARKET_STATUS_PATH = 'dsh-market/status'
    const MARKET_POLL_MS = 4000
    /**
     * Market operation states that are still waiting rather than executing.
     * `running`/`verifying` have already been let through the maintenance
     * barrier, and the three terminal states are history, not queue.
     */
    const MARKET_QUEUED_STATES = ['accepted', 'draining', 'queued-for-mutation']
    /** Stable identity for "no plugin work queued", so a poll never re-renders for it. */
    const EMPTY_MARKET_QUEUE = []
    /** Stable identity for "no Session is the destination of a scheduled task". */
    const EMPTY_SCHEDULES = {}
    /** The sidebar count stops growing here; a third digit would squeeze the label. */
    const UNREAD_BADGE_CAP = 99
    /** How often the sidebar recounts, so a finish that ages out stops counting. */
    const UNREAD_TICK_MS = 30 * 1000

    //#region the unread lane's onboarding
    /**
     * The board can say "this finished and you have not read it", but only the
     * Session's own menu can put one back there. That round trip lives in the
     * sidebar rather than on this page, so the lane head carries a hint that
     * demonstrates it. The flag below is what stops the hint's ring after the
     * person has opened the guide once; it is not a per-Session watermark.
     */
    const GUIDE_KEY = 'dsh.taskboard.guide.v1'
    const GUIDE_ID = 'tb-unread-guide'
    /**
     * One pass of the demonstration, in milliseconds. Each value is how long
     * the scene rests in that phase: rest, hover the row, open the menu, pick
     * the item, watch the card land back in the lane.
     */
    const GUIDE_PHASES = [900, 1500, 1800, 900, 2600]

    function guideWasOpened() {
      try {
        return window.localStorage.getItem(GUIDE_KEY) === '1'
      } catch (error) {
        // A browser that refuses storage has no way to remember; treat it as
        // seen so the hint never rings forever.
        return true
      }
    }

    function rememberGuideOpened() {
      try {
        window.localStorage.setItem(GUIDE_KEY, '1')
      } catch (error) {
        /* storage is a convenience; the guide still works without it */
      }
    }

    function reducedMotion() {
      return (
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      )
    }
    //#endregion

    //#region wire descriptor
    // The browser half mounts the same descriptor the Host half registers; only
    // a strict hand-written codec is involved, no schema library.
    function codec(typeSymbol, parse) {
      return { mode: 'strict', typeSymbol, create: () => ({ parse }) }
    }

    function parseRecord(value) {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError('expected an object')
      return value
    }

    const SNAPSHOT = {
      id: PACKAGE + '#' + NAMESPACE + '/snapshot',
      service: NAMESPACE,
      namespace: NAMESPACE,
      method: 'snapshot',
      invocation: { kind: 'direct' },
      parameters: [],
      result: codec(TYPE_PREFIX + '/Snapshot', parseRecord),
    }

    const OPEN_SETTINGS = {
      id: PACKAGE + '#' + NAMESPACE + '/openNotificationSettings',
      service: NAMESPACE,
      namespace: NAMESPACE,
      method: 'openNotificationSettings',
      invocation: { kind: 'direct' },
      parameters: [],
      result: codec(TYPE_PREFIX + '/OpenResult', parseRecord),
    }

    const REMOTE_CONTRIBUTION = { package: PACKAGE, descriptors: [SNAPSHOT, OPEN_SETTINGS] }
    /** A Host from before the notification entry knows only the timing call. */
    const REMOTE_CONTRIBUTION_TIMINGS = { package: PACKAGE, descriptors: [SNAPSHOT] }
    //#endregion

    //#region dictionaries
    const zh = {
      panel: '任务看板',
      'meta.updated': '更新于 {time}',
      'meta.hostUnavailable': '宿主计时暂不可用',
      'meta.waited': '已等 {duration}',
      // The finished lane shows a bare distance, not a sentence: "6小时" is
      // what the row needs; the lane head already says these are finished.
      'meta.agoMinutes': '{n}分钟',
      'meta.agoHours': '{n}小时',
      'meta.agoDays': '{n}天',
      'meta.agoWeeks': '{n}周',
      'meta.agoMonths': '{n}个月',
      'meta.agoYears': '{n}年',
      'meta.lastRun': '上次运行 {duration}',
      'state.running': '运行中',
      'state.queued': '排队 {n} 条',
      'state.notices': '{n} 条通知待注入',
      'state.pendingInput': '{n} 条输入待处理',
      'state.noticesWith': '另有 {n} 条通知待注入',
      'card.noticesHint': '这 {n} 条通知排在 next-step 队列里：对话页的排队条只显示 next-turn，所以点进去看不到；该会话下一次开一轮时会被一并读入。',
      'state.approval': '等待审批',
      'state.plan': '等待确认计划',
      'state.question': '等待回答',
      // The running lane knows when a turn parks on the person and when it
      // knocks off; both edges deserve a banner while nobody is looking. The
      // permission itself lives in the operating system, so this lane also
      // carries the guide that takes a person there.
      'notify.close': '关闭通知设置',
      'notify.entry': '通知',
      'notify.tag': '通知',
      'notify.title': '打开系统通知',
      'notify.lead': '任务完成、等你审批时弹窗提醒，不用一直盯着。',
      'notify.unsupportedTitle': '当前环境不支持系统通知',
      'notify.unsupportedLead': '这个壳没有系统通知接口，通知弹不出来；可以先去系统设置里看看通知权限。',
      'notify.openSettings': '打开系统设置',
      'notify.enable': '开启通知',
      'notify.enabling': '正在开启…',
      'notify.failed': '没打开成功，去系统设置里看一下',
      'notify.grantedTitle': '系统通知已开启',
      'notify.grantedLead': '任务完成、需要你审批时会弹窗提醒。',
      'notify.test': '发一条试试',
      'notify.toastSent': '测试通知已交给系统',
      'notify.toastFailed': '没发出去，检查系统设置',
      'notify.tested': '已发出，看看右上角',
      'notify.delivered': '系统已显示这条通知',
      'notify.silent': '系统没确认横幅；如果样式是「无」，改成「横幅」或「提醒」。',
      'notify.deniedTitle': '系统通知被关掉了',
      'notify.deniedLead': '在系统设置里允许通知，再回来刷新看板。',
      'notify.note': '系统设置 › 通知 › DeepSeek Harness（网页则是浏览器）',
      'notify.tip': '样式是「无」时只会进通知中心、不弹横幅；改成「横幅」或「提醒」即可。',
      'notify.testTitle': '任务看板 · 测试通知',
      'notify.testBody': '看到这一条，说明系统通知已经通了。',
      'notify.approvalTitle': '需要你审批：{title}',
      'notify.approvalBody': '{project} · 会话停下来等你',
      'notify.approvalBodyBare': '会话停下来等你审批',
      'notify.doneTitle': '任务完成：{title}',
      'notify.doneBody': '{project} · 用时 {duration}',
      'notify.noProject': '会话已结束',
      'col.finished': '未读',
      'col.running': '运行中',
      'col.queued': '排队中',
      'empty.finished': '工位干净得能反光，今天不欠债',
      'empty.finished.sfx': 'すっきり',
      'empty.running': '机器在午休，摸鱼没人管',
      'empty.running.sfx': 'シーン…',
      'empty.queued': '队伍空了，前面真没人',
      'empty.queued.sfx': '行列ゼロ',
      'done.clearAll': '全部标记已读',
      'menu.markUnread': '标记为未读',
      'menu.markedUnread': '已标记为未读',
      'market.tag': '插件',
      'market.install': '安装',
      'market.update': '更新',
      'market.uninstall': '卸载',
      'market.pending.install': '待安装',
      'market.pending.update': '待更新',
      'market.pending.uninstall': '待卸载',
      'market.waitingAgents': '等 {n} 个会话空闲',
      'market.waitingLock': '等安装通道空闲',
      'market.card': '插件任务：{title}',
      'schedule.tag': '定时',
      'schedule.tipActive': '定时任务 {n} 个：{titles}',
      'schedule.tipPaused': '已暂停 {n} 个：{titles}',
      'schedule.untitled': '未命名定时任务',
      'schedule.join': '、',
      'more.done': '还有 {n} 个更早的',
      'card.untitled': '未命名会话',
      'card.open': '打开会话：{title}',
      'card.openPending': '打开会话：{title}（{state}）',
      'card.openScheduled': '打开会话：{title}（{n} 个定时任务）',
      'group.title': '项目：{title}',
      'group.unfiled': '未指定项目',
      'card.noCwd': '未指定目录',
      // The lane head's onboarding: the board can only report a finish, so the
      // one control that puts it back lives in the Session's own menu.
      'guide.hint': '看过的会话怎么放回未读',
      'guide.title': '怎么把会话放回未读？',
      'guide.lead': '点开过、没时间看的，从左侧菜单就能放回来。',
      'guide.step1': '鼠标移到左侧「工作区」的会话上，点「更多」（⋯）。',
      'guide.step2': '选「标记为未读」。',
      'guide.step3': '它马上回到这个「未读」列。',
      'guide.note': '会话结束后一直可用，多久以前结束的都能放回来。',
      'guide.gotIt': '知道了',
      'guide.replay': '重播',
      'guide.close': '关闭引导',
      'guide.demo.workspace': '工作区',
      'guide.demo.more': '更多',
      'guide.demo.pin': '置顶会话',
      'guide.demo.mark': '标记为未读',
      'guide.demo.archive': '归档会话',
      'guide.demo.row1': 'Bio-GUI 功能设计',
      'guide.demo.row2': 'badcase 分析',
      'guide.demo.row3': '端砚客户档案整理',
      'guide.demo.target': '刚点开、没时间看的会话',
      'guide.demo.card': '还没看过的会话',
      'guide.demo.card2': '端砚测试报告优化与飞书同步',
      'guide.demo.card3': '用户访谈纪要整理',
      'guide.demo.col': '未读',
      // The band reports money already spent; it never asks anything of the
      // person, so every string is a reading with its unit attached.
      'band.label': '消耗',
      'band.seal': '墨',
      'band.unit': 'TOKENS 累计',
      'band.input': '输入 {n}',
      'band.output': '输出 {n}',
      'band.cache': '缓存命中 {p}%',
      'band.finished': '今日收工 {n} 个',
      'band.rate': '{rate} · {n} 个在跑',
      'band.idle': '没有会话在跑',
      'band.warming': '{n} 个在跑 · 等待结算',
      'band.bars': '最近 {n} 个会话的消耗；一根柱是一个会话，不是一天',
      'band.barMeta': '共 {tokens} tokens',
      'band.barTurns': '{n} 轮 · 共 {tokens} tokens',
      'band.barTurnsPending': '轮次读取中…',
      'band.barTurnsUnavailable': '轮次未接入',
      'band.barAgo': '最后活动于 {ago}前',
      'band.barsShort': '最近 {n} 个会话 · 点柱子打开',
      'band.barsShortNarrow': '最近 {n} 个 · 点柱打开',
      'band.barsKeys': '方向键选柱子，回车打开',
      'band.modeTotal': '累计',
      'band.modeToday': '今日',
      'band.modeToggle': '按累计或今日看柱子',
      'band.unitToday': 'TOKENS 今日',
      'band.captionToday': '今日 {n} 个会话 · 点柱打开',
      'band.captionTodayEmpty': '今天还没花 token',
      'band.barsToday': '今天 {n} 个会话的消耗；一根柱是一个会话，不是一天',
      'band.summaryToday': '今日累计 {tokens} tokens（输入 {i}、输出 {o}），缓存命中 {p}%，{n} 个会话在跑',
      'band.barToday': '{title}：今日 {tokens} tokens',
      'band.barMetaToday': '今日 {tokens} tokens',
      'band.summary': '全部会话累计 {tokens} tokens（输入 {i}、输出 {o}），缓存命中 {p}%，今日收工 {f} 个，{n} 个会话在跑',
      'band.fold': '收起消耗',
      'band.unfold': '展开消耗',
      'band.foldShort': '收起',
      'band.unfoldShort': '展开',
      'band.bar': '{title}：{tokens} tokens',
      'band.barOpen': '点击打开这个会话',
      'band.noMeter': 'token 计量未接入',
    }

    const en = {
      panel: 'Task board',
      'meta.updated': 'Updated {time}',
      'meta.hostUnavailable': 'Host timing unavailable',
      'meta.waited': 'waiting {duration}',
      'meta.agoMinutes': '{n}min',
      'meta.agoHours': '{n}h',
      'meta.agoDays': '{n}d',
      'meta.agoWeeks': '{n}w',
      'meta.agoMonths': '{n}mo',
      'meta.agoYears': '{n}y',
      'meta.lastRun': 'last run {duration}',
      'state.running': 'Running',
      'state.queued': '{n} queued',
      'state.notices': '{n} notice(s) to inject',
      'state.pendingInput': '{n} inputs pending',
      'state.noticesWith': 'plus {n} notice(s) to inject',
      'card.noticesHint': 'These {n} notices wait in the next-step queue: a Session queue strip renders next-turn only, so opening it shows nothing. The next turn claims them.',
      'state.approval': 'Waiting for approval',
      'state.plan': 'Waiting for plan review',
      'state.question': 'Waiting for an answer',
      'notify.close': 'Close notification settings',
      'notify.entry': 'Notifications',
      'notify.tag': 'Notice',
      'notify.title': 'Turn on system notifications',
      'notify.lead': 'A banner when a turn finishes or waits for approval.',
      'notify.unsupportedTitle': 'This shell cannot raise notifications',
      'notify.unsupportedLead': 'The shell has no system notification API; check the notification permission in System Settings.',
      'notify.openSettings': 'Open system settings',
      'notify.enable': 'Turn on',
      'notify.enabling': 'Turning on…',
      'notify.failed': 'Not enabled — check the system settings',
      'notify.grantedTitle': 'System notifications are on',
      'notify.grantedLead': 'You will get a banner when a turn finishes or needs your approval.',
      'notify.test': 'Send a test',
      'notify.toastSent': 'Test notification handed to the system',
      'notify.toastFailed': 'Not sent — check the system settings',
      'notify.tested': 'Sent — check the top-right corner',
      'notify.delivered': 'The system displayed it',
      'notify.silent': 'No banner confirmed; if the style is None, choose Banners or Alerts.',
      'notify.deniedTitle': 'System notifications are off',
      'notify.deniedLead': 'Allow notifications in System Settings › Notifications, then reload the board.',
      'notify.note': 'System Settings › Notifications › DeepSeek Harness (or your browser)',
      'notify.tip': 'Style “None” only files it in Notification Center; choose Banners or Alerts to see it pop.',
      'notify.testTitle': 'Task board · test notification',
      'notify.testBody': 'If you can see this, system notifications are working.',
      'notify.approvalTitle': 'Approval needed: {title}',
      'notify.approvalBody': '{project} · the session is waiting',
      'notify.approvalBodyBare': 'A session is waiting for your approval',
      'notify.doneTitle': 'Turn finished: {title}',
      'notify.doneBody': '{project} · took {duration}',
      'notify.noProject': 'Session finished',
      'col.finished': 'Unread',
      'col.running': 'Running',
      'col.queued': 'Queued',
      'empty.finished': 'Spotless desk, zero debts',
      'empty.finished.sfx': 'sukkiri',
      'empty.running': 'Lunch break, slack off',
      'empty.running.sfx': 'shiiiin…',
      'empty.queued': 'Empty queue, nobody ahead',
      'empty.queued.sfx': 'zero queue',
      'done.clearAll': 'Mark all as read',
      'menu.markUnread': 'Mark as unread',
      'menu.markedUnread': 'Marked as unread',
      'market.tag': 'Plugin',
      'market.install': 'install',
      'market.update': 'update',
      'market.uninstall': 'uninstall',
      'market.pending.install': 'Waiting to install',
      'market.pending.update': 'Waiting to update',
      'market.pending.uninstall': 'Waiting to uninstall',
      'market.waitingAgents': 'until {n} sessions are idle',
      'market.waitingLock': 'until the install slot is free',
      'schedule.tag': 'Scheduled',
      'schedule.tipActive': '{n} scheduled task(s): {titles}',
      'schedule.tipPaused': '{n} paused: {titles}',
      'schedule.untitled': 'Untitled task',
      'schedule.join': ', ',
      'more.done': '{n} older',
      'card.untitled': 'Untitled session',
      'card.open': 'Open session: {title}',
      'card.openPending': 'Open session: {title} ({state})',
      'card.openScheduled': 'Open session: {title} ({n} scheduled task(s))',
      'group.title': 'Project: {title}',
      'group.unfiled': 'No project',
      'card.noCwd': 'No directory',
      'guide.hint': 'Put a read session back into Unread',
      'guide.title': 'Put a session back into Unread',
      'guide.lead': 'Opened one, no time to read? Put it back from the left menu.',
      'guide.step1': 'Hover a session under Workspaces, then click More (⋯).',
      'guide.step2': 'Choose Mark as unread.',
      'guide.step3': 'It comes straight back to this Unread lane.',
      'guide.note': 'Available for any finished session, however long ago it ended.',
      'guide.gotIt': 'Got it',
      'guide.replay': 'Replay',
      'guide.close': 'Close the guide',
      'guide.demo.workspace': 'Workspaces',
      'guide.demo.more': 'More',
      'guide.demo.pin': 'Pin session',
      'guide.demo.mark': 'Mark as unread',
      'guide.demo.archive': 'Archive session',
      'guide.demo.row1': 'Bio-GUI feature design',
      'guide.demo.row2': 'Badcase analysis',
      'guide.demo.row3': 'Client notes cleanup',
      'guide.demo.target': 'Opened, no time to read',
      'guide.demo.card': 'Not read yet',
      'guide.demo.card2': 'Test report sync to Feishu',
      'guide.demo.card3': 'Interview notes cleanup',
      'guide.demo.col': 'Unread',
      'band.label': 'Consumption',
      'band.seal': '墨',
      'band.unit': 'TOKENS TOTAL',
      'band.input': 'in {n}',
      'band.output': 'out {n}',
      'band.cache': 'cache hit {p}%',
      'band.finished': '{n} finished today',
      'band.rate': '{rate} · {n} running',
      'band.idle': 'nothing is running',
      'band.warming': '{n} running · waiting for the next settle',
      'band.bars': 'spend of the last {n} sessions; one bar is one session, not one day',
      'band.barMeta': '{tokens} tokens',
      'band.barTurns': '{n} turns · {tokens} tokens',
      'band.barTurnsPending': 'counting turns…',
      'band.barTurnsUnavailable': 'turns unavailable',
      'band.barAgo': 'last active {ago} ago',
      'band.barsShort': 'last {n} sessions · click a bar to open',
      'band.barsShortNarrow': 'last {n} · tap a bar',
      'band.barsKeys': 'arrow keys pick a bar, Enter opens it',
      'band.modeTotal': 'Total',
      'band.modeToday': 'Today',
      'band.modeToggle': 'Read the bars as lifetime or today',
      'band.unitToday': 'TOKENS TODAY',
      'band.captionToday': 'today {n} sessions · click a bar',
      'band.captionTodayEmpty': 'nothing spent today yet',
      'band.barsToday': "today's spend of {n} sessions; one bar is one session, not one day",
      'band.summaryToday': '{tokens} tokens today ({i} in, {o} out), cache hit {p}%, {n} sessions running',
      'band.barToday': '{title}: {today} tokens today',
      'band.barMetaToday': '{today} tokens today',
      'band.summary': '{tokens} tokens across every session ({i} in, {o} out), cache hit {p}%, {f} finished today, {n} sessions running',
      'band.fold': 'Collapse consumption',
      'band.unfold': 'Expand consumption',
      'band.foldShort': 'Collapse',
      'band.unfoldShort': 'Expand',
      'band.bar': '{title}: {tokens} tokens',
      'band.barOpen': 'click to open this Session',
      'band.noMeter': 'token meter not mounted',
    }
    //#endregion


    //#region styles
    const CSS = [
      '.tb-page{width:100%;min-width:0;height:100%;min-height:0;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-size:14px;line-height:1.6;display:flex;overflow:hidden}',
      '.tb-content{flex:1;min-height:0;width:100%;max-width:1180px;margin:0 auto;padding:0 clamp(20px,3.4vw,40px) 16px;display:flex;flex-direction:column}',
      '.tb-heading{flex:none;display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:8px 16px;padding-top:28px;margin-bottom:14px}',
      '[data-platform=darwin] .tb-heading{padding-top:calc(28px + var(--dsh-frame-top-clearance,0px))}',
      '.tb-heading h1{margin:0;font-size:20px;font-weight:500;line-height:28px}',
      '.tb-clock{align-items:center;gap:10px;display:flex;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
      '.tb-warn{color:var(--dsw-alias-state-warn-primary)}',
      '.tb-board{flex:1;min-height:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;align-items:stretch}',
      // The finished lane answers "what did I miss" at a glance, so it keeps a
      // little less room than the two lanes where work is still moving.
      '.tb-board{grid-template-columns:minmax(0,0.92fr) minmax(0,1.04fr) minmax(0,1.04fr)}',
      '@media (width <= 980px){.tb-board{grid-template-columns:1fr;align-items:start;overflow-y:auto;padding-bottom:12px}.tb-colBody{overflow:visible}}',
      '.tb-col{flex-direction:column;gap:6px;min-width:0;min-height:0;display:flex}',
      '.tb-colHead{flex:none;align-items:center;gap:8px;padding:2px 2px 4px;display:flex;font-size:13px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-secondary)}',
      '.tb-colBody{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:8px;padding:2px 8px 12px 3px;scrollbar-gutter:stable;--dsh-scrollbar-width:8px;--dsh-scrollbar-thumb-border:2px}',
      // The lane already scrolls; its cards must not. Without this a column whose
      // cards add up to more than its height squeezes them instead — the card
      // keeps its border and clipped rows, so a one-row project loses half its row
      // instead of the lane gaining a scrollbar. A card's own cap (5 rows) is what
      // makes one busy project scroll inside itself.
      '.tb-colBody > *{flex:0 0 auto}',
      '.tb-colTitle{align-items:center;gap:7px;display:inline-flex}',
      '.tb-colCount{min-width:0;height:20px;padding:0 1px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:500;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);background:transparent}',
      // ── The header's notification entry ──────────────────────────────────
      // A bell beside the update time, not a switch and not a card: the four
      // permission states are one chip, and the popover it opens is where the
      // permission is actually asked for (the press must be a user gesture) and
      // where the system-settings path is written out. Keeping it in the header
      // means the running lane stays a list of work, with nothing to read past.
      '.tb-headingRight{display:flex;align-items:center;gap:10px;min-width:0}',
      '.tb-notifyWrap{position:relative;display:inline-flex;align-items:center;flex:none}',
      '.tb-notifyEntry{display:inline-flex;align-items:center;gap:7px;padding:2px 8px 2px 3px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:18px;cursor:pointer;transition:background .12s ease,color .12s ease,border-color .12s ease}',
      '.tb-notifyEntry:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tb-notifyEntry:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:2px}',
      '.tb-notifyEntry:active{transform:translateY(1px)}',
      '.tb-notifySeal{flex:none;display:grid;place-items:center;width:22px;height:22px;border-radius:5px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);color:var(--dsw-alias-brand-primary)}',
      '.tb-notifyEntry[data-state="denied"] .tb-notifySeal{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 14%,transparent);color:var(--dsw-alias-state-warn-primary)}',
      '.tb-notifyEntryLabel{white-space:nowrap}',
      // The bubble is the same manga remark the desk horn used: it springs in,
      // carries a stamp and a katakana hit, and under the Sakuga skin becomes a
      // paper panel with action lines and a halftone corner. The sfx, burst,
      // dots and slash are decoration and only paint when a skin does.
      '.tb-notifyToast{position:absolute;right:0;bottom:calc(100% + 8px);z-index:41;display:inline-flex;align-items:center;padding:5px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-overlay);box-shadow:0 8px 20px rgba(20,16,50,.16);font-size:11.5px;line-height:16px;white-space:nowrap;color:var(--dsw-alias-label-primary);animation:tb-noticeIn .3s ease-out}',
      '.tb-notifyPop{position:absolute;right:-4px;top:calc(100% + 14px);z-index:40;box-sizing:border-box;width:min(332px,calc(100vw - 48px));margin:0;padding:11px 13px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-overlay);box-shadow:0 16px 40px rgba(20,16,50,.16);color:var(--dsw-alias-label-primary);text-align:start;cursor:default;display:flex;flex-direction:column;gap:7px;animation:tb-noticeIn .46s cubic-bezier(.18,1.35,.4,1) both}',
      '@keyframes tb-noticeIn{0%{opacity:0;transform:translateY(5px) scale(.62) rotate(-4deg)}55%{opacity:1;transform:translateY(-2px) scale(1.035) rotate(.6deg)}78%{transform:translateY(0) scale(.99) rotate(-1.1deg)}100%{opacity:1;transform:translateY(0) scale(1) rotate(-.8deg)}}',
      '.tb-notifyPop:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:2px}',
      '.tb-notifyTag{position:relative;z-index:1;align-self:flex-start;display:inline-block;padding:1px 7px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);color:var(--dsw-alias-brand-primary);font-size:9px;font-weight:600;line-height:15px;letter-spacing:.06em}',
      '.tb-notifyPopTitle{position:relative;z-index:1;margin:0;padding-right:20px;font-size:13px;line-height:19px;font-weight:600}',
      '.tb-notifyPopLead{position:relative;z-index:1;margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.tb-notifyNote{position:relative;z-index:1;margin:0;padding-left:8px;border-left:2px solid var(--dsw-alias-border-l1);font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
      '.tb-notifyPopClose{position:absolute;top:6px;right:6px;z-index:2;width:22px;height:22px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;display:inline-flex;align-items:center;justify-content:center}',
      '.tb-notifyPopClose:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tb-notifyPopClose:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:1px}',
      '.tb-notifyPopFoot{position:relative;z-index:1;display:flex;align-items:center;gap:8px;justify-content:flex-end;margin-top:2px}',
      '.tb-notifySfx,.tb-notifyDots,.tb-notifySlash,.tb-notifyBurst{display:none}',
      '@media (prefers-reduced-motion: reduce){.tb-notifyPop{animation:none}}',
      '.tb-notifyBtn{box-sizing:border-box;height:26px;padding:0 12px;border-radius:8px;border:1px solid transparent;background:var(--dsw-alias-brand-primary);color:#fff;font:inherit;font-size:12px;font-weight:500;cursor:pointer}',
      '.tb-notifyBtn:hover:not(:disabled){filter:brightness(1.06)}',
      '.tb-notifyBtn:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:1px}',
      '.tb-notifyBtn:disabled{opacity:.6;cursor:default}',
      '.tb-notifyBtn.is-ghost{background:transparent;border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary)}',
      '.tb-notifyBtn.is-ghost:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);filter:none}',
      '.tb-dot{width:6px;height:6px;border-radius:50%;flex:none;display:inline-block}',
      '.tb-dot.running{background:var(--dsw-alias-brand-primary)}',
      '.tb-dot.queued{background:var(--dsw-alias-state-warn-primary)}',
      '.tb-dot.idle{background:var(--dsw-alias-state-idle-primary)}',
      // Waiting on the person is not "running": it is blocked, so it must not
      // borrow the running dot's slow breathe. The dot becomes a warning light
      // with a ring that keeps expanding out of it — a repeating "look here",
      // legible at a glance and impossible to confuse with the 2 s breathe.
      '.tb-dot.attention{background:var(--dsw-alias-state-warn-primary);position:relative}',
      '.tb-dot.attention::after{content:"";position:absolute;inset:0;border-radius:50%;border:1.5px solid var(--dsw-alias-state-warn-primary);animation:tb-ring 1.9s cubic-bezier(.25,.7,.3,1) infinite}',
      '@keyframes tb-ring{0%{transform:scale(1);opacity:.9}65%{transform:scale(2.15);opacity:.22}100%{transform:scale(2.7);opacity:0}}',
      '@media (prefers-reduced-motion: reduce){.tb-dot.attention::after{animation:none;opacity:.5;transform:scale(1.75)}}',
      // The app only resets `box-sizing` on form controls, and a Session card is
      // a `button` while a queued plugin card is a `div`: without this the
      // notice card adds its own padding + border on top of `width:100%`
      // and runs ~28px past the column edge. Both cards must measure the same.
      '.tb-card{box-sizing:border-box;width:100%;text-align:start;font:inherit;color:inherit;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:10px 12px 11px;display:flex;flex-direction:column;gap:5px;cursor:pointer;transition:background .12s ease,border-color .12s ease}',
      '.tb-card:hover{background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l2)}',
      '.tb-card:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:2px}',
      '.tb-card.live{border-color:var(--dsw-alias-border-l2)}',
      // A queued plugin operation is a notice, not a door: no press, no hover
      // lift, dashed edge so it never reads as a Session card that opens.
      '.tb-card.tb-market{cursor:default;border-style:dashed}',
      '.tb-card.tb-market:hover{background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l1)}',
      '.tb-cardTop{display:flex;align-items:center;gap:6px;min-width:0}',
      '.tb-cardTag{flex:none;height:18px;padding:0 6px;border-radius:6px;font-size:11px;line-height:17px;font-weight:500;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}',
      '.tb-cardTitle{font-size:13.5px;font-weight:500;line-height:20px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tb-cardTop .tb-cardTitle{flex:1;min-width:0}',
      '.tb-cardMeta{font-size:12px;line-height:18px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary)}',
      '.tb-cardStatus{align-items:center;gap:8px;display:flex;font-size:12px;line-height:18px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}',
      '.tb-cardStatus.live{color:var(--dsw-alias-label-primary)}',
      // The state words take whatever room is left and truncate before they push
      // the wait off the edge: two cards in one column must line their times up.
      '.tb-statusLead{flex:1 1 auto;min-width:0;display:inline-flex;align-items:center;gap:6px}',
      '.tb-statusWords{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      // The wait is quiet on purpose: it is the one figure on the card, and it
      // borrows the finished lane's tone so "6小时" means the same grey in both
      // columns — a distance already spent, never a clock still running.
      '.tb-statusWait{flex:none;margin-left:auto;color:var(--dsw-alias-label-secondary)}',
      '.tb-pulse{animation:tb-pulse 2s ease-in-out infinite}',
      '@keyframes tb-pulse{0%,100%{opacity:1}50%{opacity:.4}}',
      '@media (prefers-reduced-motion: reduce){.tb-pulse{animation:none}}',
      // A project is one card, not a caption over loose cards: the name sits in
      // its own head, the Sessions are rows inside, and the only rules are the
      // ones separating those rows — so nothing imitates a column tab.
      // A project card is capped: past the cap its rows scroll inside the card, so one
      // busy project cannot push every other project out of the lane.
      '.tb-proj{display:flex;flex-direction:column;min-width:0;max-height:calc(30px + ' + PROJ_ROWS_VISIBLE + ' * 37px + 30px);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;overflow:hidden}',
      '.tb-projHead{display:flex;align-items:center;gap:8px;padding:8px 12px 7px;font-size:13px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary)}',
      '.tb-projName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tb-projIcon{flex:none;display:inline-flex;align-items:center;color:var(--dsw-alias-label-secondary)}',
      '.tb-projCount{flex:none;min-width:18px;height:18px;padding:0 5px;border-radius:9px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:500;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}',
      '.tb-projBody{flex:1 1 auto;min-height:0;overflow-y:auto;display:flex;flex-direction:column;min-width:0;scrollbar-gutter:stable;--dsh-scrollbar-width:8px;--dsh-scrollbar-thumb-border:2px}',
      // The rows inside a project card: title on the left, load and elapsed time
      // on the right. "Running" is the lane's own word, so a row never repeats it.
      '.tb-row{display:flex;align-items:center;gap:10px;width:100%;padding:8px 12px;margin:0;border:0;background:transparent;font:inherit;color:inherit;text-align:start;cursor:pointer;transition:background .12s ease}',
      // A project card's internal rules are dashed: the header and its rows are
      // one sheet, and a dashed pencil line says "same card" where a solid rule
      // reads as a new edge between two cards.
      '.tb-row + .tb-row{border-top:1px dashed var(--dsw-alias-border-l1)}',
      '.tb-row:first-child{border-top:1px dashed var(--dsw-alias-border-l1)}',
      '.tb-row:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.tb-row:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:-2px}',
      '.tb-rowTitle{flex:1;min-width:0;font-size:13.5px;line-height:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tb-rowMeta{flex:none;display:inline-flex;align-items:center;gap:6px;font-size:12px;line-height:18px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}',
      '.tb-rowState{color:var(--dsw-alias-state-warn-primary);font-weight:500}',
      '.tb-rowAttention{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 7%,transparent)}',
      '.tb-rowAttention:hover{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 11%,transparent)}',
      '.tb-spin{flex:none;width:10px;height:10px;border-radius:50%;border:1.5px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 26%,transparent);border-top-color:var(--dsw-alias-brand-primary);animation:tb-spin .9s linear infinite}',
      '@keyframes tb-spin{to{transform:rotate(360deg)}}',
      '@media (prefers-reduced-motion: reduce){.tb-spin{animation:none;border-top-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 70%,transparent)}}',
      // An empty lane is still a place: keep the dashed frame, but let a very
      // faint manga watermark breathe behind the words — a still frame of the
      // silence, not a second paragraph of copy. Everything decorative is
      // aria-hidden and prints at 10–16% ink so it never competes with the line.
      '.tb-empty{position:relative;overflow:hidden;border:1px dashed var(--dsw-alias-border-l1);border-radius:12px;padding:16px 14px 18px;text-align:center;color:var(--dsw-alias-label-secondary);display:flex;flex-direction:column;align-items:center}',
      '.tb-emptyArt{position:absolute;inset:0;pointer-events:none;overflow:hidden;border-radius:11px}',
      '.tb-emptySfx{position:absolute;right:9px;top:4px;font-family:"Chalkboard SE","Comic Sans MS","Arial Rounded MT Bold",system-ui,sans-serif;font-size:21px;font-weight:800;line-height:1.1;letter-spacing:.01em;color:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);transform:rotate(-6deg);white-space:nowrap;user-select:none}',
      '.tb-emptyScreen{position:absolute;left:-18px;bottom:-30px;width:140px;height:104px;background-image:radial-gradient(circle at 1px 1px,color-mix(in srgb,var(--dsw-alias-label-primary) 15%,transparent) 1px,transparent 1.6px);background-size:9px 9px;-webkit-mask-image:radial-gradient(closest-side,#000,transparent 74%);mask-image:radial-gradient(closest-side,#000,transparent 74%)}',
      '.tb-emptyDoodle{position:relative;width:34px;height:34px;margin-bottom:7px;color:color-mix(in srgb,var(--dsw-alias-label-primary) 24%,transparent)}',
      '.tb-emptyText{position:relative;display:block;max-width:100%;font-size:13.5px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary);white-space:nowrap}',
      '.tb-more{padding:2px 4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.tb-projMore{flex:none;padding:7px 12px;font-size:12px;line-height:16px;color:var(--dsw-alias-label-secondary);border-top:1px dashed var(--dsw-alias-border-l1)}',
      '.tb-dot.finished{background:var(--dsw-alias-label-primary)}',
      // The finished lane is a handoff list: its header carries the one bulk
      // control — the broom that puts every row away at once.
      '.tb-colActions{margin-left:auto;display:inline-flex;align-items:center;gap:2px}',
      '.tb-sweep{flex:none;width:22px;height:22px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:background .12s ease,color .12s ease}',
      '.tb-sweep:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tb-sweep:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:1px}',
      '.tb-sweep:disabled{opacity:.32;cursor:default}',
      // ── The unread lane's onboarding ──────────────────────────────────────
      // The board cannot put a finished Session back into this lane by itself —
      // the item that does lives in the Session's own menu, in the sidebar. The
      // lane head therefore carries a hint, and the hint opens a miniature of
      // the two places that matter: the Workspaces list on the left and this
      // lane on the right. The scene plays the whole gesture on a loop, so the
      // three sentences and the picture never describe different things.
      '.tb-hintWrap{position:relative;display:inline-flex;align-items:center;flex:none}',
      '.tb-hint{flex:none;width:20px;height:20px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-label-secondary);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;position:relative;transition:background .12s ease,color .12s ease}',
      '.tb-hint:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tb-hint:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:1px}',
      '.tb-hint.is-open{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      // Until the guide has been opened once the glyph keeps a slow ring: the
      // same "look here" grammar a waiting row uses, at a calmer tempo.
      '.tb-hint.is-new::after{content:"";position:absolute;inset:1px;border-radius:50%;border:1.5px solid var(--dsw-alias-brand-primary);animation:tb-hintRing 2.4s cubic-bezier(.25,.7,.3,1) infinite;pointer-events:none}',
      '@keyframes tb-hintRing{0%{transform:scale(.92);opacity:.8}70%{transform:scale(1.9);opacity:.14}100%{transform:scale(2.15);opacity:0}}',
      '@media (prefers-reduced-motion: reduce){.tb-hint.is-new::after{animation:none;opacity:.4;transform:scale(1.55)}}',
      '.tb-guide{position:absolute;top:calc(100% + 9px);left:-6px;z-index:40;box-sizing:border-box;width:360px;max-width:calc(100vw - 40px);max-height:min(560px,calc(100dvh - 156px));overflow-y:auto;padding:13px 14px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:0 16px 38px rgba(20,16,50,.18),0 2px 6px rgba(20,16,50,.08);display:flex;flex-direction:column;gap:10px;cursor:default;animation:tb-guideIn .16s ease-out}',
      '@keyframes tb-guideIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}',
      '@media (prefers-reduced-motion: reduce){.tb-guide{animation:none}}',
      '.tb-guideHead{display:flex;align-items:flex-start;gap:8px}',
      '.tb-guideTitle{flex:1;min-width:0;font-size:13.5px;line-height:19px;font-weight:600}',
      '.tb-guideClose{flex:none;width:22px;height:22px;margin:-2px -4px 0 0;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;display:inline-flex;align-items:center;justify-content:center}',
      '.tb-guideClose:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tb-guideClose:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:1px}',
      '.tb-guideLead{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.tb-guideSteps{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}',
      '.tb-guideStep{display:flex;align-items:flex-start;gap:8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);transition:color .18s ease}',
      '.tb-guideNum{flex:none;width:16px;height:16px;margin-top:1px;border-radius:50%;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);transition:background .18s ease,color .18s ease,border-color .18s ease}',
      '.tb-guideStep.is-active{color:var(--dsw-alias-label-primary)}',
      '.tb-guideStep.is-active .tb-guideNum{background:var(--dsw-alias-brand-primary);border-color:transparent;color:#fff}',
      '.tb-guideNote{margin:0;padding-left:8px;border-left:2px solid var(--dsw-alias-border-l1);font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary)}',
      '.tb-guideFoot{display:flex;align-items:center;gap:8px;justify-content:flex-end}',
      '.tb-guideBtn{box-sizing:border-box;height:26px;padding:0 12px;border-radius:8px;border:1px solid transparent;background:var(--dsw-alias-brand-primary);color:#fff;font:inherit;font-size:12px;font-weight:500;cursor:pointer}',
      '.tb-guideBtn:hover{filter:brightness(1.06)}',
      '.tb-guideBtn:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:1px}',
      '.tb-guideBtn.ghost{background:transparent;border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary)}',
      '.tb-guideBtn.ghost:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);filter:none}',
      // The stage is a fixed miniature, so every element inside it is placed in
      // pixels rather than in flow: the pointer, the copy of the row that flies
      // across, and the menu anchor all have to agree on the same coordinates
      // for the gesture to read as one movement.
      '.tb-demo{position:relative;flex:none;width:100%;height:182px;border-radius:12px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);overflow:hidden;user-select:none;pointer-events:none}',
      '.tb-demoPane{position:absolute;top:10px;height:160px;border-radius:9px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);box-sizing:border-box}',
      '.tb-demoSide{left:8px;width:190px;padding:7px 8px;display:flex;flex-direction:column;gap:5px}',
      '.tb-demoCol{right:8px;width:120px;padding:7px 8px;display:flex;flex-direction:column;gap:5px}',
      '.tb-demoCaption{font-size:8px;line-height:11px;font-weight:600;letter-spacing:.06em;color:var(--dsw-alias-label-secondary)}',
      '.tb-demoHead{display:flex;align-items:center;gap:3px;height:11px;font-size:8px;line-height:11px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-label-secondary)}',
      '.tb-demoDot{flex:none;width:4px;height:4px;border-radius:50%;background:var(--dsw-alias-label-primary)}',
      '.tb-demoRow{position:relative;box-sizing:border-box;height:26px;flex:none;display:flex;align-items:center;gap:4px;padding:0 6px;border-radius:6px;font-size:9.5px;line-height:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;transition:background .2s ease,opacity .3s ease,color .2s ease}',
      '.tb-demoRowTitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}',
      '.tb-demoRow.is-target{color:var(--dsw-alias-label-primary)}',
      '[data-phase="1"] .tb-demoRow.is-target,[data-phase="2"] .tb-demoRow.is-target,[data-phase="3"] .tb-demoRow.is-target{background:var(--dsw-alias-interactive-bg-hover)}',
      '[data-phase="4"] .tb-demoRow.is-target{opacity:.45}',
      '.tb-demoMore{flex:none;width:18px;height:18px;border-radius:5px;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);opacity:0;transform:scale(.8);transition:opacity .18s ease,transform .18s ease,box-shadow .18s ease}',
      '[data-phase="1"] .tb-demoMore,[data-phase="2"] .tb-demoMore,[data-phase="3"] .tb-demoMore{opacity:1;transform:none}',
      '[data-phase="1"] .tb-demoMore{box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 20%,transparent)}',
      '.tb-demoMoreTip{position:absolute;right:26px;top:5px;padding:1px 4px;border-radius:3px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-1);font-size:7.5px;line-height:10px;font-weight:600;opacity:0;transition:opacity .18s ease}',
      '[data-phase="1"] .tb-demoMoreTip,[data-phase="2"] .tb-demoMoreTip{opacity:1}',
      // The menu drops out of the ⋯ button and covers both panes, the way the
      // real menu does: it is anchored to the row, not to the lane.
      '.tb-demoMenu{position:absolute;left:112px;top:92px;width:150px;padding:4px;box-sizing:border-box;border-radius:8px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);box-shadow:0 10px 24px rgba(20,16,50,.18);display:flex;flex-direction:column;gap:1px;opacity:0;transform:translateY(-5px) scale(.98);transform-origin:top left;transition:opacity .18s ease,transform .18s ease}',
      '[data-phase="2"] .tb-demoMenu,[data-phase="3"] .tb-demoMenu{opacity:1;transform:none}',
      '.tb-demoItem{display:flex;align-items:center;gap:5px;height:22px;padding:0 6px;border-radius:5px;font-size:9px;line-height:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap;transition:background .16s ease,color .16s ease,box-shadow .16s ease}',
      '.tb-demoItem.is-hot{color:var(--dsw-alias-label-primary);font-weight:600}',
      '[data-phase="2"] .tb-demoItem.is-hot{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent);box-shadow:inset 0 0 0 1.5px var(--dsw-alias-brand-primary)}',
      '[data-phase="3"] .tb-demoItem.is-hot{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 24%,transparent)}',
      '.tb-demoCard{position:absolute;left:8px;top:23px;box-sizing:border-box;width:102px;height:26px;display:flex;align-items:center;padding:0 6px;border-radius:6px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);font-size:9px;line-height:12px;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:top .34s cubic-bezier(.3,.8,.3,1)}',
      '.tb-demoCard.slot2{top:54px}',
      '.tb-demoCard.slot3{top:85px}',
      // The marked Session returns to the head of the lane, so every card
      // below it moves down one slot while the copy is still in the air.
      '[data-phase="4"] .tb-demoCard.slot1{top:54px}',
      '[data-phase="4"] .tb-demoCard.slot2{top:85px}',
      '[data-phase="4"] .tb-demoCard.slot3{top:116px}',
      '.tb-demoCount{margin-left:auto;display:inline-flex;align-items:center;justify-content:center;min-width:12px;height:12px;padding:0 3px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);font-size:7.5px;font-weight:600;font-variant-numeric:tabular-nums;transition:transform .25s cubic-bezier(.2,1.5,.4,1),background .25s ease}',
      '[data-phase="4"] .tb-demoCount{transform:scale(1.25);background:var(--dsw-alias-brand-primary);color:#fff}',
      // The travelling copy of the row: it leaves the sidebar's list and lands
      // as the lane's newest card, which is the whole point of the item.
      '.tb-demoGhost{position:absolute;left:17px;top:64px;width:172px;box-sizing:border-box;height:26px;display:flex;align-items:center;padding:0 6px;border-radius:6px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-brand-primary);box-shadow:0 3px 10px rgba(20,16,50,.14);font-size:9px;line-height:12px;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:0;z-index:5;transition:left .62s cubic-bezier(.35,.7,.25,1),top .62s cubic-bezier(.35,.7,.25,1),width .62s cubic-bezier(.35,.7,.25,1),opacity .2s ease}',
      '[data-phase="4"] .tb-demoGhost{left:213px;top:33px;width:102px;opacity:1}',
      '.tb-demoCursor{position:absolute;left:0;top:0;width:12px;height:15px;z-index:6;opacity:0;transform:translate(70px,148px);transition:transform .58s cubic-bezier(.3,.8,.25,1),opacity .2s ease}',
      '[data-phase="1"] .tb-demoCursor{opacity:1;transform:translate(176px,84px)}',
      '[data-phase="2"] .tb-demoCursor,[data-phase="3"] .tb-demoCursor{opacity:1;transform:translate(124px,126px)}',
      '@media (prefers-reduced-motion: reduce){.tb-demoCursor{display:none}}',
      // The finished lane is a handoff list: a filled dot instead of a turning
      // light, and a whole row that reads as one line — title on the left, a
      // bare distance ("6小时") on the right. The row is the only control;
      // there is no separate dismiss.
      '.tb-fin{display:flex;align-items:center;gap:10px;width:100%;min-width:0;padding:8px 12px;margin:0;border:0;border-top:1px dashed var(--dsw-alias-border-l1);background:transparent;font:inherit;color:inherit;text-align:start;cursor:pointer;transition:background .12s ease}',
      '.tb-fin:first-child{border-top:0}',
      '.tb-fin:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.tb-fin:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:-2px}',
      '.tb-finMark{flex:none;width:10px;height:10px;border-radius:50%;background:var(--dsw-alias-brand-primary)}',
      '.tb-visuallyHidden{clip:rect(0 0 0 0);white-space:nowrap;width:1px;height:1px;position:absolute;overflow:hidden}',
      // ── The consumption band ──────────────────────────────────────────────
      // The bottom of the page is one sheet of paper with an ink wash under it,
      // and the token figures are printed on that wash rather than in a panel of
      // their own. The wash answers "how much has this machine used", the lanes
      // above answer "what is it doing": two questions, one page, no frame
      // between them. Everything in the ground layer is decoration and never
      // takes a pointer; the reading itself is ordinary text.
      // The band itself does not clip: the hover card rises above the strip, and
      // the ink ground already has its own overflow:hidden, so the watermark and
      // ripples stay inside their layer while the card can float over the board.
      '.tb-band{position:relative;flex:none;box-sizing:border-box;height:134px;margin-top:10px;overflow:visible;display:flex;align-items:flex-end;justify-content:space-between;gap:24px;padding:0 2px 14px 0;transition:height .2s ease}',
      '.tb-band.is-folded{height:47px;padding-bottom:8px}',
      '.tb-bandGround{position:absolute;inset:0;overflow:hidden;pointer-events:none;user-select:none}',
      // The screen has no top edge: it comes up out of the paper instead of
      // starting on a line, so the feather runs almost the whole band (82% =
      // 110px, eight of its ten 13px rows) and only the last rows sit at full
      // ink. It hangs on this static frame rather than on `.tb-dots`: the dots
      // translate, and a mask riding along would drag its own edge and break
      // the 26px loop seam. The frame also keeps the feather off the ink wash,
      // which shares the ground.
      '.tb-dotsScreen{position:absolute;inset:0;overflow:hidden;-webkit-mask-image:linear-gradient(180deg,transparent 0,rgba(0,0,0,.14) 18%,rgba(0,0,0,.42) 39.4%,rgba(0,0,0,.75) 60.7%,#000 82%);mask-image:linear-gradient(180deg,transparent 0,rgba(0,0,0,.14) 18%,rgba(0,0,0,.42) 39.4%,rgba(0,0,0,.75) 60.7%,#000 82%)}',
      // A 13px dot screen that drifts two full tiles over a minute: slow enough
      // to be a texture rather than a pattern, and a transform, not a
      // background-position, so a compositor thread owns it. It carries no mask
      // of its own; the frame above fades it.
      '.tb-dots{position:absolute;inset:-80px 0 0 0;background-image:radial-gradient(circle at 1px 1px,color-mix(in srgb,var(--dsw-alias-label-primary) 19%,transparent) 1px,transparent 1.7px);background-size:13px 13px;animation:tb-drift 60s linear infinite;will-change:transform}',
      '@keyframes tb-drift{to{transform:translate3d(26px,26px,0)}}',
      '.tb-blob{position:absolute;border-radius:50%;filter:blur(26px);opacity:.55;will-change:transform}',
      '.tb-blob1{left:1%;bottom:-130px;width:430px;height:210px;background:radial-gradient(closest-side,color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent),transparent 72%);animation:tb-bob 34s ease-in-out infinite}',
      '.tb-blob2{left:54%;bottom:-150px;width:470px;height:220px;background:radial-gradient(closest-side,color-mix(in srgb,var(--dsw-alias-label-primary) 12%,transparent),transparent 72%);animation:tb-bob 47s ease-in-out infinite reverse}',
      '@keyframes tb-bob{50%{transform:translate3d(26px,-12px,0) scale(1.05)}}',
      // One ripple per settled handoff: a drop of ink where the water line is.
      '.tb-ripple{position:absolute;bottom:-11px;width:12px;height:12px;margin-left:-6px;border-radius:50%;border:1.5px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 60%,transparent);opacity:0;animation:tb-ripple 1.7s cubic-bezier(.2,.55,.25,1) forwards;pointer-events:none}',
      '@keyframes tb-ripple{0%{transform:scale(.35);opacity:.36}70%{opacity:.13}100%{transform:scale(5.4);opacity:0}}',
      '.tb-bandMain{position:relative;display:flex;align-items:flex-end;gap:14px;min-width:0}',
      '.tb-seal{flex:none;width:40px;height:40px;margin-bottom:4px;border:2px solid color-mix(in srgb,var(--dsw-alias-label-primary) 40%,transparent);border-radius:4px;display:grid;place-items:center;font-size:19px;font-weight:600;line-height:1;color:var(--dsw-alias-label-primary);transform:rotate(-2deg)}',
      '.tb-reading{min-width:0;display:flex;flex-direction:column;gap:4px}',
      '.tb-bandDate{font-size:12px;line-height:16px;letter-spacing:.06em;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
      '.tb-bandNumRow{display:flex;align-items:baseline;gap:8px;min-width:0}',
      '.tb-bandNum{font-size:40px;font-weight:600;line-height:1;letter-spacing:-.02em;font-variant-numeric:tabular-nums}',
      '.tb-bandUnit{font-size:10.5px;letter-spacing:.1em;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
      '.tb-bandSub{display:flex;flex-wrap:wrap;gap:2px 14px;margin-top:3px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
      '.tb-bandSub b{font-weight:500;color:var(--dsw-alias-label-primary)}',
      // The shell parks its own floating capsule (the clock-out pill) in the
      // window's bottom-right corner, and that corner is inside this band. The
      // strip stops short of it instead of drawing under a control the board
      // does not own; the reserved lane stays empty paper.
      '.tb-bandSide{position:relative;flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:8px;min-width:0;margin-inline-end:150px}',
      '.tb-barsWrap{position:relative;display:flex;flex-direction:column;align-items:flex-end;gap:5px;min-width:0}',
      '.tb-bars{display:flex;align-items:flex-end;gap:2px;height:44px}',
      '.tb-barsCap{display:flex;align-items:center;gap:7px;font-size:10.5px;line-height:14px;letter-spacing:.04em;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
      '.tb-capText{white-space:nowrap}',
      // 累计 / 今日: two chips, the active one in brand ink, on the caption
      // line because that is where the strip already explains itself.
      '.tb-modes{display:inline-flex;align-items:center;gap:2px}',
      '.tb-mode{padding:1px 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:10.5px;line-height:14px;letter-spacing:.04em;cursor:pointer;transition:background .12s ease,color .12s ease,border-color .12s ease}',
      '.tb-mode:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tb-mode.is-on{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 38%,transparent);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);color:var(--dsw-alias-brand-primary);font-weight:600}',
      '.tb-mode:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:1px}',
      // A bar is a control, not a decoration: the hit area is the full column
      // height so a 2px stub is still clickable, and the visible fill is a child
      // that keeps the grow-in animation. 5px was a fine mark and a terrible
      // target; 8px is the narrowest width that reads as a click without
      // stealing room from the reading.
      '.tb-barHit{position:relative;display:flex;align-items:flex-end;width:8px;height:44px;padding:0;border:0;border-radius:2px;background:transparent;cursor:pointer;transition:background .12s ease,transform .12s ease}',
      // The lift is what makes a 2px stub legible as "this one": the column
      // rises two pixels and the fill brightens a step.
      '.tb-barHit:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent);transform:translateY(-2px)}',
      '.tb-barHit:hover .tb-barFill{filter:brightness(1.18)}',
      '.tb-barHit:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:1px}',
      '.tb-barFill{display:block;width:100%;height:var(--tb-bar-h,2px);border-radius:1px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 26%,transparent);transform-origin:bottom;transition:height .5s ease;animation:tb-barIn .55s cubic-bezier(.2,.9,.2,1) both}',
      '.tb-barHit.is-hot .tb-barFill{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 72%,transparent)}',
      '.tb-barHit.is-empty .tb-barFill{background:color-mix(in srgb,var(--dsw-alias-label-primary) 11%,transparent)}',
      '@keyframes tb-barIn{from{transform:scaleY(.12);opacity:.25}}',
      // The strip's own readout: a native `title` needs a second of stillness on
      // a narrow target and shows nothing at all in some shells, so hovering (or
      // focusing) a bar paints a card above the strip instead — title, exact
      // count, and how long ago that Session last ran. It used to sit to the left
      // of the strip, which at 1100px landed on top of the input/output reading;
      // above the caption is empty paper at every width.
      '.tb-barTip{position:absolute;right:24px;bottom:calc(100% + 6px);max-width:276px;padding:7px 10px;border-radius:10px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);box-shadow:0 8px 20px rgba(20,16,50,.14);display:flex;flex-direction:column;gap:1px;pointer-events:none;animation:tb-tipIn .14s ease-out}',
      '@keyframes tb-tipIn{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}',
      '.tb-barTipTitle{display:block;max-width:256px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:17px;font-weight:500;color:var(--dsw-alias-label-primary)}',
      '.tb-barTipMeta{display:block;font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.tb-bandRate{display:inline-flex;align-items:center;gap:7px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
      '.tb-ember{flex:none;width:7px;height:7px;border-radius:50%;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 80%,transparent);animation:tb-ember 1.6s ease-out infinite}',
      '.tb-ember.is-off{animation:none;opacity:.4}',
      '@keyframes tb-ember{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,transparent)}100%{box-shadow:0 0 0 9px transparent}}',
      // A word, not just a chevron: a bare arrow sitting between the big number
      // and its unit read like a picker for the unit. "收起" says what it does.
      '.tb-fold{position:relative;flex:none;align-self:center;height:22px;margin-bottom:3px;padding:0 7px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;display:inline-flex;align-items:center;gap:5px;transition:background .12s ease,color .12s ease}',
      '.tb-foldText{font-size:11px;line-height:1;letter-spacing:.02em;white-space:nowrap}',
      '.tb-fold:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tb-fold:focus-visible{outline:2px solid var(--dsw-focus-ring-color);outline-offset:1px}',
      '.tb-band.is-folded .tb-seal,.tb-band.is-folded .tb-bandSub,.tb-band.is-folded .tb-bars,.tb-band.is-folded .tb-barsCap{display:none}',
      '.tb-band.is-folded .tb-bandMain{align-items:baseline;gap:10px}',
      '.tb-band.is-folded .tb-reading{flex-direction:row;align-items:baseline;gap:10px}',
      '.tb-band.is-folded .tb-bandNum{font-size:23px}',
      '.tb-band.is-folded .tb-bandUnit{font-size:10px}',
      '.tb-band.is-folded .tb-bandDate{font-size:12px}',
      '.tb-band.is-folded .tb-bandSide{flex-direction:row;align-items:center;gap:14px}',
      '@media (width <= 1220px){.tb-bandSide{margin-inline-end:112px}}',
      '@media (width <= 760px){.tb-band{gap:12px;height:120px}.tb-bandNum{font-size:32px}.tb-bandSide{margin-inline-end:0;gap:5px}.tb-barHit{width:7px}.tb-bars{gap:1px}.tb-barsCap{font-size:10px;line-height:13px}}',
      '@media (prefers-reduced-motion: reduce){.tb-dots,.tb-blob,.tb-ember,.tb-barFill,.tb-barTip{animation:none}.tb-ripple{display:none}.tb-band{transition:none}.tb-barFill{transition:none}.tb-barHit{transition:none}.tb-barHit:hover{transform:none}}',
      // The header raises its own stacking context so the notification popover
      // and the lane-head guides paint above the cards that scroll under them.
      '.tb-heading{position:relative;z-index:8}',
      '.tb-headingTitle{display:flex;align-items:center;gap:12px;min-width:0}',
      // ── Drawn surfaces ────────────────────────────────────────────────────
      // When the active skin paints (the Sakuga skin declares --sk-* on <body>),
      // the board stops painting its own paper and takes the skin's grammar: 2px
      // ink outline, a cast shadow with no blur, and a press that squashes the
      // card. Everything else is unchanged, so a neutral theme keeps flat cards.
      '.tb-cel{background:transparent}',
      '.tb-cel .tb-heading h1{font-weight:600;letter-spacing:.01em}',
      '.tb-cel .tb-colHead{color:var(--sk-ink);border-bottom:1.5px solid color-mix(in srgb,var(--sk-ink) 30%,transparent);padding-bottom:8px;margin-bottom:2px}',
      '.tb-cel .tb-colCount{color:var(--sk-ink);background:transparent;border:0;box-shadow:none;font-weight:600}',
      // The three lane heads are read as a legend, so their figures carry the
      // lane's own accent instead of one shared ink: rose for the handoff list,
      // violet for what is moving, amber for what is only waiting. The ink frame
      // stays on all three — this is the count on a tab, not a figure on paper.
      '.tb-cel .tb-col[data-kind="finished"] .tb-colCount{color:color-mix(in srgb,var(--sk-pink) 66%,var(--sk-ink))}',
      '.tb-cel .tb-col[data-kind="running"] .tb-colCount{color:var(--sk-line)}',
      '.tb-cel .tb-col[data-kind="queued"] .tb-colCount{color:var(--dsw-alias-state-warn-primary)}',
      '.tb-cel .tb-card{border:var(--sk-outline);border-color:var(--sk-ink);border-radius:12px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--sk-cel-shadow-sm);transition:box-shadow 160ms cubic-bezier(.2,1.3,.4,1),transform 160ms cubic-bezier(.2,1.3,.4,1),background .12s ease}',
      '.tb-cel .tb-card:hover{background:var(--dsw-alias-bg-layer-1);box-shadow:5px 5px 0 var(--sk-cast);transform:translate(-1px,-1px)}',
      '.tb-cel .tb-card.live{border-color:var(--sk-ink)}',
      '.tb-cel .tb-card.live:hover{box-shadow:5px 5px 0 var(--sk-pink)}',
      '.tb-cel .tb-card:active{transform:translate(2px,3px) scale(1.01,.985)}',
      '.tb-cel .tb-card.live{box-shadow:4px 4px 0 var(--sk-pink)}',
      '.tb-cel .tb-card:active{box-shadow:1px 1px 0 var(--sk-cast)}',
      '.tb-cel .tb-card.live:active{box-shadow:1px 1px 0 var(--sk-pink)}',

      '.tb-cel .tb-cardTitle{color:var(--sk-ink)}',
      '.tb-cel .tb-cardTag{color:var(--sk-ink);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--sk-ink)}',
      // Painted but still not a door: the market card keeps its dashed edge and
      // refuses the hover lift and the press, which only Session cards may offer.
      '.tb-cel .tb-card.tb-market{border-style:dashed;box-shadow:3px 3px 0 var(--sk-cast)}',
      '.tb-cel .tb-card.tb-market:hover{box-shadow:3px 3px 0 var(--sk-cast);transform:none}',
      '.tb-cel .tb-card.tb-market:active{box-shadow:3px 3px 0 var(--sk-cast);transform:none}',
      '.tb-cel .tb-dot{border:1px solid var(--sk-ink)}',
      '.tb-cel .tb-proj{border:var(--sk-outline);border-color:var(--sk-ink);border-radius:12px;background:var(--dsw-alias-bg-layer-1);box-shadow:var(--sk-cel-shadow-sm)}',
      '.tb-cel .tb-projHead{color:var(--sk-ink);font-weight:600;padding:9px 12px 6px}',
      '.tb-cel .tb-projIcon{color:color-mix(in srgb,var(--sk-ink) 78%,transparent)}',
      // The count on a project card is a pencil figure written in the corner,
      // not a control: no frame, no cast, and a comic hand so the header reads
      // "one project, N sessions" instead of "a badge". One colour for every
      // card — the columns already own the three lane accents.
      '.tb-cel .tb-projCount{color:var(--sk-ink);background:transparent;border:0;box-shadow:none;padding:0 2px 0 0;min-width:0;height:auto;font-family:"Chalkboard SE","Comic Sans MS","Arial Rounded MT Bold","Sakuga Display",system-ui,sans-serif;font-size:12px;font-weight:700;line-height:1;font-variant-numeric:normal;letter-spacing:.02em}',
      '.tb-cel .tb-row + .tb-row,.tb-cel .tb-row:first-child{border-top:1.5px dashed color-mix(in srgb,var(--sk-ink) 26%,transparent)}',
      '.tb-cel .tb-row:hover{background:color-mix(in srgb,var(--sk-ink) 6%,transparent)}',
      '.tb-cel .tb-row:focus-visible{outline:2px solid var(--sk-ink);outline-offset:-3px}',
      '.tb-cel .tb-spin{border-color:color-mix(in srgb,var(--sk-ink) 22%,transparent);border-top-color:var(--sk-ink)}',
      '.tb-cel .tb-rowAttention{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 13%,transparent)}',
      '.tb-cel .tb-rowAttention:hover{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 18%,transparent)}',
      '.tb-cel .tb-empty{border:1.5px dashed color-mix(in srgb,var(--sk-ink) 32%,transparent);background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 55%,transparent)}',
      '.tb-cel .tb-notifyEntry{padding:0;border:0;background:transparent;color:var(--sk-ink);gap:8px}',
      '.tb-cel .tb-notifyEntry:hover{background:transparent;color:var(--sk-ink)}',
      '.tb-cel .tb-notifyEntry:active{transform:none}',
      '.tb-cel .tb-notifySeal{width:28px;height:28px;border:var(--sk-outline);border-color:var(--sk-ink);border-radius:3px;background:var(--dsw-alias-bg-layer-1);color:var(--sk-pink);box-shadow:2px 2px 0 var(--sk-cast);transform:rotate(-4deg);transition:transform 160ms cubic-bezier(.2,1.3,.4,1),box-shadow 160ms cubic-bezier(.2,1.3,.4,1)}',
      '.tb-cel .tb-notifyEntry:hover .tb-notifySeal{transform:rotate(2deg) translate(-1px,-1px);box-shadow:4px 4px 0 var(--sk-pink)}',
      '.tb-cel .tb-notifyEntry:active .tb-notifySeal{transform:translate(2px,2px) rotate(-1deg);box-shadow:0 0 0 transparent}',
      '.tb-cel .tb-notifyEntry[data-state="denied"] .tb-notifySeal{color:var(--dsw-alias-state-warn-primary)}',
      '.tb-cel .tb-notifyEntryLabel{font-family:"Chalkboard SE","Comic Sans MS","Arial Rounded MT Bold","Sakuga Display",system-ui,sans-serif;font-size:11px;font-weight:700;line-height:16px;color:var(--sk-ink)}',
      '.tb-cel .tb-notifyPop{right:-4px;width:min(348px,calc(100vw - 48px));padding:12px 14px 13px;border:var(--sk-outline);border-color:var(--sk-ink);border-radius:3px 15px 15px 15px;background:var(--sk-paper);box-shadow:7px 7px 0 var(--sk-pink);color:var(--sk-ink);gap:6px}',
      '.tb-cel .tb-notifyPop::before{content:"";position:absolute;right:22px;top:-9px;width:14px;height:14px;background:var(--sk-paper);border-left:2px solid var(--sk-ink);border-top:2px solid var(--sk-ink);transform:rotate(45deg)}',
      '.tb-cel .tb-notifyTag{padding:0 6px;border-radius:0;background:var(--sk-ink);color:var(--sk-paper);font-family:"Chalkboard SE","Comic Sans MS",system-ui,sans-serif;font-size:9.5px;font-weight:700;line-height:17px;letter-spacing:.04em;transform:rotate(-1.5deg);box-shadow:2px 2px 0 var(--sk-cast)}',
      '.tb-cel .tb-notifyPopTitle{margin-top:5px;padding-right:22px;font-size:13.5px;line-height:1.55;font-weight:700;color:var(--sk-ink)}',
      '.tb-cel .tb-notifyPopLead{color:color-mix(in srgb,var(--sk-ink) 82%,transparent);font-size:12px;line-height:1.6;font-weight:600}',
      '.tb-cel .tb-notifyNote{border-left:2px solid color-mix(in srgb,var(--sk-ink) 30%,transparent);color:color-mix(in srgb,var(--sk-ink) 70%,transparent);font-weight:600}',
      '.tb-cel .tb-notifySfx{display:block;position:absolute;right:28px;top:-21px;z-index:2;color:var(--sk-pink);font-family:"Hiragino Kaku Gothic ProN","Yu Gothic","Noto Sans JP",system-ui,sans-serif;font-size:21px;font-weight:800;line-height:1;letter-spacing:.02em;text-shadow:2px 2px 0 var(--sk-ink);-webkit-text-stroke:1px var(--sk-ink);transform:rotate(-6deg);pointer-events:none;animation:tb-noticeSfx .58s cubic-bezier(.2,1.5,.4,1) both}',
      '@keyframes tb-noticeSfx{0%{opacity:0;transform:scale(.2) rotate(-18deg)}62%{opacity:1;transform:scale(1.16) rotate(3deg)}100%{opacity:1;transform:scale(1) rotate(-6deg)}}',
      '.tb-cel .tb-notifyDots{display:block;position:absolute;right:7px;bottom:7px;width:58px;height:28px;background-image:radial-gradient(circle at 1px 1px,color-mix(in srgb,var(--sk-ink) 32%,transparent) 1px,transparent 1.6px);background-size:5px 5px;opacity:.7;pointer-events:none;-webkit-mask-image:linear-gradient(160deg,transparent 8%,#000 90%);mask-image:linear-gradient(160deg,transparent 8%,#000 90%)}',
      '.tb-cel .tb-notifySlash{display:block;position:absolute;left:-19px;top:22px;width:14px;height:5px;background:var(--sk-pink);transform:skewX(-34deg);box-shadow:0 10px 0 var(--sk-pink),0 20px 0 var(--sk-ink);pointer-events:none;animation:tb-noticeSlash .42s ease-out both}',
      '@keyframes tb-noticeSlash{0%{opacity:0;transform:skewX(-34deg) translateX(12px)}60%{opacity:1}100%{opacity:1;transform:skewX(-34deg) translateX(0)}}',
      '.tb-cel .tb-notifyBurst{display:block;position:absolute;right:-30px;top:14px;width:300px;height:300px;z-index:0;background:repeating-conic-gradient(from 2deg,color-mix(in srgb,var(--sk-ink) 40%,transparent) 0 1.1deg,transparent 1.1deg 8.4deg);-webkit-mask-image:radial-gradient(circle at 58% 36%,transparent 0 34%,#000 62%,transparent 78%);mask-image:radial-gradient(circle at 58% 36%,transparent 0 34%,#000 62%,transparent 78%);opacity:0;pointer-events:none;animation:tb-noticeBurst .72s ease-out both}',
      '@keyframes tb-noticeBurst{0%{opacity:0;transform:scale(.45) rotate(-5deg)}30%{opacity:.64}100%{opacity:0;transform:scale(1.12) rotate(5deg)}}',
      '.tb-cel .tb-notifyPopClose{color:var(--sk-ink)}',
      '.tb-cel .tb-notifyPopClose:hover{background:color-mix(in srgb,var(--sk-ink) 10%,transparent);color:var(--sk-ink)}',
      '@media (prefers-reduced-motion: reduce){.tb-cel .tb-notifySfx,.tb-cel .tb-notifySlash{animation:none}.tb-cel .tb-notifyBurst{animation:none;display:none}}',
      '.tb-cel .tb-emptySfx{color:color-mix(in srgb,var(--sk-ink) 15%,transparent)}',
      '.tb-cel .tb-emptyDoodle{color:color-mix(in srgb,var(--sk-ink) 17%,transparent)}',
      '.tb-cel .tb-more{color:var(--dsw-alias-label-secondary)}',
      '.tb-cel .tb-sweep{color:var(--sk-ink);border:1.5px solid var(--sk-ink);background:var(--dsw-alias-bg-layer-1)}',
      '.tb-cel .tb-sweep:hover:not(:disabled){background:color-mix(in srgb,var(--sk-ink) 8%,var(--dsw-alias-bg-layer-1))}',
      '.tb-cel .tb-sweep:disabled{background:var(--dsw-alias-bg-layer-1)}',
      '.tb-cel .tb-fin + .tb-fin{border-top:1.5px dashed color-mix(in srgb,var(--sk-ink) 26%,transparent)}',
      '.tb-cel .tb-projMore{border-top:1.5px dashed color-mix(in srgb,var(--sk-ink) 26%,transparent)}',
      '.tb-cel .tb-fin:hover{background:color-mix(in srgb,var(--sk-ink) 6%,transparent)}',
      // The band is drawn on the same paper: ink screen, ink figure with a hard
      // lavender cast, a red seal, and a pink ember. The page's own palette is
      // only the fallback for a neutral theme.
      '.tb-cel .tb-dots{background-image:radial-gradient(circle at 1px 1px,color-mix(in srgb,var(--sk-ink) 25%,transparent) 1px,transparent 1.7px)}',
      '.tb-cel .tb-blob1{background:radial-gradient(closest-side,color-mix(in srgb,var(--sk-lav) 60%,transparent),transparent 72%)}',
      '.tb-cel .tb-blob2{background:radial-gradient(closest-side,color-mix(in srgb,var(--sk-pink) 24%,transparent),transparent 72%)}',
      '.tb-cel .tb-bandNum{color:var(--sk-ink);text-shadow:3px 3px 0 color-mix(in srgb,var(--sk-lav) 62%,transparent)}',
      '.tb-cel .tb-bandDate,.tb-cel .tb-bandUnit{color:color-mix(in srgb,var(--sk-ink) 58%,transparent)}',
      '.tb-cel .tb-bandSub{color:color-mix(in srgb,var(--sk-ink) 62%,transparent)}',
      '.tb-cel .tb-bandSub b{color:var(--sk-ink)}',
      '.tb-cel .tb-seal{border:2px solid var(--sk-ink);color:var(--sk-ink);box-shadow:3px 3px 0 var(--sk-pink)}',
      '.tb-cel .tb-barFill{background:color-mix(in srgb,var(--sk-ink) 34%,transparent)}',
      '.tb-cel .tb-barHit.is-hot .tb-barFill{background:var(--sk-pink)}',
      '.tb-cel .tb-barHit.is-empty .tb-barFill{background:color-mix(in srgb,var(--sk-ink) 14%,transparent)}',
      '.tb-cel .tb-barHit:hover{background:color-mix(in srgb,var(--sk-ink) 10%,transparent)}',
      '.tb-cel .tb-mode{border-color:color-mix(in srgb,var(--sk-ink) 34%,transparent);color:color-mix(in srgb,var(--sk-ink) 70%,transparent)}',
      '.tb-cel .tb-mode.is-on{border-color:var(--sk-ink);background:color-mix(in srgb,var(--sk-pink) 20%,transparent);color:var(--sk-ink)}',
      '.tb-cel .tb-ripple{border-color:color-mix(in srgb,var(--sk-ink) 55%,transparent)}',
      '.tb-cel .tb-ember{background:var(--sk-pink)}',
      '.tb-cel .tb-bandRate{color:color-mix(in srgb,var(--sk-ink) 62%,transparent)}',
      '.tb-cel .tb-barsCap{color:color-mix(in srgb,var(--sk-ink) 55%,transparent)}',
      '.tb-cel .tb-barTip{border:var(--sk-outline);border-color:var(--sk-ink);border-radius:10px;box-shadow:4px 4px 0 var(--sk-cast)}',
      '.tb-cel .tb-barTipTitle{color:var(--sk-ink)}',
      '.tb-cel .tb-fold{color:var(--sk-ink)}',
      '.tb-cel .tb-fold:hover{background:color-mix(in srgb,var(--sk-ink) 10%,var(--dsw-alias-bg-layer-1))}',
      '.tb-cel .tb-finMark{background:var(--sk-ink)}',
      '@media (prefers-reduced-motion: reduce){.tb-cel .tb-card{transition:none}}',
      // The onboarding is drawn like everything else on the page once a skin
      // paints: an ink frame, a cast with no blur, and a pressed button. The
      // miniature keeps its own light paper so the two panes inside stay legible.
      '.tb-cel .tb-hint{color:var(--sk-ink)}',
      '.tb-cel .tb-hint:hover,.tb-cel .tb-hint.is-open{background:color-mix(in srgb,var(--sk-ink) 10%,var(--dsw-alias-bg-layer-1));color:var(--sk-ink)}',
      '.tb-cel .tb-hint.is-new::after{border-color:var(--sk-pink)}',
      '.tb-cel .tb-guide{border:var(--sk-outline);border-color:var(--sk-ink);border-radius:12px;background:var(--dsw-alias-bg-layer-1);box-shadow:6px 6px 0 var(--sk-cast)}',
      '.tb-cel .tb-guideTitle{color:var(--sk-ink);font-weight:600}',
      '.tb-cel .tb-guideNum{border-color:var(--sk-ink);background:var(--dsw-alias-bg-layer-1);color:var(--sk-ink)}',
      '.tb-cel .tb-guideStep.is-active{color:var(--sk-ink)}',
      '.tb-cel .tb-guideStep.is-active .tb-guideNum{background:var(--sk-ink);border-color:var(--sk-ink);color:var(--sk-paper)}',
      '.tb-cel .tb-guideNote{border-left-color:color-mix(in srgb,var(--sk-ink) 34%,transparent)}',
      '.tb-cel .tb-guideBtn{background:var(--sk-ink);color:var(--sk-paper);border:1.5px solid var(--sk-ink);box-shadow:2px 2px 0 var(--sk-pink);font-weight:600}',
      '.tb-cel .tb-guideBtn:hover{filter:none;box-shadow:3px 3px 0 var(--sk-pink);transform:translate(-1px,-1px)}',
      '.tb-cel .tb-guideBtn:active{box-shadow:1px 1px 0 var(--sk-pink);transform:translate(1px,1px)}',
      '.tb-cel .tb-guideBtn.ghost{background:var(--dsw-alias-bg-layer-1);color:var(--sk-ink);border-color:var(--sk-ink);box-shadow:2px 2px 0 var(--sk-cast);font-weight:500}',
      '.tb-cel .tb-guideBtn.ghost:hover{box-shadow:3px 3px 0 var(--sk-cast);background:var(--dsw-alias-bg-layer-1)}',
      '.tb-cel .tb-demo{border:1.5px solid color-mix(in srgb,var(--sk-ink) 28%,transparent);background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 72%,var(--sk-paper))}',
      '.tb-cel .tb-demoPane{border:1.5px solid color-mix(in srgb,var(--sk-ink) 30%,transparent);background:var(--dsw-alias-bg-layer-1)}',
      '.tb-cel .tb-demoItem.is-hot{color:var(--sk-ink)}',
      '.tb-cel [data-phase="2"] .tb-demoItem.is-hot{background:color-mix(in srgb,var(--sk-pink) 16%,transparent);box-shadow:inset 0 0 0 1.5px var(--sk-pink)}',
      '.tb-cel [data-phase="3"] .tb-demoItem.is-hot{background:color-mix(in srgb,var(--sk-pink) 26%,transparent)}',
      '.tb-cel .tb-demoCard{border:1.5px solid color-mix(in srgb,var(--sk-ink) 40%,transparent)}',
      '.tb-cel .tb-demoGhost{border-color:var(--sk-ink);box-shadow:2px 2px 0 var(--sk-pink)}',
      '.tb-cel .tb-demoMoreTip{background:var(--sk-ink);color:var(--sk-paper)}',
      '.tb-cel .tb-demoMore{background:var(--dsw-alias-bg-layer-1);color:var(--sk-ink)}',
      '.tb-cel .tb-demoMenu{border:1.5px solid var(--sk-ink);box-shadow:3px 3px 0 var(--sk-cast)}',
      '.tb-cel .tb-demoHead{color:color-mix(in srgb,var(--sk-ink) 66%,transparent)}',
      '@media (prefers-reduced-motion: reduce){.tb-cel .tb-guideBtn:hover,.tb-cel .tb-guideBtn:active{transform:none}}',
      // ── The sidebar's unread count ────────────────────────────────────────
      // A panel row has exactly two seats — one glyph and one label — and the
      // label is plain text resolved from slot metadata, so the shell offers no
      // seat to register a badge component into. The count therefore rides on
      // the row the icon already lives in: the icon stamps `data-dsh-tb-unread`
      // on its own button, and this rule turns the value into one more flex
      // item after the label. Generated content never enters React's child
      // list, so a re-render of the row cannot drop it; the row is already
      // `display:flex`, so no positioning is needed in the wide sidebar.
      '[data-dsh-tb-unread]::after{content:attr(data-dsh-tb-unread);order:9;flex:none;margin-inline-start:auto;box-sizing:border-box;min-width:19px;height:19px;padding:0 5px;border:1.5px solid transparent;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;font-family:inherit;font-size:11px;font-weight:600;line-height:1;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);box-shadow:none;transition:background-color .15s ease,color .15s ease,box-shadow .15s ease}',
      // The drawn skin turns the chip into an object of its own palette: paper
      // fill, ink outline, a pink cast with no blur — the same grammar as the
      // glyph tile beside it. The fallbacks are the flat product pill, so a
      // neutral theme keeps a quiet counter instead of an unstyled fragment.
      '[data-dsh-tb-unread]::after{border-color:var(--sk-ink,transparent);color:var(--sk-ink,var(--dsw-alias-label-secondary));background:var(--sk-paper,var(--dsw-alias-bg-layer-2));box-shadow:2px 2px 0 var(--sk-pink,transparent)}',
      '[data-dsh-tb-unread]:hover::after{background:var(--sk-ink,var(--dsw-alias-interactive-bg-hover));color:var(--sk-paper,var(--dsw-alias-label-primary));box-shadow:2px 2px 0 var(--sk-pink,transparent)}',
      // Collapsed to the icon rail the label is unmounted, so the count docks
      // to the glyph's top corner and shrinks with it instead of squeezing the
      // 36px button. Only the row itself is made positioned; nothing else in
      // the column depends on it.
      '[data-dsh-tb-rail][data-dsh-tb-unread]{position:relative}',
      '[data-dsh-tb-rail][data-dsh-tb-unread]::after{position:absolute;order:0;margin:0;inset-block-start:-3px;inset-inline-end:-3px;min-width:16px;height:16px;padding:0 3px;border-radius:8px;font-size:10px;box-shadow:1.5px 1px 0 var(--sk-pink,transparent);z-index:1}',
      '@media (prefers-reduced-motion: reduce){[data-dsh-tb-unread]::after{transition:none}}',
      // The cel layer is declared after the earlier reduced-motion block, so
      // its decorations need this final word: static bubble, no SFX pop, no
      // action lines, no burst.
    ].join('')

    /** Insert the panel stylesheet once; the disposer removes it with the plugin. */
    function ensureStyles() {
      if (typeof document === 'undefined') return () => {}
      const tagId = PACKAGE + '/taskboard.css'
      const existing = document.querySelector('style[data-plugin-css=' + JSON.stringify(tagId) + ']')
      if (existing !== null) return () => {}
      const tag = document.createElement('style')
      tag.dataset.plugin = PACKAGE
      tag.dataset.pluginCss = tagId
      tag.textContent = CSS
      document.head.appendChild(tag)
      return () => {
        if (tag.parentNode !== null) tag.parentNode.removeChild(tag)
      }
    }
    //#endregion

    //#region remote client
    /** Unwrap the gateway envelope, if the call returned one. */
    function unwrap(result) {
      if (result === null || typeof result !== 'object' || typeof result.ok !== 'boolean') return result
      if (result.ok === true) return result.value
      const error = result.error !== null && typeof result.error === 'object' ? result.error : {}
      const failure = new Error(
        typeof error.message === 'string'
          ? error.message
          : typeof error.code === 'string'
            ? error.code
            : 'task board Remote call failed',
      )
      if (typeof error.code === 'string') failure.code = error.code
      throw failure
    }

    /**
     * The board's view of the Host half: one namespace, mounted once for the
     * plugin, callable from any panel instance. Calls wait for the namespace to
     * bind and fail with a readable error when the shell never provides it.
     */
    function createBoardClient() {
      let bound
      const waiters = new Set()

      function ready() {
        return bound !== undefined
      }

      function whenReady() {
        if (bound !== undefined) return Promise.resolve(bound)
        return new Promise((resolve, reject) => {
          const done = () => {
            clearTimeout(timer)
            resolve()
          }
          const timer = setTimeout(() => {
            waiters.delete(done)
            reject(new Error('The task board Host half is unavailable in this shell.'))
          }, READY_TIMEOUT_MS)
          waiters.add(done)
        }).then(() => {
          if (bound === undefined) throw new Error('The task board Host half is unavailable in this shell.')
          return bound
        })
      }

      async function snapshot() {
        const remote = await whenReady()
        return unwrap(await remote.snapshot())
      }

      function attach(ctx) {
        ctx.inject(['remote'], (child) => {
          const gateway = child.remote
          if (gateway === null || gateway === undefined || typeof gateway.$mount !== 'function') {
            console.error('[taskboard] the Remote gateway is unavailable; live timings stay off')
            return
          }
          const mounted = gateway.$mount(REMOTE_CONTRIBUTION).catch(async (error) => {
            console.error('[taskboard] mounting the board channel failed: ' + String(error))
            // The full face includes the settings opener; an older Host refuses
            // the whole contribution, so fall back to the timing-only face and
            // keep the board (and its page-level notifications) alive.
            try {
              return await gateway.$mount(REMOTE_CONTRIBUTION_TIMINGS)
            } catch (fallbackError) {
              console.error('[taskboard] mounting the timing-only board channel failed: ' + String(fallbackError))
              return undefined
            }
          })
          if (typeof child.effect === 'function') {
            child.effect(
              () => () => {
                void mounted.then((dispose) => {
                  if (typeof dispose === 'function') dispose()
                })
              },
              'taskboard: mount channel',
            )
          }
        })
        ctx.inject(['remote', 'remote.' + NAMESPACE], (scoped) => {
          const remote =
            scoped.remote === null || scoped.remote === undefined ? undefined : scoped.remote[NAMESPACE]
          if (remote === null || remote === undefined || typeof remote.snapshot !== 'function') return
          bound = remote
          // The settings opener is Host-side by necessity; remember it for the
          // page's button without making the button await a round trip.
          if (typeof remote.openNotificationSettings === 'function') {
            hostSettingsOpener = () =>
              Promise.resolve(remote.openNotificationSettings())
                .then((result) => unwrap(result))
                .then((value) => value !== null && typeof value === 'object' && value.opened === true)
                .catch(() => false)
          }
          for (const wake of waiters) wake()
          waiters.clear()
        })
      }

      return { ready, snapshot, attach }
    }
    //#endregion

    //#region formatting
    function pad2(value) {
      return String(value).padStart(2, '0')
    }

    function formatClock(now) {
      const date = new Date(now)
      return pad2(date.getHours()) + ':' + pad2(date.getMinutes()) + ':' + pad2(date.getSeconds())
    }

    /**
     * The header's stamp to the minute. Seconds there were a stopwatch that
     * never asked to be watched: the value only says when the board last read
     * the roster, and a number that changes every second makes a quiet page look
     * busy. The exact second stays in the element's `title` for anyone who
     * wants it.
     */
    function formatClockMinutes(now) {
      const date = new Date(now)
      return pad2(date.getHours()) + ':' + pad2(date.getMinutes())
    }

    /**
     * A span as a stopwatch reads it: `M:SS`, or `H:MM:SS` past the hour, with
     * hours never wrapping at a day (`49:04:05` is legible, `2 天 3 小时` is
     * not). No units, no words, nothing to translate — the numbers carry it.
     */
    function formatDuration(ms) {
      const total = Math.max(0, Math.floor(ms / 1000))
      const seconds = total % 60
      const minutes = Math.floor(total / 60) % 60
      const hours = Math.floor(total / 3600)
      if (hours > 0) return hours + ':' + pad2(minutes) + ':' + pad2(seconds)
      return Math.floor(total / 60) + ':' + pad2(seconds)
    }

    /**
     * A span in the units a list is read with: minutes, hours, days, weeks,
     * months. Both lanes that print a distance use it — the finished lane asks
     * "when", the queued lane asks "how long so far" — and neither wants
     * seconds, so a week is a word before a month is. `formatDuration` stays
     * for spans still in motion, where the second hand is the point.
     */
    function formatAgo(ms, t) {
      const minutes = Math.floor(Math.max(0, ms) / (60 * 1000))
      if (minutes < 1) return t('meta.agoMinutes', { n: 1 })
      if (minutes < 60) return t('meta.agoMinutes', { n: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('meta.agoHours', { n: hours })
      const days = Math.floor(hours / 24)
      if (days < 7) return t('meta.agoDays', { n: days })
      const weeks = Math.floor(days / 7)
      if (weeks < 5) return t('meta.agoWeeks', { n: weeks })
      const months = Math.floor(days / 30)
      if (months < 12) return t('meta.agoMonths', { n: months })
      return t('meta.agoYears', { n: Math.max(1, Math.floor(days / 365)) })
    }

    //#region notifications
    /**
     * How a running Session announces itself when nobody is looking: one system
     * notification when it starts waiting on the person, and one when it knocks
     * off while the page is in the background. The board is the only surface
     * that sees both edges, so it is also the only thing that may punctuate
     * them.
     *
     * The channel is the page's own Notification API: the desktop shell and a
     * browser tab both raise the platform's banner from it. The permission
     * belongs to the operating system rather than to the board, which is why
     * the running lane carries a guide and a single "turn on" press instead of
     * an on/off switch of its own.
     */
    function notificationsSupported() {
      return typeof window !== 'undefined' && typeof window.Notification === 'function'
    }

    /** `granted`, `denied`, `default`, or `unsupported` — the four states the guide draws. */
    function notificationPermission() {
      if (notificationsSupported() === false) return 'unsupported'
      try {
        const value = window.Notification.permission
        return value === 'granted' || value === 'denied' ? value : 'default'
      } catch {
        return 'unsupported'
      }
    }

    /**
     * One system notification, or nothing at all. A shell without the API, a
     * permission the person has not given, and a constructor that throws all
     * read the same: the board goes quiet rather than interrupting with an
     * error. The press returns to the board through the caller's own opener, so
     * a banner and a card are the same door.
     */
    /**
     * One system notification, or nothing at all. A shell without the API, a
     * permission the person has not given, and a constructor that throws all
     * read the same: the board goes quiet rather than interrupting with an
     * error.
     *
     * The object must be retained until it closes: Chromium drops a notification
     * whose JS object was collected, which looks exactly like "nothing happened"
     * in a desktop shell. `onState` reports what the platform did — `shown` when
     * the banner reached the system, `error` when it did not — so the test press
     * can tell those apart from a silent drop.
     */
    const liveNotifications = new Set()

    function showNotification(title, body, tag, open, onState) {
      if (notificationPermission() !== 'granted') return false
      try {
        const notice = new window.Notification(title, { body, tag, renotify: false })
        liveNotifications.add(notice)
        if (liveNotifications.size > 12) liveNotifications.delete(liveNotifications.values().next().value)
        const release = () => liveNotifications.delete(notice)
        notice.onclose = release
        notice.onerror = () => {
          release()
          if (typeof onState === 'function') onState('error')
        }
        notice.onshow = () => {
          if (typeof onState === 'function') onState('shown')
        }
        notice.onclick = () => {
          try {
            window.focus()
          } catch {}
          try {
            notice.close()
          } catch {}
          release()
          if (typeof open === 'function') open()
        }
        return true
      } catch {
        return false
      }
    }

    /**
     * Which banners one roster update owes. `seen` is what the previous update
     * left behind — Session id → its pending kind, title and whether it was
     * running. The first update only seeds it: opening the board must not
     * replay every approval and finish that was already on it.
     *
     * A Session that starts waiting for approval is announced even when the page
     * is in front, because nothing else will: the turn is parked on the person.
     * A finish is announced only when the person is looking somewhere else — on
     * a focused board the card leaving the running lane already says it, while a
     * window that is merely unfocused (another app in front) still needs the
     * banner, which is why the test is "away", not `document.hidden`.
     */
    function notificationEvents(seen, running, finished, away) {
      const events = []
      const next = new Map()
      for (const item of running) {
        const before = seen.get(item.id)
        const waiting = item.pending === 'approval'
        next.set(item.id, { pending: item.pending, title: item.title, running: true })
        if (before === undefined) continue
        if (waiting === true && before.pending !== 'approval') {
          events.push({ kind: 'approval', id: item.id, title: item.title, project: item.project?.title })
        }
      }
      if (away === true) {
        const doneById = new Map(finished.map((item) => [item.id, item]))
        for (const [id, before] of seen) {
          if (before.running !== true || next.has(id) === true) continue
          const done = doneById.get(id)
          events.push({
            kind: 'done',
            id,
            title: done !== undefined ? done.title : before.title,
            project: done !== undefined ? done.project?.title : undefined,
            durationMs: done !== undefined ? done.lastDurationMs : undefined,
          })
        }
      }
      return { events, next }
    }
    //#endregion

    /** The last path segment, which is what a person calls the project. */
    function cwdLabel(cwd) {
      if (typeof cwd !== 'string' || cwd === '') return ''
      const trimmed = cwd.length > 1 ? cwd.replace(/[\\/]+$/, '') : cwd
      const parts = trimmed.split(/[\\/]/)
      return parts[parts.length - 1] === '' ? trimmed : parts[parts.length - 1]
    }

    /**
     * A token count as a reading, not as an invoice: `1.24M`, `892K`, `4.2K`.
     * Two significant decimals at most, and a trailing zero never printed —
     * a moving figure that gains and loses a decimal every second is noise.
     */
    function formatTokenCount(value) {
      if (typeof value !== 'number' || Number.isFinite(value) === false || value < 0) return '—'
      if (value >= 1e9) return trimZero((value / 1e9).toFixed(2)) + 'B'
      if (value >= 1e6) return trimZero((value / 1e6).toFixed(2)) + 'M'
      if (value >= 1e4) return Math.round(value / 1e3) + 'K'
      if (value >= 1e3) return trimZero((value / 1e3).toFixed(1)) + 'K'
      return String(Math.round(value))
    }

    function trimZero(text) {
      return text.indexOf('.') === -1 ? text : text.replace(/\.?0+$/, '')
    }

    /**
     * The same count in full, for the tooltip and the accessible label: the
     * band shows a compact figure but must never be the only place a number
     * exists, because a compact figure is a rounding, not a record.
     */
    function formatTokenExact(value) {
      if (typeof value !== 'number' || Number.isFinite(value) === false || value < 0) return '—'
      return Math.round(value)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    }

    /** `11.27 周四` — the band's date, in the reader's own clock and words. */
    function formatDayStamp(now, locale) {
      const date = new Date(now)
      const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date)
      return pad2(date.getMonth() + 1) + '.' + pad2(date.getDate()) + ' ' + weekday
    }

    /** The document's own language, so a weekday is written in the UI's words. */
    function pageLocale() {
      if (typeof document !== 'undefined' && document.documentElement !== null) {
        const lang = document.documentElement.lang
        if (typeof lang === 'string' && lang !== '') return lang
      }
      return typeof navigator !== 'undefined' && typeof navigator.language === 'string' ? navigator.language : 'zh-Hans-CN'
    }

    /** Thousands per minute, the unit a burn rate is read in. */
    function formatRate(perMinute) {
      if (typeof perMinute !== 'number' || Number.isFinite(perMinute) === false || perMinute <= 0) return '0'
      if (perMinute >= 1000) return formatTokenCount(perMinute) + '/min'
      return Math.round(perMinute) + '/min'
    }

    /**
     * Whether the active skin draws objects with a cel outline. The Sakuga skin
     * declares `--sk-outline`, `--sk-cast`, and its paper field on `<body>`; a
     * value there means "paint the cards", no value means the flat product
     * surfaces. Reading it every tick keeps the board honest when the theme is
     * switched while it is open.
     */
    function drawnObject() {
      if (typeof document === 'undefined' || document.body === null) return false
      try {
        return getComputedStyle(document.body).getPropertyValue('--sk-outline').trim() !== ''
      } catch {
        return false
      }
    }
    //#endregion

    //#region market queue
    /**
     * The market's status route, resolved the same way the market client
     * resolves its own calls, so a page served under a prefix keeps working.
     */
    function marketStatusPath() {
      if (typeof document === 'undefined') return '/' + MARKET_STATUS_PATH
      try {
        return new URL(MARKET_STATUS_PATH, document.baseURI).pathname
      } catch {
        return '/' + MARKET_STATUS_PATH
      }
    }

    /**
     * The plugin operations that are queued rather than running: the market
     * waits for every live turn to settle before pnpm may touch the profile, so
     * an install started while Agents are busy sits here for minutes. Only the
     * facts a card needs are kept, and a payload from a market too old to know
     * about deferred work (no `drainOperations`) reads as an empty queue.
     */
    function marketQueueOf(status) {
      if (status === null || typeof status !== 'object') return EMPTY_MARKET_QUEUE
      const operations = Array.isArray(status.drainOperations) ? status.drainOperations : null
      if (operations === null) return EMPTY_MARKET_QUEUE
      const rows = []
      for (const operation of operations) {
        if (operation === null || typeof operation !== 'object') continue
        if (MARKET_QUEUED_STATES.indexOf(operation.state) === -1) continue
        if (typeof operation.name !== 'string' || operation.name.trim() === '') continue
        const wait = operation.wait !== null && typeof operation.wait === 'object' ? operation.wait : null
        rows.push({
          // The coordinator's id is unique per process; the name is the honest
          // fallback so two rows can never collide into one React key.
          id: typeof operation.operationId === 'string' && operation.operationId !== ''
            ? operation.operationId
            : 'name/' + operation.name,
          kind:
            operation.kind === 'update' || operation.kind === 'uninstall' ? operation.kind : 'install',
          name: operation.name,
          createdAt: typeof operation.createdAt === 'number' ? operation.createdAt : undefined,
          waitingAgents:
            wait !== null && typeof wait.activeCount === 'number' && wait.activeCount > 0 ? wait.activeCount : 0,
        })
      }
      rows.sort((left, right) => (left.createdAt ?? 0) - (right.createdAt ?? 0))
      return rows
    }

    /**
     * Poll the market's queue while the board is open. A shell without the
     * market, or with a market that does not answer, simply has no plugin work
     * on the board; the Session lanes never depend on this answer.
     */
    function useMarketQueue() {
      const [queue, setQueue] = React.useState(EMPTY_MARKET_QUEUE)
      React.useEffect(() => {
        if (typeof document === 'undefined' || typeof window.fetch !== 'function') return undefined
        let stopped = false
        let timer
        const read = () => {
          window
            .fetch(marketStatusPath(), { cache: 'no-store', credentials: 'same-origin' })
            .then((response) => (response.ok === true ? response.json() : null))
            .then((status) => {
              if (stopped) return
              setQueue(marketQueueOf(status))
            })
            .catch(() => {
              if (!stopped) setQueue(EMPTY_MARKET_QUEUE)
            })
            .finally(() => {
              // A chain of timeouts rather than an interval: a slow answer must
              // never stack requests, and a closed board stops asking at once.
              if (!stopped) timer = setTimeout(read, MARKET_POLL_MS)
            })
        }
        read()
        return () => {
          stopped = true
          clearTimeout(timer)
        }
      }, [])
      return queue
    }
    //#endregion

    //#region schedules
    /**
     * The Host's scheduled tasks folded into the one fact a queued card needs:
     * which tasks deliver into which Session. The catalog is read through the
     * application's own Remote assembly (`remote.schedule`), the same call the
     * Host task page makes, so the board needs no Host half of its own and a
     * shell without the schedule capability simply shows no marks.
     *
     * Only a fixed destination can be marked. A `session` target and the
     * reserved identity of a `new_once` target both name one Session; a `new`
     * target creates a different Session per delivery, so no card owns it. An
     * ended task never delivers again and is history; a paused task keeps its
     * mark — the binding still exists — and the hover text says it is paused.
     */
    function scheduleBindingsOf(catalog) {
      const bindings = {}
      for (const task of Array.isArray(catalog) ? catalog : []) {
        if (task === null || typeof task !== 'object') continue
        if (task.status !== 'active' && task.status !== 'paused') continue
        const target = task.target
        if (target === null || typeof target !== 'object') continue
        if (target.kind !== 'session' && target.kind !== 'new_once') continue
        const sessionId = target.sessionId
        if (typeof sessionId !== 'string' || sessionId === '') continue
        let binding = bindings[sessionId]
        if (binding === undefined) {
          binding = { active: [], paused: [] }
          bindings[sessionId] = binding
        }
        const bucket = task.status === 'active' ? binding.active : binding.paused
        bucket.push({
          id: typeof task.id === 'string' ? task.id : '',
          title: typeof task.title === 'string' ? task.title.trim() : '',
        })
      }
      return bindings
    }

    /** How many tasks are bound to one Session; paused ones are bound too. */
    function scheduleCountOf(binding) {
      if (binding === undefined || binding === null) return 0
      return binding.active.length + binding.paused.length
    }

    /**
     * The hover sentence of a mark: which tasks are bound, split by whether they
     * still deliver. A paused task is named as paused rather than hidden,
     * because the mark stays on the card exactly as long as the binding does.
     */
    function scheduleTipOf(binding, t) {
      const titlesOf = (entries) =>
        entries.map((entry) => (entry.title === '' ? t('schedule.untitled') : entry.title)).join(t('schedule.join'))
      const parts = []
      if (binding.active.length > 0) {
        parts.push(t('schedule.tipActive', { n: binding.active.length, titles: titlesOf(binding.active) }))
      }
      if (binding.paused.length > 0) {
        parts.push(t('schedule.tipPaused', { n: binding.paused.length, titles: titlesOf(binding.paused) }))
      }
      return parts.join('\n')
    }

    /**
     * The Session -> bindings map while the page is open. It is filled from one
     * catalog read when the Remote namespace binds, re-read on the Host's own
     * `schedule/changed` notice, and re-read after a reconnect: forwarded
     * notices are best effort and are not replayed, so the reconnect read is
     * what repairs a missed one. A read in flight never stacks; a request that
     * arrives meanwhile collapses into one follow-up read.
     */
    function createScheduleStore() {
      let value = EMPTY_SCHEDULES
      let remote
      let inflight = false
      let again = false
      const listeners = new Set()
      const commit = (next) => {
        value = next
        for (const listener of listeners) listener()
      }
      function read() {
        if (remote === undefined) return
        if (inflight) {
          again = true
          return
        }
        inflight = true
        Promise.resolve()
          .then(() => remote.catalog())
          .then((raw) => commit(scheduleBindingsOf(unwrap(raw))))
          .catch(() => {})
          .finally(() => {
            inflight = false
            if (again) {
              again = false
              read()
            }
          })
      }
      return {
        getSnapshot: () => value,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        refresh: read,
        bind(next) {
          remote = next
          read()
          return () => {
            if (remote === next) remote = undefined
          }
        },
      }
    }
    //#endregion

    //#region roster
    const EMPTY_LIST = { ids: [], byId: {}, projectionsBySession: {}, phase: 'ready' }
    const EMPTY_STATUS = new Map()
    const EMPTY_ARCHIVED = []
    /** No ripples in flight; a stable identity keeps the band from repainting for it. */
    const EMPTY_RIPPLES = []
    /** No failed turn-count probes; a stable identity for the same reason. */
    const EMPTY_TURN_ERRORS = {}
    /** Stable identity for "nothing read yet", so the badge hook never churns. */
    const EMPTY_SEEN = {}
    /** The workspace registry before it loads: no projects, nothing archived. */
    const EMPTY_REGISTRY = { items: [], archivedSessionIds: EMPTY_ARCHIVED, pinnedSessionIds: [], state: 'idle' }

    function selectAll(snapshot) {
      return snapshot
    }

    /** Subscribe to an observable store; a missing store yields the fallback value. */
    function useObservable(store, select, fallback) {
      const pick = select === undefined ? selectAll : select
      const empty = fallback === undefined ? EMPTY_LIST : fallback
      const subscribe = React.useCallback(
        (listener) => (store === undefined || store === null ? () => {} : store.subscribe(listener)),
        [store],
      )
      const getSnapshot = React.useCallback(
        () => (store === undefined || store === null ? empty : pick(store.getSnapshot())),
        [store, pick, empty],
      )
      return React.useSyncExternalStore(subscribe, getSnapshot)
    }

    /**
     * The Session roster. The slot's standard `useSessions` hook is the intended
     * reader; the sessions store is the same data and covers a shell that does not
     * pass the hook.
     */
    function useRoster(props) {
      const fallback = useObservable(props.list)
      const fromSlot = typeof props.useSessions === 'function' ? props.useSessions(selectAll) : undefined
      return fromSlot === undefined || fromSlot === null ? fallback : fromSlot
    }

    /** The status map (running, pending interaction) keyed by Session id. */
    function useStatuses(props) {
      const fromSlot = typeof props.useSessionStatus === 'function' ? props.useSessionStatus(selectAll) : undefined
      if (fromSlot !== undefined && fromSlot !== null) return fromSlot
      return EMPTY_STATUS
    }

    /**
     * Read the board's own "already put away" watermarks: Session id -> the
     * finish time that was read. A missing, malformed, or unreadable record
     * reads as "nothing put away yet"; a Session that finished again later than
     * its watermark is unread again.
     */
    function readSeen() {
      if (typeof window === 'undefined' || window.localStorage === undefined) return {}
      try {
        const raw = window.localStorage.getItem(SEEN_KEY)
        if (raw === null) return {}
        const stored = JSON.parse(raw)
        if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return {}
        const seen = {}
        for (const id of Object.keys(stored)) {
          const at = stored[id]
          if (typeof at === 'number' && Number.isFinite(at)) seen[id] = at
        }
        return seen
      } catch {
        return {}
      }
    }

    /** Persist the watermarks. Quota and private-mode failures only lose reads. */
    function writeSeen(seen) {
      if (typeof window === 'undefined' || window.localStorage === undefined) return
      try {
        window.localStorage.setItem(SEEN_KEY, JSON.stringify(seen))
      } catch {}
    }

    /**
     * Drop watermarks old enough that no finished Session can match them. A
     * hand mark is not old: it stays until the Session is read again.
     */
    function pruneSeen(seen, now) {
      const kept = {}
      for (const id of Object.keys(seen)) {
        if (seen[id] === UNREAD_MARK || now - seen[id] <= SEEN_RETENTION_MS) kept[id] = seen[id]
      }
      return kept
    }

    /**
     * One more read mark. The mark is the finish time that was read, not the
     * moment of the click: a later finish of the same Session compares newer
     * than the mark and comes back, while dismissing it again just moves it on.
     * `UNREAD_MARK` is 0, so any real finish time overwrites a hand mark.
     */
    function markSeen(seen, id, finishedAt, now) {
      const stamp = typeof finishedAt === 'number' && Number.isFinite(finishedAt) ? finishedAt : now
      if (seen[id] !== undefined && seen[id] >= stamp) return seen
      return { ...seen, [id]: stamp }
    }

    /** Union two watermarks, keeping the later finish for each Session. */
    function mergeSeen(left, right) {
      let merged = left
      for (const id of Object.keys(right)) {
        const at = right[id]
        if (merged[id] === undefined || merged[id] < at) {
          if (merged === left) merged = { ...left }
          merged[id] = at
        }
      }
      return merged
    }

    /**
     * The one place the read watermarks live while the page is open: the board
     * subscribes, and the sidebar's "mark as unread" action writes through the
     * same object, so both surfaces agree without a reload. Every write is
     * persisted before listeners run, and a write from another tab is merged in
     * on the storage event.
     */
    function createSeenStore() {
      let value = pruneSeen(readSeen(), Date.now())
      const listeners = new Set()
      const commit = (next) => {
        if (next === value) return false
        value = next
        writeSeen(value)
        for (const listener of listeners) listener()
        return true
      }
      return {
        getSnapshot: () => value,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        /** One Session read up to `finishedAt`. */
        mark(id, finishedAt) {
          if (typeof id !== 'string' || id === '') return
          commit(markSeen(mergeSeen(value, readSeen()), id, finishedAt, Date.now()))
        },
        /** Every currently listed handoff, in one write. */
        markAll(items) {
          let next = mergeSeen(value, readSeen())
          for (const item of Array.isArray(items) ? items : []) {
            next = markSeen(next, item.id, item.finishedAt, Date.now())
          }
          commit(next)
        },
        /**
         * First-run seed: mark every existing Session read at its finish time,
         * never taking a hand mark away. This is narrower than {@link markAll}
         * — the broom is allowed to clear hand marks, an install is not.
         */
        seed(items) {
          let next = mergeSeen(value, readSeen())
          for (const item of Array.isArray(items) ? items : []) {
            if (next[item.id] === UNREAD_MARK) continue
            next = markSeen(next, item.id, item.finishedAt, Date.now())
          }
          commit(next)
        },
        /**
         * Put a Session back into the unread lane by hand. The mark is the
         * sentinel, not a missing record: a Session with no record only counts
         * while it is inside the window, and the person may put back a Session
         * that finished days ago. Reading it later writes a finish time over
         * the sentinel, so the lane and the sidebar badge both drop it then.
         */
        markUnread(id) {
          if (typeof id !== 'string' || id === '') return
          const base = mergeSeen(value, readSeen())
          commit({ ...base, [id]: UNREAD_MARK })
        },
        /** Fold in what another tab wrote. */
        sync() {
          commit(mergeSeen(value, readSeen()))
        },
      }
    }

    /**
     * First run on this profile: mark every Session that already exists as read
     * at its own finish time. The board's unread lane asks "finished inside the
     * window and not read"; without this seed a fresh install would hand the
     * whole previous week back as unread work, which reads as a bug rather than
     * a handoff. The seed is one write, preserves hand marks (`UNREAD_MARK`),
     * and is guarded by {@link SEED_KEY} so it never repeats on a later load.
     *
     * @returns `true` when the seed has been decided (already done, or written
     *   now), `false` when the roster is still loading and the caller should
     *   wait for its next snapshot.
     */
    function seedReadMarks(list, seenStore) {
      if (typeof window === 'undefined') return true
      let stored = null
      try {
        stored = window.localStorage !== undefined ? window.localStorage.getItem(SEED_KEY) : null
      } catch {}
      if (stored === '1') return true
      const snapshot =
        list !== undefined && list !== null && typeof list.getSnapshot === 'function' ? list.getSnapshot() : undefined
      if (snapshot === null || snapshot === undefined || snapshot.phase !== 'ready') return false
      const byId = snapshot.byId !== null && typeof snapshot.byId === 'object' ? snapshot.byId : {}
      const ids = Array.isArray(snapshot.ids) ? snapshot.ids : Object.keys(byId)
      const seen = readSeen()
      const items = []
      for (const id of ids) {
        const row = byId[id]
        if (row === undefined || row === null) continue
        if (row.blank === true || row.origin === 'subagent') continue
        if (typeof row.updatedAt !== 'number' || Number.isFinite(row.updatedAt) === false || row.updatedAt <= 0) continue
        // A hand mark is the person saying "keep this one"; the seed never
        // overwrites it, even on the first run.
        if (seen[id] === UNREAD_MARK) continue
        items.push({ id, finishedAt: row.updatedAt })
      }
      if (items.length > 0) seenStore.seed(items)
      try {
        if (window.localStorage !== undefined) window.localStorage.setItem(SEED_KEY, '1')
      } catch {}
      return true
    }

    /**
     * The workspace registry, read whole: its archive set hides Sessions the
     * person put away, and its `items` are the projects the running lane groups
     * by. A Session row carries only its own cwd, so the registry is the only
     * place that knows which project it belongs to.
     */
    function useWorkspaceRegistry(props) {
      const fallback = useObservable(props.workspaceList, selectAll, EMPTY_REGISTRY)
      const fromSlot = typeof props.useWorkspaces === 'function' ? props.useWorkspaces(selectAll) : undefined
      return fromSlot === undefined || fromSlot === null ? fallback : fromSlot
    }

    function titleOf(row, t) {
      const title = typeof row.title === 'string' ? row.title.trim() : ''
      return title === '' ? t('card.untitled') : title
    }

    /**
     * The roster's two queues for one Session, before any Host fallback:
     * `next-turn` is what the chat's own queue strip renders, `next-step` rides
     * along the next step instead (schedule notices land there). `undefined`
     * means the roster did not carry the inbox for this row.
     */
    function inboxRows(row) {
      const inbox =
        row !== undefined && row !== null && row.projectionValues !== undefined && row.projectionValues !== null
          ? row.projectionValues.inbox
          : undefined
      return {
        turn:
          inbox !== undefined && inbox !== null && Array.isArray(inbox['next-turn'])
            ? inbox['next-turn']
            : undefined,
        step:
          inbox !== undefined && inbox !== null && Array.isArray(inbox['next-step'])
            ? inbox['next-step']
            : undefined,
      }
    }

    /**
     * The number on the sidebar's "任务看板" row: exactly the Sessions the
     * board's 未读 lane would list right now. It applies the lane's rules —
     * ordinary, unarchived Session, not running, nothing queued, and either a
     * finish inside the window that its watermark has not caught up with, or a
     * hand mark, which outlives the window — but reads no Host snapshot and no
     * market queue, because the sidebar badge must paint before the panel is
     * ever opened. Every roster row carries its inbox projection, so the queued
     * case is decidable without the Host's fallback total; a roster that does
     * not carry one simply has nothing queued, which can only ever agree with
     * `buildBoard` when the Host total is zero.
     */
    function countUnread(list, statuses, registry, seen, now) {
      const byId = list !== undefined && list !== null && list.byId ? list.byId : {}
      const ids = list !== undefined && list !== null && Array.isArray(list.ids) ? list.ids : Object.keys(byId)
      const putAway = new Set(
        registry !== null && registry !== undefined && Array.isArray(registry.archivedSessionIds)
          ? registry.archivedSessionIds
          : EMPTY_ARCHIVED,
      )
      const seenAt = seen !== undefined && seen !== null ? seen : {}
      let total = 0
      for (const id of ids) {
        const row = byId[id]
        if (row === undefined || row === null) continue
        if (row.origin === 'subagent' || row.blank === true || putAway.has(id)) continue
        const status =
          statuses !== undefined && statuses !== null && typeof statuses.get === 'function'
            ? statuses.get(id)
            : undefined
        const running = (status !== undefined && status.running !== undefined ? status.running : row.running) === true
        if (running) continue
        const inbox = inboxRows(row)
        const queued = (inbox.turn === undefined ? 0 : inbox.turn.length) + (inbox.step === undefined ? 0 : inbox.step.length)
        if (queued > 0) continue
        const finishedAt = typeof row.updatedAt === 'number' ? row.updatedAt : undefined
        if (finishedAt === undefined) continue
        const readAt = seenAt[id]
        if (readAt !== UNREAD_MARK) {
          if (now - finishedAt > DONE_WINDOW_MS) continue
          if (typeof readAt === 'number' && readAt >= finishedAt) continue
        }
        total += 1
      }
      return total
    }

    /**
     * The live unread total for the sidebar entry. The board page has a one
     * second clock for its durations; the badge only needs the day-long
     * window to stay honest, so it recounts twice a minute and once more when
     * a sleeping tab becomes visible again.
     */
    function useUnreadCount(props) {
      const list = useRoster(props)
      const statuses = useStatuses(props)
      const registry = useWorkspaceRegistry(props)
      const store = props.seenStore
      const subscribe = React.useCallback(
        (listener) => {
          if (store === undefined || store === null) return () => {}
          return store.subscribe(listener)
        },
        [store],
      )
      const getSnapshot = React.useCallback(
        () => (store === undefined || store === null ? EMPTY_SEEN : store.getSnapshot()),
        [store],
      )
      const seen = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
      const [now, setNow] = React.useState(() => Date.now())
      React.useEffect(() => {
        if (typeof window === 'undefined') return undefined
        const timer = window.setInterval(() => setNow(Date.now()), UNREAD_TICK_MS)
        const onVisible = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') setNow(Date.now())
        }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          window.clearInterval(timer)
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [])
      return countUnread(list, statuses, registry, seen, now)
    }

    /**
     * Split every listed Session into finished, running, and queued. Subagent-origin
     * rows, blank Sessions, and archived Sessions are not board material: the first
     * are children of a parent's work, the second have not started anything, and
     * the third were put away by the person on purpose. A Session that is none of
     * the three — simply idle — is not listed at all: the board is a work queue,
     * not a history.
     *
     * Queued plugin operations the market is holding for the Agents join the same
     * queued lane, after the waiting Sessions: they are the other kind of work
     * that has been accepted and has not started.
     *
     * The running lane is grouped by the project a Session belongs to. A Session
     * row carries only its cwd, so the project comes from the workspace
     * registry; a Session the registry does not list yet (or one started outside
     * any workspace) falls back to its own directory rather than vanishing.
     */
    /**
     * What one Session has spent, from the `tokenUsage` projection the Client
     * already carries on every roster row. The unit is registered by the token
     * meter (`uncachedInputTokens`, `outputTokens`, `cacheReadTokens`,
     * `cacheWriteTokens`) and is a summary key, so it arrives with the list —
     * the board reads it without opening, activating, or measuring anything.
     * A deployment without the meter simply answers `undefined` and the band
     * falls back to the date and the lanes.
     */
    function tokenTotalsOf(row) {
      if (row === null || row === undefined) return undefined
      const value = row.projectionValues !== null && row.projectionValues !== undefined
        ? row.projectionValues.tokenUsage
        : undefined
      if (value === null || typeof value !== 'object') return undefined
      // The roster carries the unit's view (four buckets); a checkpoint-shaped
      // value (state with a `totals` block) is accepted the same way rather
      // than silently reading zeros.
      const buckets = value.totals !== null && typeof value.totals === 'object' ? value.totals : value
      const count = (n) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0)
      const uncachedInputTokens = count(buckets.uncachedInputTokens)
      const outputTokens = count(buckets.outputTokens)
      const cacheReadTokens = count(buckets.cacheReadTokens)
      const cacheWriteTokens = count(buckets.cacheWriteTokens)
      return {
        uncachedInputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        total: uncachedInputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
      }
    }

    /**
     * The settled turn count from the `sessionStats` projection. Unlike
     * `tokenUsage`, that key is excluded from list summaries because its state
     * grows with the log; the board therefore reads it only after the hovered
     * bar asks the client's Session store for that Session's complete face.
     * `turns` counts settled turns (`step/end`), which is the number a person
     * means by "我发了几条" for this board.
     */
    function turnCountOf(row) {
      if (row === null || row === undefined) return undefined
      const values = row.projectionValues
      if (values === null || values === undefined) return undefined
      const stats = values.sessionStats
      if (stats === null || stats === undefined) return undefined
      const turns = stats.turns
      return typeof turns === 'number' && Number.isFinite(turns) && turns >= 0 ? turns : undefined
    }

    /**
     * The whole roster's spend in one pass: a grand total, a per-Session map the
     * cards read, and the strip of recent Sessions the band draws. Every row
     * counts here — a subagent's turns are billed too, and an archived project
     * still cost what it cost. Only the strip and the cache-hit figure need the
     * ordinary Sessions, because those are the ones the band speaks about. A bar
     * is also a way back into its Session, so archived rows are counted in the
     * total but kept out of the strip.
     *
     * `isBusy` is the roster's running test. A Session whose row was touched
     * today is not necessarily done for the day: the one still grinding away
     * updates its row constantly, and counting it as "今日收工" made the band
     * claim work that has not finished yet.
     */
    function tokenLedger(byId, ids, t, putAway, isBusy) {
      const all = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, total: 0 }
      const perSession = new Map()
      const recent = []
      const dayStart = new Date()
      dayStart.setHours(0, 0, 0, 0)
      const todayStart = dayStart.getTime()
      let todayFinishes = 0
      let sessions = 0
      for (const id of ids) {
        const row = byId[id]
        if (row === undefined || row === null) continue
        const tokens = tokenTotalsOf(row)
        if (tokens === undefined) continue
        perSession.set(id, tokens)
        if (tokens.total > 0) {
          sessions += 1
          all.uncachedInputTokens += tokens.uncachedInputTokens
          all.outputTokens += tokens.outputTokens
          all.cacheReadTokens += tokens.cacheReadTokens
          all.cacheWriteTokens += tokens.cacheWriteTokens
        }
        if (row.origin === 'subagent' || row.blank === true) continue
        // Archived Sessions stay in the totals — the money was spent — but not
        // in the strip. The strip is a way back into a Session now that a bar is
        // a button, and an archived id opens onto the empty "pick a workspace"
        // view: every bar is a promise to land somewhere, so a put-away Session
        // does not get one.
        if (putAway.has(id)) continue
        if (typeof row.updatedAt !== 'number') continue
        if (row.updatedAt >= todayStart && (isBusy === undefined || isBusy(id) === false)) todayFinishes += 1
        recent.push({ id, title: titleOf(row, t), at: row.updatedAt, tokens: tokens.total, turns: turnCountOf(row) })
      }
      const prompt = all.uncachedInputTokens + all.cacheReadTokens + all.cacheWriteTokens
      all.total = prompt + all.outputTokens
      const cacheHit = prompt > 0 ? all.cacheReadTokens / prompt : undefined
      recent.sort((left, right) => left.at - right.at)
      return {
        all: { ...all, cacheHit, sessions, todayFinishes },
        perSession,
        recent: recent.slice(-BAND_BARS),
      }
    }

    function buildBoard(list, statuses, host, firstSeen, now, t, archived, marketQueue, projects, seen, schedules) {
      const byId = (list !== undefined && list !== null && list.byId) || {}
      const ids = list !== undefined && list !== null && Array.isArray(list.ids) ? list.ids : Object.keys(byId)
      const live = (host !== undefined && host !== null && host.sessions) || {}
      const putAway = new Set(Array.isArray(archived) ? archived : [])
      // A Session that is running or still holding queued input has not knocked
      // off for the day; only one whose queue is empty has. This mirrors the
      // lane split below, which is why both read one function.
      const isBusy = (id) => {
        const row = byId[id]
        if (row === undefined || row === null) return false
        const status = statuses !== undefined && statuses !== null && typeof statuses.get === 'function'
          ? statuses.get(id)
          : undefined
        const running = (status !== undefined && status.running !== undefined ? status.running : row.running) === true
        if (running) return true
        const entry = live[id]
        const hostQueued = entry !== undefined && typeof entry.queued === 'number' ? entry.queued : 0
        const inbox = inboxRows(row)
        const turnRows = inbox.turn
        const stepRows = inbox.step
        const queuedTurn = turnRows !== undefined ? turnRows.length : stepRows === undefined ? hostQueued : 0
        const notices = stepRows !== undefined ? stepRows.length : 0
        return queuedTurn + notices > 0
      }
      const ledger = tokenLedger(byId, ids, t, putAway, isBusy)
      const seenAt = seen !== undefined && seen !== null ? seen : {}
      const boundTo = schedules !== undefined && schedules !== null ? schedules : EMPTY_SCHEDULES
      const running = []
      const queued = []
      const finished = []

      // Session id -> the project it runs for. The registry is the authority; it
      // is read as a lookup table once per build, not scanned per card. The same
      // pass numbers each project, which is what keeps the lanes in a stable
      // order: cards do not jump when a newer Session finishes elsewhere.
      const projectOf = new Map()
      const rankOf = new Map()
      let rank = 0
      for (const workspace of Array.isArray(projects) ? projects : []) {
        if (workspace === null || typeof workspace !== 'object') continue
        const title = typeof workspace.title === 'string' && workspace.title.trim() !== ''
          ? workspace.title.trim()
          : cwdLabel(workspace.path)
        if (title === '') continue
        const key = 'w/' + (typeof workspace.workspaceId === 'string' ? workspace.workspaceId : title)
        if (rankOf.has(key) === false) rankOf.set(key, rank)
        rank += 1
        for (const sessionId of Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []) {
          if (typeof sessionId === 'string' && projectOf.has(sessionId) === false) projectOf.set(sessionId, { key, title })
        }
      }

      for (const id of ids) {
        const row = byId[id]
        if (row === undefined || row === null) continue
        if (row.origin === 'subagent') continue
        if (row.blank === true) continue
        if (putAway.has(id)) continue

        const status = statuses !== undefined && statuses !== null && typeof statuses.get === 'function'
          ? statuses.get(id)
          : undefined
        const entry = live[id]
        const isRunning = (status !== undefined && status.running !== undefined ? status.running : row.running) === true
        // Two queues, two meanings, and only one of them is visible inside a
        // Session. `next-turn` is the message that will open the next turn — the
        // chat's own queue strip renders exactly this list. `next-step` rides
        // along the next step instead (schedule notices land here) and no chat
        // surface shows it, so the board counts it, names it, and never calls it
        // "queued": a card must never claim a number the Session cannot show.
        const inbox = inboxRows(row)
        const turnRows = inbox.turn
        const stepRows = inbox.step
        const hostQueued = entry !== undefined && typeof entry.queued === 'number' ? entry.queued : 0
        // A roster that does not carry the inbox yet falls back to the Host's
        // total, which then reads as that many turns — never as invented notices.
        const queuedTurn = turnRows !== undefined ? turnRows.length : stepRows === undefined ? hostQueued : 0
        const notices = stepRows !== undefined ? stepRows.length : 0
        const queuedCount = queuedTurn + notices

        // The Client saw a run start it cannot date: keep its own first observation
        // as the honest fallback while the Host snapshot is missing.
        if (isRunning) {
          if (firstSeen.has(id) === false) firstSeen.set(id, now)
        } else {
          firstSeen.delete(id)
        }

        const directory = cwdLabel(row.cwd)
        const item = {
          kind: 'session',
          id,
          title: titleOf(row, t),
          cwd: directory,
          project:
            projectOf.get(id) ??
            { key: 'c:' + (row.cwd ?? ''), title: directory === '' ? t('group.unfiled') : directory },
          pending:
            status !== undefined && status.pendingInteraction !== undefined && status.pendingInteraction !== null
              ? status.pendingInteraction.kind
              : undefined,
          running: isRunning,
          queued: queuedCount,
          queuedTurn,
          notices,
          // The roster carried no inbox for this Session, so the Host total is
          // all we know: neither number can be claimed, only the sum.
          splitUnknown: turnRows === undefined && stepRows === undefined,
          // Which scheduled tasks deliver into this Session, if any. Only the
          // queued lane renders it; the field rides on every item so a future
          // lane can read the same fact without rebuilding the board.
          schedules: boundTo[id],
          startedAt:
            entry !== undefined && typeof entry.runningSince === 'number'
              ? entry.runningSince
              : firstSeen.get(id),
          queuedSince: entry !== undefined && typeof entry.queuedSince === 'number' ? entry.queuedSince : undefined,
          finishedAt: typeof row.updatedAt === 'number' ? row.updatedAt : undefined,
          lastDurationMs:
            entry !== undefined && typeof entry.lastDurationMs === 'number' ? entry.lastDurationMs : undefined,
          // What this Session has spent so far, so a lane row can carry its own
          // figure without a second lookup. Absent without the token meter.
          tokens: ledger.perSession.get(id),
        }

        if (isRunning) {
          running.push(item)
          continue
        }
        if (queuedCount > 0) {
          queued.push(item)
          continue
        }
        // Finished, and not yet read: the Host's closing time of the last run is
        // the Session row's `updatedAt`. Once the person has put this finish
        // away — the board's own watermark is at or past it — or after the
        // window, it is history and leaves the board. A later finish of the same
        // Session is newer than the watermark, so it comes back. A hand mark is
        // the one exception to the window: the person said this one is unread.
        const finishedAt = item.finishedAt
        if (finishedAt === undefined) continue
        const readAt = seenAt[id]
        const handMarked = readAt === UNREAD_MARK
        if (handMarked === false) {
          if (now - finishedAt > DONE_WINDOW_MS) continue
          if (typeof readAt === 'number' && readAt >= finishedAt) continue
        }
        item.handMarked = handMarked
        finished.push(item)
      }

      running.sort((left, right) => (left.startedAt ?? 0) - (right.startedAt ?? 0))
      queued.sort((left, right) => (left.queuedSince ?? 0) - (right.queuedSince ?? 0))
      // Newest handoff first: the thing that just finished is what the person
      // came to the board to collect. A hand mark goes before all of it — the
      // person said "I still want this one", even if it finished a week ago, and
      // the project card's fold must not hide the row they just put back.
      finished.sort((left, right) => {
        if (left.handMarked !== right.handMarked) return left.handMarked === true ? -1 : 1
        return (right.finishedAt ?? 0) - (left.finishedAt ?? 0)
      })

      // Band the sorted list into one card per project. The rows keep the order
      // they were sorted in (oldest run first, newest finish first); the cards
      // themselves are put in project order by `orderGroups` below.
      const groupBy = (items, cap) => {
        const groups = []
        const byKey = new Map()
        for (const item of items) {
          let group = byKey.get(item.project.key)
          if (group === undefined) {
            group = { key: item.project.key, title: item.project.title, items: [], hidden: 0 }
            byKey.set(item.project.key, group)
            groups.push(group)
          }
          if (cap !== undefined && group.items.length >= cap) {
            group.hidden += 1
            continue
          }
          group.items.push(item)
        }
        return groups
      }
      // Project cards sit in the registry's own order (the sidebar's order);
      // projects the registry does not know — a Session outside any workspace —
      // trail alphabetically by title.
      const orderGroups = (groups) => {
        const rank = (group) => (rankOf.has(group.key) ? rankOf.get(group.key) : Number.MAX_SAFE_INTEGER)
        return [...groups].sort((left, right) => {
          const byRank = rank(left) - rank(right)
          if (byRank !== 0) return byRank
          return left.title.localeCompare(right.title, 'zh-Hans-CN')
        })
      }
      const runningGroups = orderGroups(groupBy(running))

      // Plugin work first asks nothing of a Session, so it never leaves the queued
      // lane: the market has not started it, and that is exactly what this lane
      // means. It keeps its own id space so a Session id can never collide.
      const plugin = []
      for (const operation of Array.isArray(marketQueue) ? marketQueue : EMPTY_MARKET_QUEUE) {
        plugin.push({
          kind: 'market',
          id: 'market/' + operation.id,
          opKind: operation.kind,
          title: operation.name,
          queuedSince: operation.createdAt,
          waitingAgents: operation.waitingAgents,
          running: false,
          queued: 1,
        })
      }
      plugin.sort((left, right) => (left.queuedSince ?? 0) - (right.queuedSince ?? 0))

      const queuedWork = queued.concat(plugin)

      return {
        running,
        runningGroups,
        finished,
        finishedGroups: orderGroups(groupBy(finished, DONE_PER_PROJECT)),
        queued: queuedWork,
        // Counts of what is actually on the board: there is no header summary any
        // more, but the lane heads still carry their own numbers.
        counts: { finished: finished.length, running: running.length, queued: queuedWork.length },
        // The consumption band's figures. `all` is every listed Session's
        // lifetime spend (the roster has no per-day split), `recent` is the
        // burn strip. Both are empty-shaped without the token meter.
        tokens: { all: ledger.all, recent: ledger.recent },
      }
    }

    /**
     * Whether the Session's own right-click menu offers "mark unread": every
     * ordinary, unarchived Session that has stopped and has no input waiting for
     * its next turn. The lane's window and the read watermark are deliberately
     * not part of it. A hand mark is how a Session that finished last week goes
     * back onto the board, and the board keeps a hand-marked finish in the lane
     * however old it is.
     *
     * A Session that is running right now is not a handoff yet, one with input
     * still queued for its next turn has not finished either, a blank one has
     * nothing to read, and a subagent is a child of someone else's work. An
     * archived Session was put away on purpose and does not come back.
     *
     * The Session open in the main column is a candidate too: the person may
     * want it back in the lane while they are still looking at it. Their own
     * mark outlives the "an open conversation is read" rule until they leave it
     * and come back, so the click is not taken away a frame later.
     */
    function unreadCandidate(ctx, sessionId) {
      const list = ctx.sessions.list.getSnapshot()
      const row = list !== null && list !== undefined && list.byId !== undefined ? list.byId[sessionId] : undefined
      if (row === undefined || row === null) return null
      if (row.origin === 'subagent' || row.blank === true || row.running === true) return null
      const inbox = inboxRows(row)
      const queued =
        (inbox.turn === undefined ? 0 : inbox.turn.length) + (inbox.step === undefined ? 0 : inbox.step.length)
      if (queued > 0) return null
      const registry = ctx.workspaces.list.getSnapshot()
      if (
        registry !== null &&
        registry !== undefined &&
        Array.isArray(registry.archivedSessionIds) &&
        registry.archivedSessionIds.includes(sessionId)
      ) {
        return null
      }
      return row
    }

    /**
     * What a running Session is doing right now. A pending interaction means
     * the turn is parked on the person — approval, plan review, or an answer —
     * and the board must say which, because it looks nothing like plain work.
     */
    function pendingLabel(item, t) {
      return item.pending === 'approval'
        ? t('state.approval')
        : item.pending === 'plan-review'
          ? t('state.plan')
          : item.pending === 'question'
            ? t('state.question')
            : t('state.running')
    }

    /**
     * One card's status sentence: what it is doing, or what it is waiting to
     * do. The wait is deliberately not part of this sentence — `CardStatus`
     * draws it at the card's right edge — so a line here is always words, and
     * never a stopwatch bolted onto the end of them.
     */
    function statusLine(item, now, t) {
      if (item.running) {
        const label = pendingLabel(item, t)
        if (item.startedAt === undefined || item.startedAt === null) return label
        return label + ' · ' + formatDuration(now - item.startedAt)
      }
      if (item.queued > 0) {
        // "排队" is reserved for what the Session itself shows in its queue
        // strip; side-band input is named as notices so the two numbers can be
        // checked against the Session one by one.
        const parts = []
        if (item.splitUnknown) parts.push(t('state.pendingInput', { n: item.queued }))
        else if (item.queuedTurn > 0) parts.push(t('state.queued', { n: item.queuedTurn }))
        if (item.splitUnknown === false && item.notices > 0) parts.push(t(item.queuedTurn > 0 ? 'state.noticesWith' : 'state.notices', { n: item.notices }))
        return parts.join(' · ')
      }
      if (item.finishedAt === undefined || item.finishedAt === null) return t('meta.agoMinutes', { n: 1 })
      return formatAgo(now - item.finishedAt, t)
    }

    /**
     * How long a queue has been waiting, in the units a list is read with:
     * `1分钟`, `6小时`, `1天`. A wait is a distance, not a run — its seconds do
     * not change what the person does with the card, and the tail of a status
     * line is the last place a `6:57:36` should sit, because a stopwatch there
     * reads as a turn still going. Empty when nothing is waiting.
     */
    function waitLabel(item, now, t) {
      if (typeof item.queuedSince !== 'number') return ''
      return formatAgo(now - item.queuedSince, t)
    }

    /**
     * One row of the finished lane. It is the handoff: the whole row opens the
     * Session (read it, continue it) and records the finish time as read, so
     * the row stays away until that Session finishes again. The lane keeps only
     * a title and a bare distance ("6小时"); keeping something to read is not a
     * second action, so the row does not carry a mark-as-read button of its own.
     */
    function DoneRow(props) {
      const item = props.item
      const t = props.t
      return h(
        'button',
        {
          type: 'button',
          className: 'tb-fin',
          'data-session-id': item.id,
          title: item.title,
          onClick: () => props.onOpen(item),
          'aria-label': t('card.open', { title: item.title }),
        },
        h('span', { className: 'tb-finMark', 'aria-hidden': true }),
        h('span', { className: 'tb-rowTitle' }, item.title),
        h('span', { className: 'tb-rowMeta' }, h('span', null, statusLine(item, props.now, t))),
      )
    }

    /**
     * A queued plugin operation's status sentence: what it will do and what it
     * is waiting for. The wait is counted from `createdAt` (the market's own
     * receipt) every tick and drawn at the card's right edge by `CardStatus`,
     * so it can outlast the poll interval by a lot without the sentence
     * growing a clock.
     */
    function marketStatusLine(item, t) {
      return (
        t('market.pending.' + item.opKind) +
        ' · ' +
        (item.waitingAgents > 0
          ? t('market.waitingAgents', { n: item.waitingAgents })
          : t('market.waitingLock'))
      )
    }
    //#endregion

    //#region components
    /**
     * Side-rail glyph: three board columns of different heights, plus the
     * unread count the row carries. The count is stamped on the row button as
     * one data attribute rather than rendered as a sibling: the sidebar shell
     * gives a panel row only a glyph seat and a text label, and its label is a
     * plain string from slot metadata. The stylesheet turns the attribute into
     * a flex item after the label (and a corner chip on the collapsed rail), so
     * no node is inserted into the shell's React tree and no re-render of the
     * row can drop the count.
     */
    function BoardIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 18
      const unread = useUnreadCount(props)
      const glyph = React.useRef(null)
      React.useLayoutEffect(() => {
        const node = glyph.current
        const row = node !== null && typeof node.closest === 'function' ? node.closest('button') : null
        if (row === null) return undefined
        if (unread > 0) {
          row.setAttribute('data-dsh-tb-unread', unread > UNREAD_BADGE_CAP ? UNREAD_BADGE_CAP + '+' : String(unread))
          // The wide row has a label after the glyph; the collapsed rail keeps
          // only the glyph, so the chip has to dock to its corner instead of
          // taking a slot in the row. `aria-hidden` marks the glyph itself.
          const titled = row.querySelector(':scope > span:not([aria-hidden="true"])') !== null
          if (titled) row.removeAttribute('data-dsh-tb-rail')
          else row.setAttribute('data-dsh-tb-rail', '')
        } else {
          row.removeAttribute('data-dsh-tb-unread')
          row.removeAttribute('data-dsh-tb-rail')
        }
        return () => {
          row.removeAttribute('data-dsh-tb-unread')
          row.removeAttribute('data-dsh-tb-rail')
        }
      }, [unread, size])
      return h(
        'svg',
        {
          ref: glyph,
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          'aria-hidden': true,
          style: { display: 'block' },
        },
        h('rect', { x: 3, y: 4, width: 5.4, height: 16, rx: 1.8, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('rect', { x: 9.3, y: 4, width: 5.4, height: 10.4, rx: 1.8, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('rect', { x: 15.6, y: 4, width: 5.4, height: 13, rx: 1.8, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', {
          d: 'M4.9 7.1h1.6M4.9 9.7h1.6M11.2 7.1h1.6M17.5 7.1h1.6M17.5 9.7h1.6',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinecap: 'round',
        }),
      )
    }

    /**
     * Menu glyph for "mark as unread": an eye with a slash, the same metaphor
     * the unread lane uses for a handoff that has not been looked at yet.
     */
    function UnreadIcon() {
      return h(EyeOffIcon, { size: 16 })
    }

    /**
     * The same eye-with-a-slash at any size: the menu uses it at 16px, the
     * onboarding's miniature at 11px.
     */
    function EyeOffIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 16
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': true,
          style: { display: 'block', flex: 'none' },
        },
        h('path', {
          d: 'M1.9 8s2.3-4.1 6.1-4.1S14.1 8 14.1 8s-2.3 4.1-6.1 4.1S1.9 8 1.9 8z',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinejoin: 'round',
        }),
        h('circle', { cx: 8, cy: 8, r: 2.1, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('path', { d: 'M2.6 13.4 13.4 2.6', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
      )
    }

    /** The onboarding's own close cross, at the 22px head's weight. */
    function CloseGlyph() {
      return h(
        'svg',
        { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, style: { display: 'block' } },
        h('path', { d: 'M4 4 12 12M12 4 4 12', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
      )
    }

    /**
     * The project card's folder: the header names a workspace, and the board
     * elsewhere calls that a project, so the mark is the one every file tree
     * already uses for a directory. Drawn at the same 1.5px weight and 16px box
     * as the board's other glyphs, so it sits in the header without a badge.
     */
    function FolderIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 14
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': true,
          style: { display: 'block' },
        },
        h('path', {
          d: 'M1.9 4.6c0-.7.6-1.3 1.3-1.3h2.9c.36 0 .7.15.94.42l.8.98h4.96c.72 0 1.3.58 1.3 1.3v5.3c0 .72-.58 1.3-1.3 1.3H3.2c-.72 0-1.3-.58-1.3-1.3z',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinejoin: 'round',
        }),
      )
    }

    /**
     * The unread lane's clear glyph: an upright broom. One press puts every
     * handoff on the lane away, the same mark a read card writes, so nothing
     * is deleted — any of them can come back from the Session's own menu.
     */
    function BroomIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 14
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': true,
          style: { display: 'block' },
        },
        h('path', { d: 'M8 1.5v6', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
        h('path', { d: 'M5.2 7.5h5.6l1 4.3H4.2z', fill: 'currentColor' }),
        h('path', { d: 'M4.2 11.8h7.6', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
        h('path', {
          d: 'M5 13.1v1.6M8 13.1v1.8M11 13.1v1.6',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinecap: 'round',
        }),
      )
    }

    /**
     * A card's status row: what it is waiting to do on the left, how long it
     * has waited on the right.
     *
     * The wait is bare and right-aligned (`1分钟`, `6小时`, `1天`) so a column of
     * queued cards reads like the finished lane's rows: whatever the words in
     * front of it, the figure lands on the same right edge, and the eye can
     * compare two waits without reading either sentence. It is a distance, not
     * a stopwatch — a `6:57:36` at the tail of a sentence is read as a turn
     * still going, and the seconds never change what the person does with the
     * card. The exact span stays one hover away, on the same span.
     */
    function CardStatus(props) {
      const item = props.item
      const t = props.t
      const wait = waitLabel(item, props.now, t)
      return h(
        'span',
        { className: props.live ? 'tb-cardStatus live' : 'tb-cardStatus' },
        h(
          'span',
          { className: 'tb-statusLead' },
          h('span', { className: props.dot }),
          h('span', { className: 'tb-statusWords' }, props.text),
        ),
        wait === ''
          ? null
          : h(
              'span',
              {
                className: 'tb-statusWait',
                title: t('meta.waited', { duration: formatDuration(props.now - item.queuedSince) }),
              },
              wait,
            ),
      )
    }

    /**
     * A card for one piece of queued plugin work. It has no destination — the
     * market owns the operation and the board only reports it — so it is a
     * notice rather than a button: no press, no keyboard stop, and a chip that
     * names what it is before the package name is read.
     */
    function MarketCard(props) {
      const item = props.item
      const t = props.t
      return h(
        'div',
        {
          className: 'tb-card tb-market',
          'data-market-op': item.id,
          title: t('market.card', { title: item.title }),
        },
        h(
          'span',
          { className: 'tb-cardTop' },
          h('span', { className: 'tb-cardTag' }, t('market.tag')),
          h('span', { className: 'tb-cardTitle' }, item.title),
        ),
        h('span', { className: 'tb-cardMeta' }, t('market.' + item.opKind)),
        h(CardStatus, {
          item,
          now: props.now,
          t,
          live: true,
          dot: 'tb-dot queued',
          text: marketStatusLine(item, t),
        }),
      )
    }

    function BoardCard(props) {
      const item = props.item
      const t = props.t
      const now = props.now
      if (item.kind === 'market') return h(MarketCard, { item, t, now })
      const status = statusLine(item, now, t)
      const live = item.running || item.queued > 0
      const dotClass = 'tb-dot ' + (item.running ? 'running tb-pulse' : item.queued > 0 ? 'queued' : 'idle')
      // A scheduled task that delivers into this Session is named at the head of
      // the card, with the same chip the plugin lane uses. The mark is a fact
      // about the Session, not about one queued message: it stays up while the
      // binding exists and names a paused task as paused on hover.
      const bound = item.schedules
      const scheduleCount = scheduleCountOf(bound)
      return h(
        'button',
        {
          type: 'button',
          className: live ? 'tb-card live' : 'tb-card',
          'data-session-id': item.id,
          'data-schedule-count': scheduleCount > 0 ? scheduleCount : undefined,
          onClick: () => props.onOpen(item.id),
          'aria-label':
            scheduleCount > 0
              ? t('card.openScheduled', { title: item.title, n: scheduleCount })
              : t('card.open', { title: item.title }),
          ...(item.notices > 0 ? { title: t('card.noticesHint', { n: item.notices }) } : {}),
        },
        h(
          'span',
          { className: 'tb-cardTop' },
          scheduleCount > 0
            ? h('span', { className: 'tb-cardTag', title: scheduleTipOf(bound, t) }, t('schedule.tag'))
            : null,
          h('span', { className: 'tb-cardTitle' }, item.title),
        ),
        h('span', { className: 'tb-cardMeta' }, item.cwd === '' ? t('card.noCwd') : item.cwd),
        h(CardStatus, { item, now, t, live, dot: dotClass, text: status }),
      )
    }

    /**
     * One Session inside a project card.
     *
     * The lane has already said "running", so a row says only what it adds: the
     * title, a turning light while the turn is live, and how long it has been
     * going. The one exception is a turn parked on the person — that is a
     * different state, so it keeps its words and its amber warning ring.
     */
    function RunningRow(props) {
      const item = props.item
      const t = props.t
      const now = props.now
      const attention = typeof item.pending === 'string'
      const elapsed =
        item.startedAt === undefined || item.startedAt === null
          ? ''
          : formatDuration(now - item.startedAt)
      return h(
        'button',
        {
          type: 'button',
          className: attention ? 'tb-row tb-rowAttention' : 'tb-row',
          'data-session-id': item.id,
          'data-attention': attention ? 'pending' : undefined,
          title: item.title,
          onClick: () => props.onOpen(item.id),
          'aria-label': attention
            ? t('card.openPending', { title: item.title, state: pendingLabel(item, t) })
            : t('card.open', { title: item.title }),
        },
        h('span', { className: 'tb-rowTitle' }, item.title),
        h(
          'span',
          { className: 'tb-rowMeta' },
          attention
            ? h('span', { className: 'tb-dot attention' })
            : h('span', { className: 'tb-spin', 'aria-hidden': true }),
          attention
            ? h('span', { className: 'tb-rowState' }, elapsed === ''
                ? pendingLabel(item, t)
                : pendingLabel(item, t) + ' · ' + elapsed)
            : h('span', null, elapsed),
        ),
      )
    }

    /** The hint's glyph: a question mark, at the lane head's own weight. */
    function GuideGlyph() {
      return h(
        'svg',
        { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, style: { display: 'block' } },
        h('circle', { cx: 8, cy: 8, r: 6.3, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('path', {
          d: 'M6 6.1a2 2 0 1 1 2.9 1.78c-.55.28-.9.7-.9 1.32v.35',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
        }),
        h('circle', { cx: 8, cy: 11.55, r: 0.78, fill: 'currentColor' }),
      )
    }

    /** The row's ⋯ button, drawn small enough for the miniature. */
    function MoreGlyph() {
      return h(
        'svg',
        { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': true, style: { display: 'block' } },
        h('circle', { cx: 3.2, cy: 8, r: 1.15 }),
        h('circle', { cx: 8, cy: 8, r: 1.15 }),
        h('circle', { cx: 12.8, cy: 8, r: 1.15 }),
      )
    }

    /** The pointer that does the two presses in the miniature. */
    function CursorGlyph() {
      return h(
        'svg',
        { width: 12, height: 15, viewBox: '0 0 12 15', fill: 'none', 'aria-hidden': true, style: { display: 'block' } },
        h('path', {
          d: 'M1.2 1.2 1.2 12.1 4.1 9.3 6.1 13.6 8.3 12.6 6.3 8.5 10.4 8.5Z',
          fill: '#fff',
          stroke: 'var(--dsw-alias-label-primary)',
          strokeWidth: 1.1,
          strokeLinejoin: 'round',
        }),
      )
    }

    /**
     * The miniature the onboarding plays: the Workspaces list on the left, this
     * lane on the right, the row's ⋯ button, the menu item that puts a Session
     * back, and the copy that lands in the lane. It is decorative — the step
     * list beside it carries the same three facts as text — so the whole stage
     * is hidden from assistive technology.
     */
    function GuideScene(props) {
      const t = props.t
      const phase = props.phase
      return h(
        'div',
        { className: 'tb-demo', 'data-phase': phase, 'aria-hidden': true },
        h(
          'div',
          { className: 'tb-demoPane tb-demoSide' },
          h('div', { className: 'tb-demoCaption' }, t('guide.demo.workspace')),
          h('div', { className: 'tb-demoRow' }, h('span', { className: 'tb-demoRowTitle' }, t('guide.demo.row1'))),
          h(
            'div',
            { className: 'tb-demoRow is-target' },
            h('span', { className: 'tb-demoRowTitle' }, t('guide.demo.target')),
            h('span', { className: 'tb-demoMoreTip' }, t('guide.demo.more')),
            h('span', { className: 'tb-demoMore' }, h(MoreGlyph, null)),
          ),
          h('div', { className: 'tb-demoRow' }, h('span', { className: 'tb-demoRowTitle' }, t('guide.demo.row2'))),
          h('div', { className: 'tb-demoRow' }, h('span', { className: 'tb-demoRowTitle' }, t('guide.demo.row3'))),
        ),
        h(
          'div',
          { className: 'tb-demoPane tb-demoCol' },
          h(
            'div',
            { className: 'tb-demoHead' },
            h('span', { className: 'tb-demoDot' }),
            h('span', null, t('guide.demo.col')),
            h('span', { className: 'tb-demoCount' }, phase >= 4 ? '3' : '2'),
          ),
          h('div', { className: 'tb-demoCard slot1' }, t('guide.demo.card')),
          h('div', { className: 'tb-demoCard slot2' }, t('guide.demo.card2')),
          h('div', { className: 'tb-demoCard slot3' }, t('guide.demo.card3')),
        ),
        h(
          'div',
          { className: 'tb-demoMenu' },
          h('div', { className: 'tb-demoItem' }, t('guide.demo.pin')),
          h(
            'div',
            { className: 'tb-demoItem is-hot' },
            h(EyeOffIcon, { size: 11 }),
            h('span', null, t('guide.demo.mark')),
          ),
          h('div', { className: 'tb-demoItem' }, t('guide.demo.archive')),
        ),
        h('div', { className: 'tb-demoGhost' }, t('guide.demo.target')),
        h('div', { className: 'tb-demoCursor' }, h(CursorGlyph, null)),
      )
    }

    /**
     * The unread lane's onboarding. Hover or focus opens it, a press pins it,
     * Escape or a press outside closes it. The scene loops only while it is on
     * screen, so a closed popover keeps no timer alive; under a reduced-motion
     * preference it stops on the last frame instead of looping.
     */
    function UnreadGuide(props) {
      const t = props.t
      const [open, setOpen] = React.useState(false)
      const [pinned, setPinned] = React.useState(false)
      const [phase, setPhase] = React.useState(0)
      const [run, setRun] = React.useState(0)
      const [seen, setSeen] = React.useState(() => guideWasOpened())
      const still = React.useMemo(() => reducedMotion(), [])
      const wrap = React.useRef(null)
      const enter = React.useRef(0)
      const leave = React.useRef(0)

      React.useEffect(() => {
        if (open === false) return undefined
        if (still === true) {
          setPhase(GUIDE_PHASES.length - 1)
          return undefined
        }
        let index = 0
        let timer = 0
        setPhase(0)
        const step = () => {
          timer = window.setTimeout(() => {
            index = (index + 1) % GUIDE_PHASES.length
            setPhase(index)
            step()
          }, GUIDE_PHASES[index])
        }
        step()
        return () => window.clearTimeout(timer)
      }, [open, still, run])

      // Opening it once is the whole point of the ring around the glyph.
      React.useEffect(() => {
        if (open === false) return
        setSeen(true)
        rememberGuideOpened()
      }, [open])

      React.useEffect(() => {
        if (open === false) return undefined
        const away = (event) => {
          const node = wrap.current
          if (node !== null && node !== undefined && typeof node.contains === 'function' && node.contains(event.target)) return
          setPinned(false)
          setOpen(false)
        }
        const key = (event) => {
          if (event.key !== 'Escape') return
          setPinned(false)
          setOpen(false)
        }
        document.addEventListener('mousedown', away, true)
        document.addEventListener('keydown', key)
        return () => {
          document.removeEventListener('mousedown', away, true)
          document.removeEventListener('keydown', key)
        }
      }, [open])

      const show = () => {
        window.clearTimeout(leave.current)
        window.clearTimeout(enter.current)
        enter.current = window.setTimeout(() => setOpen(true), 90)
      }
      const hide = () => {
        window.clearTimeout(enter.current)
        window.clearTimeout(leave.current)
        if (pinned === true) return
        leave.current = window.setTimeout(() => setOpen(false), 160)
      }
      const toggle = () => {
        window.clearTimeout(enter.current)
        window.clearTimeout(leave.current)
        if (open === true && pinned === true) {
          setOpen(false)
          setPinned(false)
          return
        }
        setOpen(true)
        setPinned(true)
      }
      const activeStep = still === true ? -1 : phase <= 1 ? 0 : phase <= 3 ? 1 : 2
      return h(
        'span',
        {
          className: 'tb-hintWrap',
          ref: wrap,
          onMouseEnter: show,
          onMouseLeave: hide,
          onFocus: () => {
            window.clearTimeout(enter.current)
            setOpen(true)
          },
          onBlur: (event) => {
            if (event.currentTarget.contains(event.relatedTarget)) return
            hide()
          },
        },
        h(
          'button',
          {
            type: 'button',
            className: 'tb-hint' + (seen === true ? '' : ' is-new') + (open === true ? ' is-open' : ''),
            title: t('guide.hint'),
            'aria-label': t('guide.hint'),
            'aria-expanded': open === true,
            'aria-controls': open === true ? GUIDE_ID : undefined,
            onClick: toggle,
          },
          h(GuideGlyph, null),
        ),
        open === false
          ? null
          : h(
              'div',
              {
                className: 'tb-guide',
                id: GUIDE_ID,
                role: 'dialog',
                'aria-label': t('guide.title'),
                tabIndex: -1,
              },
              h(
                'div',
                { className: 'tb-guideHead' },
                h('span', { className: 'tb-guideTitle' }, t('guide.title')),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tb-guideClose',
                    title: t('guide.close'),
                    'aria-label': t('guide.close'),
                    onClick: () => {
                      setPinned(false)
                      setOpen(false)
                    },
                  },
                  h(CloseGlyph, null),
                ),
              ),
              h('p', { className: 'tb-guideLead' }, t('guide.lead')),
              h(GuideScene, { t, phase }),
              h(
                'ol',
                { className: 'tb-guideSteps' },
                ['guide.step1', 'guide.step2', 'guide.step3'].map((key, index) =>
                  h(
                    'li',
                    { key, className: 'tb-guideStep' + (activeStep === index ? ' is-active' : '') },
                    h('span', { className: 'tb-guideNum' }, String(index + 1)),
                    h('span', null, t(key)),
                  ),
                ),
              ),
              h('p', { className: 'tb-guideNote' }, t('guide.note')),
              h(
                'div',
                { className: 'tb-guideFoot' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tb-guideBtn ghost',
                    onClick: () => setRun((value) => value + 1),
                  },
                  t('guide.replay'),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tb-guideBtn',
                    onClick: () => {
                      setPinned(false)
                      setOpen(false)
                    },
                  },
                  t('guide.gotIt'),
                ),
              ),
            ),
      )
    }

    /**
     * One project's band in the running lane: a single card holding the name,
     * how many Sessions it is running, and one row each. A board that mixes five
     * projects into one list cannot answer "is anything still running for this
     * repo", which is what the lane is read for.
     */
    function ProjectGroup(props) {      const group = props.group
      const t = props.t
      return h(
        'div',
        {
          className: 'tb-proj',
          'data-project': group.key,
          role: 'group',
          'aria-label': t('group.title', { title: group.title }),
        },
        h(
          'div',
          { className: 'tb-projHead', title: group.title },
          h('span', { className: 'tb-projIcon' }, h(FolderIcon, { size: 14 })),
          h('span', { className: 'tb-projName' }, group.title),
          h('span', { className: 'tb-projCount' }, String(group.items.length + group.hidden)),
        ),
        h(
          'div',
          { className: 'tb-projBody' },
          group.items.map((item) =>
            props.done === true
              ? h(DoneRow, { key: item.id, item, t, now: props.now, onOpen: props.onOpen })
              : h(RunningRow, { key: item.id, item, t, now: props.now, onOpen: props.onOpen }),
          ),
        ),
        group.hidden > 0
          ? h('div', { className: 'tb-projMore' }, t('more.done', { n: group.hidden }))
          : null,
      )
    }

    /**
     * The watermark inside an empty lane. Three lanes go quiet in three
     * different moods, so each gets its own doodle and a katakana sound effect
     * at 10–15% ink — enough to read as a manga panel of silence, not enough to
     * compete with the one line of copy below it. The lane head already carries
     * the count (`0`), so the copy is a single punchline instead of a headline
     * plus an explanation. Everything here is decorative and aria-hidden; the
     * lane itself stays a plain bordered box.
     */
    const EMPTY_DOODLES = {
      finished: ['M24 7l3.7 12.3L40 23l-12.3 3.7L24 39l-3.7-12.3L8 23l12.3-3.7z', 'M12 9l3.5 3.5', 'M36 9l-3.5 3.5'],
      running: [
        'M14 22h18v9a6 6 0 0 1-6 6h-6a6 6 0 0 1-6-6z',
        'M32 25h3a4 4 0 0 1 0 8h-3',
        'M20 13c0 2 2 2 2 4',
        'M26 11c0 2 2 2 2 4',
      ],
      queued: ['M8 15h32v18H8z', 'M19 15v18', 'M24 21h11', 'M24 27h7'],
    }

    function EmptyState(props) {
      const kind = props.kind
      const t = props.t
      const paths = EMPTY_DOODLES[kind] ?? EMPTY_DOODLES.finished
      return h(
        'div',
        { className: 'tb-empty', 'data-kind': kind },
        h(
          'span',
          { className: 'tb-emptyArt', 'aria-hidden': true },
          h('span', { className: 'tb-emptyScreen' }),
          h('span', { className: 'tb-emptySfx' }, t('empty.' + kind + '.sfx')),
        ),
        h(
          'svg',
          {
            className: 'tb-emptyDoodle',
            viewBox: '0 0 48 48',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.7,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': true,
          },
          paths.map((d, index) => h('path', { key: index, d })),
        ),
        h('span', { className: 'tb-emptyText' }, t('empty.' + kind)),
      )
    }

    /** The notification guide's glyph: one bell, outline only. */
    function BellIcon() {
      return h(
        'svg',
        { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, style: { display: 'block' } },
        h('path', {
          d: 'M8 2.3a3.3 3.3 0 0 0-3.3 3.3v2L3.6 10h8.8l-1.1-2.4v-2A3.3 3.3 0 0 0 8 2.3Z',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinejoin: 'round',
        }),
        h('path', { d: 'M6.4 12.2a1.65 1.65 0 0 0 3.2 0', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
      )
    }

    /**
     * The system settings pane that owns notification permission. macOS and
     * Windows both expose a URL scheme for it; the board cannot flip the switch
     * itself, but it can put the person in front of it.
     */
    /**
     * The Host-side opener, installed when the board's Remote binds. The page
     * cannot open a non-http scheme itself — Electron denies that navigation —
     * so the button asks the Host first and only then tries the scheme.
     */
    let hostSettingsOpener = null

    function notificationSettingsTarget() {
      if (typeof navigator === 'undefined') return ''
      const platform = typeof navigator.platform === 'string' ? navigator.platform : ''
      const agent = typeof navigator.userAgent === 'string' ? navigator.userAgent : ''
      if (/Mac/i.test(platform) || /Mac OS X/i.test(agent)) {
        return 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'
      }
      if (/Win/i.test(platform) || /Windows/i.test(agent)) return 'ms-settings:notifications'
      return ''
    }

    /**
     * Open that pane. A hidden anchor is used rather than `location.href`, so a
     * shell that refuses the scheme leaves the board where it was. Returns
     * whether a target existed at all; the popover keeps the written path
     * either way, because the scheme may be ignored inside a desktop shell.
     */
    function openNotificationSettings() {
      if (typeof hostSettingsOpener === 'function') {
        Promise.resolve()
          .then(hostSettingsOpener)
          .then((opened) => {
            if (opened !== true) openNotificationSettingsLink()
          })
          .catch(() => openNotificationSettingsLink())
        return true
      }
      return openNotificationSettingsLink()
    }

    /** The last resort: hand the scheme to the page. Harmless where it is ignored. */
    function openNotificationSettingsLink() {
      const target = notificationSettingsTarget()
      if (target === '') return false
      try {
        const link = document.createElement('a')
        link.href = target
        link.rel = 'noreferrer'
        link.style.display = 'none'
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        return true
      } catch {
        return false
      }
    }

    /**
     * The four states of the notification copy, read in one place so the header
     * chip and its popover cannot describe the permission differently. `tested`
     * only changes the sentence right after a test banner was raised; `failed`
     * belongs to a press that did not open the door.
     */
    function notifyCopy(t, permission, tested, failed, delivered) {
      if (permission === 'granted') {
        return {
          title: t('notify.grantedTitle'),
          lead: failed === true
            ? t('notify.failed')
            : delivered === 'shown'
              ? t('notify.delivered')
              : delivered === 'silent'
                ? t('notify.silent')
                : tested === true
                  ? t('notify.tested')
                  : t('notify.grantedLead'),
        }
      }
      if (permission === 'denied') {
        return { title: t('notify.deniedTitle'), lead: t('notify.deniedLead') }
      }
      if (permission === 'unsupported') {
        return { title: t('notify.unsupportedTitle'), lead: t('notify.unsupportedLead') }
      }
      return {
        title: t('notify.title'),
        lead: failed === true ? t('notify.failed') : t('notify.lead'),
      }
    }

    /**
     * The board's one notification control, in the header to the right of the
     * update time and drawn like the old desk-horn pill: a stamped bell and a
     * word. A press opens a small popover rather than acting invisibly — the
     * permission prompt only appears once, the system-settings path needs two
     * lines, and a test banner is worth offering right where the state is shown.
     *
     * The press is also where the board is allowed to act for the person:
     * `default` asks for the permission from this gesture (inside a desktop
     * shell that may resolve without a prompt), `denied` opens the system
     * notifications pane, and every state keeps a "open system settings" button
     * because the web permission can read `granted` while the operating system
     * still drops the banner.
     */
    function NotifyEntry(props) {
      const t = props.t
      const permission = props.permission
      const [busy, setBusy] = React.useState(false)
      const [tested, setTested] = React.useState(false)
      const [delivered, setDelivered] = React.useState('')
      const [toast, setToast] = React.useState('')
      const toastTimer = React.useRef(0)
      const [failed, setFailed] = React.useState(false)
      const [pinned, setPinned] = React.useState(false)
      const testTimer = React.useRef(0)
      const silentTimer = React.useRef(0)
      const leaveTimer = React.useRef(0)
      const wrap = React.useRef(null)
      React.useEffect(
        () => () => {
          window.clearTimeout(testTimer.current)
          window.clearTimeout(silentTimer.current)
          window.clearTimeout(leaveTimer.current)
          window.clearTimeout(toastTimer.current)
        },
        [],
      )
      // The bubble is a hover remark first and a panel second, like the desk
      // horn it borrows its manners from: pointing at the pill opens it and
      // leaving puts it away, a press pins it, and Escape or a press outside
      // releases it. The popover lives inside this wrapper, so moving the
      // pointer into it — or pressing one of its buttons — never counts as
      // leaving.
      React.useEffect(() => {
        if (props.open !== true) return undefined
        const away = (event) => {
          const node = wrap.current
          if (node !== null && node !== undefined && typeof node.contains === 'function' && node.contains(event.target)) return
          setPinned(false)
          props.onClose()
        }
        const key = (event) => {
          if (event.key !== 'Escape') return
          setPinned(false)
          props.onClose()
        }
        document.addEventListener('mousedown', away, true)
        document.addEventListener('keydown', key)
        return () => {
          document.removeEventListener('mousedown', away, true)
          document.removeEventListener('keydown', key)
        }
      }, [props.open])

      /**
       * Ask the shell for the permission. A refusal, a dismissed prompt and a
       * missing request API all end with the system pane opened: the web answer
       * cannot grant an operating-system permission, so the next useful step is
       * always the switch itself.
       */
      const ask = () => {
        if (notificationsSupported() === false) {
          openNotificationSettings()
          return
        }
        setBusy(true)
        setFailed(false)
        let pending
        try {
          pending = typeof window.Notification.requestPermission === 'function'
            ? window.Notification.requestPermission()
            : null
        } catch {
          pending = null
        }
        Promise.resolve(pending).then(
          () => {
            setBusy(false)
            const next = notificationPermission()
            if (typeof props.onPermission === 'function') props.onPermission(next)
            if (next !== 'granted') {
              setFailed(true)
              openNotificationSettings()
            }
          },
          () => {
            setBusy(false)
            setFailed(true)
            openNotificationSettings()
          },
        )
      }

      const test = () => {
        setDelivered('')
        window.clearTimeout(silentTimer.current)
        const shown = showNotification(
          t('notify.testTitle'),
          t('notify.testBody'),
          'dsh-taskboard/test',
          null,
          (state) => {
            window.clearTimeout(silentTimer.current)
            setDelivered(state)
            if (state === 'error') setFailed(true)
          },
        )
        setTested(shown)
        window.clearTimeout(toastTimer.current)
        setToast(shown === true ? t('notify.toastSent') : t('notify.toastFailed'))
        toastTimer.current = window.setTimeout(() => setToast(''), 2600)
        // The constructor can succeed while the platform never presents the
        // banner. If `onshow` does not arrive shortly, say so — that separates
        // "the page could not send" from "the system decided not to show".
        if (shown === true) {
          silentTimer.current = window.setTimeout(() => {
            setDelivered((current) => (current === '' ? 'silent' : current))
          }, 1800)
        }
        // A shell that refuses the constructor is the one failure the page can
        // see; take the person to the switch instead of leaving the press silent.
        if (shown === false) {
          setFailed(true)
          openNotificationSettings()
        }
        window.clearTimeout(testTimer.current)
        testTimer.current = window.setTimeout(() => {
          setTested(false)
          setDelivered('')
        }, 3200)
      }

      const show = () => {
        window.clearTimeout(leaveTimer.current)
        if (props.open !== true) props.onOpen()
      }
      const hide = () => {
        window.clearTimeout(leaveTimer.current)
        if (pinned === true) return
        leaveTimer.current = window.setTimeout(() => props.onClose(), 150)
      }
      const release = () => {
        setPinned(false)
        props.onClose()
      }
      const press = () => {
        if (props.open === true && pinned === true) {
          release()
          return
        }
        setPinned(true)
        show()
        if (permission === 'default') ask()
        else if (permission === 'denied') openNotificationSettings()
      }

      const copy = notifyCopy(t, permission, tested, failed, delivered)
      const settings = h(
        'button',
        {
          type: 'button',
          className: 'tb-notifyBtn is-ghost',
          title: t('notify.note'),
          onClick: openNotificationSettings,
        },
        t('notify.openSettings'),
      )
      const foot = h(
        'div',
        { className: 'tb-notifyPopFoot' },
        permission === 'granted' || permission === 'default' || permission === 'unsupported' ? settings : null,
        permission === 'granted'
          ? h('button', { type: 'button', className: 'tb-notifyBtn', onClick: test }, t('notify.test'))
          : permission === 'default'
            ? h(
                'button',
                { type: 'button', className: 'tb-notifyBtn', disabled: busy, onClick: ask },
                busy === true ? t('notify.enabling') : t('notify.enable'),
              )
            : permission === 'denied'
              ? h('button', { type: 'button', className: 'tb-notifyBtn', onClick: openNotificationSettings }, t('notify.openSettings'))
              : null,
      )
      return h(
        'div',
        {
          className: 'tb-notifyWrap',
          ref: wrap,
          onMouseEnter: show,
          onMouseLeave: hide,
          onFocus: show,
          onBlur: (event) => {
            const next = event.relatedTarget
            if (next instanceof Node && event.currentTarget.contains(next)) return
            hide()
          },
        },
        h(
          'button',
          {
            type: 'button',
            className: 'tb-notifyEntry',
            'data-state': permission,
            title: copy.title,
            'aria-haspopup': 'dialog',
            'aria-expanded': props.open === true,
            'aria-controls': props.open === true ? NOTIFY_POP_ID : undefined,
            onClick: press,
          },
          h('span', { className: 'tb-notifySeal', 'aria-hidden': true }, h(BellIcon, null)),
          h('span', { className: 'tb-notifyEntryLabel' }, t('notify.entry')),
        ),
        toast === ''
          ? null
          : h('div', { className: 'tb-notifyToast', role: 'status' }, toast),
        props.open !== true
          ? null
          : h(
              'div',
              {
                className: 'tb-notifyPop',
                id: NOTIFY_POP_ID,
                role: 'dialog',
                'aria-label': copy.title,
              },
              h('span', { className: 'tb-notifySfx', 'aria-hidden': true }, 'ピコン'),
              h('span', { className: 'tb-notifyBurst', 'aria-hidden': true }),
              h('span', { className: 'tb-notifyTag' }, t('notify.tag')),
              h(
                'button',
                {
                  type: 'button',
                  className: 'tb-notifyPopClose',
                  title: t('notify.close'),
                  'aria-label': t('notify.close'),
                  onClick: release,
                },
                h(CloseGlyph, null),
              ),
              h('p', { className: 'tb-notifyPopTitle' }, copy.title),
              h('p', { className: 'tb-notifyPopLead' }, copy.lead),
              h('p', { className: 'tb-notifyNote' }, t('notify.note')),
              permission === 'granted' ? h('p', { className: 'tb-notifyNote' }, t('notify.tip')) : null,
              foot,
              h('span', { className: 'tb-notifyDots', 'aria-hidden': true }),
              h('span', { className: 'tb-notifySlash', 'aria-hidden': true }),
            ),
      )
    }

    function BoardColumn(props) {
      const t = props.t
      const kind = props.kind
      const items = props.items
      const title = t('col.' + kind)
      const groups = props.groups
      const done = kind === 'finished'
      return h(
        'section',
        { className: 'tb-col' + (done ? ' tb-colDone' : ''), 'data-kind': kind, 'aria-label': title },
        h(
          'div',
          { className: 'tb-colHead' },
          h(
            'span',
            { className: 'tb-colTitle' },
            h('span', { className: 'tb-dot ' + kind }),
            h('span', null, title),
          ),
          h('span', { className: 'tb-colCount' }, String(items.length)),
          done ? h(UnreadGuide, { t }) : null,
          done
            ? h(
                'div',
                { className: 'tb-colActions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tb-sweep',
                    title: t('done.clearAll'),
                    'aria-label': t('done.clearAll'),
                    disabled: items.length === 0,
                    onClick: () => props.onClearAll(),
                  },
                  h(BroomIcon, null),
                ),
              )
            : null,
        ),
        h(
          'div',
          { className: 'tb-colBody' },
          items.length === 0
            ? h(EmptyState, { kind, t })
            : groups !== undefined
              ? groups.map((group) =>
                  h(ProjectGroup, {
                    key: group.key,
                    group,
                    done,
                    t,
                    now: props.now,
                    onOpen: props.onOpen,
                  }),
                )
              : items.map((item) =>
                  h(BoardCard, { key: item.id, item, t, now: props.now, onOpen: props.onOpen }),
                ),
        ),
      )
    }

    /**
     * The page: header counts, one column per state, and a one-second tick that
     * also refreshes the Host snapshot so durations stay live.
     */
    //#region consumption band
    /**
     * Whether the shell is narrow enough that the strip must shorten. Same
     * breakpoint as the stylesheet's 760px rule, so the ten bars and the
     * ten-bar layout always agree. Read through `matchMedia` rather than a
     * resize listener: it fires exactly when the answer changes.
     */
    function useNarrowStrip() {
      const [narrow, setNarrow] = React.useState(() => isNarrowStrip())
      React.useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
        const query = window.matchMedia('(max-width: 760px)')
        const onChange = () => setNarrow(query.matches)
        setNarrow(query.matches)
        query.addEventListener('change', onChange)
        return () => query.removeEventListener('change', onChange)
      }, [])
      return narrow
    }

    function isNarrowStrip() {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
      try {
        return window.matchMedia('(max-width: 760px)').matches
      } catch {
        return false
      }
    }

    /** Whether this machine asks for less motion; read once per change, not per frame. */
    function usePrefersReducedMotion() {
      const [reduced, setReduced] = React.useState(() => prefersReducedMotion())
      React.useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
        const query = window.matchMedia('(prefers-reduced-motion: reduce)')
        const onChange = () => setReduced(query.matches)
        setReduced(query.matches)
        query.addEventListener('change', onChange)
        return () => query.removeEventListener('change', onChange)
      }, [])
      return reduced
    }

    function prefersReducedMotion() {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
      try {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches
      } catch {
        return false
      }
    }

    /**
     * A number that walks to its target instead of jumping: 520ms, cubic
     * ease-out. The page re-renders every second, so the effect only runs when
     * the value itself changed — a ticking clock must not restart the tween.
     * Reduced motion (and a zero duration) makes it instant.
     */
    function useTweenedNumber(target, duration) {
      const [shown, setShown] = React.useState(target)
      const shownRef = React.useRef(target)
      React.useEffect(() => {
        const from = shownRef.current
        if (Number.isFinite(target) === false || target === from) return () => {}
        if (duration <= 0) {
          shownRef.current = target
          setShown(target)
          return () => {}
        }
        const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
        let frame = 0
        const tick = (at) => {
          const progress = Math.min(1, Math.max(0, (at - startedAt) / duration))
          const eased = 1 - Math.pow(1 - progress, 3)
          const value = from + (target - from) * eased
          shownRef.current = value
          setShown(value)
          if (progress < 1) frame = requestAnimationFrame(tick)
        }
        frame = requestAnimationFrame(tick)
        return () => cancelAnimationFrame(frame)
      }, [target, duration])
      return shown
    }

    function readBandFolded() {
      if (typeof window === 'undefined') return false
      try {
        return window.localStorage.getItem(BAND_KEY) === 'folded'
      } catch {
        return false
      }
    }

    function writeBandFolded(folded) {
      if (typeof window === 'undefined') return
      try {
        window.localStorage.setItem(BAND_KEY, folded ? 'folded' : 'open')
      } catch {
        /* a blocked storage keeps the band open for this visit */
      }
    }

    /** `today` only when the person chose it and the Host can answer. */
    function readBandMode() {
      if (typeof window === 'undefined') return 'total'
      try {
        return window.localStorage.getItem(BAND_MODE_KEY) === 'today' ? 'today' : 'total'
      } catch {
        return 'total'
      }
    }

    function writeBandMode(mode) {
      if (typeof window === 'undefined') return
      try {
        window.localStorage.setItem(BAND_MODE_KEY, mode === 'today' ? 'today' : 'total')
      } catch {
        /* a blocked storage keeps this visit on the default */
      }
    }

    /** The band's only control: fold the reading down to one line. */
    function ChevronIcon(props) {
      return h(
        'svg',
        {
          width: 14,
          height: 14,
          viewBox: '0 0 14 14',
          fill: 'none',
          'aria-hidden': true,
          style: { transform: props.up ? 'rotate(180deg)' : 'none', transition: 'transform .18s ease' },
        },
        h('path', {
          d: 'M3.5 5.5 7 9l3.5-3.5',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    /**
     * The bottom of the board: an ink screen with three readings printed over
     * it. The figures are the roster's lifetime token spend — the Session list
     * carries no per-day split, so the band calls it what it is (累计) and puts
     * today's handoffs beside it rather than inventing a daily figure. The
     * moving parts are decoration: a drifting dot screen, two breathing washes,
     * a ripple for each settled handoff, and an ember that pulses only while
     * something is running. All of them stop under reduced motion; none of them
     * owns a pointer.
     */
    function TokenBand(props) {
      const t = props.t
      // The bar under the pointer, if any. A 5px target gets no native tooltip
      // worth waiting for, so the card is drawn by this component. The pointer
      // stores an id, not the item: the roster re-reads every second and the
      // turn count lands after the card is already open, so the card must be
      // rebuilt from the current bar rather than from the hovered snapshot.
      const [hoveredId, setHoveredId] = React.useState(null)
      // The strip's single tab stop. Thirty buttons would otherwise be thirty
      // stops on the way to the page's next control; with a roving index the
      // strip is one stop, and the arrow keys walk the bars inside it.
      const [cursor, setCursor] = React.useState(-1)
      const orderRef = React.useRef([])
      const barRefs = React.useRef([])
      const narrow = useNarrowStrip()
      const tokens = props.tokens
      const all = tokens !== undefined && tokens !== null ? tokens.all : undefined
      // The Host's day ledger, absent on an older Host. Without it the toggle
      // stays hidden rather than offering a view that cannot answer.
      const todayAll = tokens !== undefined && tokens !== null ? tokens.todayAll : undefined
      const hasToday = todayAll !== undefined && todayAll !== null
      const [mode, setMode] = React.useState(readBandMode)
      const activeMode = hasToday && mode === 'today' ? 'today' : 'total'
      const reading = activeMode === 'today' ? todayAll : all
      const hasMeter = reading !== undefined && reading !== null
      const total = hasMeter && typeof reading.total === 'number' ? reading.total : 0
      const shown = useTweenedNumber(total, props.reduced ? 0 : 520)
      const cacheHit =
        hasMeter && typeof reading.cacheHit === 'number' ? Math.round(reading.cacheHit * 100) : null
      const recent = tokens !== undefined && tokens !== null && Array.isArray(tokens.recent) ? tokens.recent : []
      // Today is a spend view: only a Session that actually spent something
      // today earns a bar. Lifetime keeps every recent Session, even a stub at
      // zero, so "30" keeps meaning 30.
      const source =
        activeMode === 'today' ? recent.filter((item) => typeof item.today === 'number' && item.today > 0) : recent
      // The strip is the last 30 Sessions, whether or not each of them spent
      // anything: an empty one still draws a stub, so "30" means 30. A narrow
      // shell keeps the most recent ten — the bars are a way back in, so they
      // are not dropped there.
      const incoming = source.slice(-(narrow ? BAND_BARS_NARROW : BAND_BARS))
      // While the pointer is on the strip (or a bar holds focus) the order is
      // pinned. The roster re-reads every second and the strip is ordered by
      // "last active", so a Session finishing mid-hover would otherwise slide
      // every bar one slot left — and a click would open the neighbour. New or
      // gone bars still enter and leave at the edges; the rest keep their slot
      // until the pointer leaves.
      const engaged = hoveredId !== null
      if (engaged === false) {
        orderRef.current = incoming.map((item) => item.id)
      } else {
        const present = new Map(incoming.map((item) => [item.id, item]))
        const kept = orderRef.current.filter((id) => present.has(id))
        for (const item of incoming) if (kept.includes(item.id) === false) kept.push(item.id)
        orderRef.current = kept
      }
      const byId = new Map(incoming.map((item) => [item.id, item]))
      const bars = orderRef.current.map((id) => byId.get(id)).filter(Boolean)
      // The figure the bar stands for: lifetime tokens or today's.
      const metricOf = (item) => (activeMode === 'today' ? (item.today ?? 0) : item.tokens)
      const peak = bars.reduce((max, item) => Math.max(max, metricOf(item)), 1)
      const hot = new Set(
        [...bars]
          .sort((left, right) => metricOf(right) - metricOf(left))
          .slice(0, 3)
          .map((item) => item.id),
      )
      const hovered = hoveredId === null ? null : bars.find((item) => item.id === hoveredId) ?? null
      // The tab stop follows the last bar touched or focused; a shrunk strip
      // clamps it to the newest bar rather than leaving it off the end.
      const activeIndex = cursor >= 0 && cursor < bars.length ? cursor : bars.length - 1
      const focusBar = (to) => {
        const next = Math.max(0, Math.min(bars.length - 1, to))
        setCursor(next)
        const element = barRefs.current[next]
        if (element !== null && element !== undefined) element.focus()
      }

      // Switching the figure resets the strip: the two views do not share a
      // bar set, so a pinned order or a tab stop carried over would point at a
      // bar that is not there any more.
      const chooseMode = (next) => {
        if (next === activeMode) return
        setMode(next)
        writeBandMode(next)
        orderRef.current = []
        setCursor(-1)
        setHoveredId(null)
      }
      // A bar can leave the strip while its card is open (the roster re-reads
      // every second); drop the card rather than describing a gone bar.
      React.useEffect(() => {
        if (hoveredId === null) return
        if (bars.some((item) => item.id === hoveredId)) return
        setHoveredId(null)
      }, [bars, hoveredId])
      const folded = props.folded === true
      // One sentence for assistive tech and the hover tooltip: the visual line
      // is four spans separated by flex gaps, which a reader would otherwise
      // announce as one run-on number.
      const summary = hasMeter
        ? t(activeMode === 'today' ? 'band.summaryToday' : 'band.summary', {
            tokens: formatTokenExact(reading.total),
            i: formatTokenExact(reading.uncachedInputTokens),
            o: formatTokenExact(reading.outputTokens),
            p: cacheHit === null ? '—' : cacheHit,
            f: all !== undefined ? all.todayFinishes : 0,
            n: props.running,
          })
        : t('band.noMeter')
      return h(
        'section',
        {
          className: 'tb-band' + (folded ? ' is-folded' : ''),
          'aria-label': t('band.label'),
          title: summary,
        },
        h(
          'div',
          { className: 'tb-bandGround', 'aria-hidden': true },
          h('div', { className: 'tb-dotsScreen' }, h('div', { className: 'tb-dots' })),
          h('div', { className: 'tb-blob tb-blob1' }),
          h('div', { className: 'tb-blob tb-blob2' }),
          props.ripples.map((ripple) =>
            h('span', { key: ripple.id, className: 'tb-ripple', style: { left: ripple.x + '%' } }),
          ),
        ),
        h(
          'div',
          { className: 'tb-bandMain' },
          h('div', { className: 'tb-seal', 'aria-hidden': true }, t('band.seal')),
          h(
            'div',
            { className: 'tb-reading' },
            h('div', { className: 'tb-bandDate' }, formatDayStamp(props.now, props.locale)),
            h(
              'div',
              { className: 'tb-bandNumRow' },
              h('span', { className: 'tb-bandNum' }, hasMeter ? formatTokenCount(shown) : '—'),
              h(
                'span',
                { className: 'tb-bandUnit' },
                hasMeter ? t(activeMode === 'today' ? 'band.unitToday' : 'band.unit') : t('band.noMeter'),
              ),
              // The fold lives with the reading, not at the page edge: it is the
              // reading that folds, and the far corner belongs to the shell's
              // own floating chips.
              h(
                'button',
                {
                  type: 'button',
                  className: 'tb-fold',
                  title: folded ? t('band.unfold') : t('band.fold'),
                  'aria-label': folded ? t('band.unfold') : t('band.fold'),
                  'aria-expanded': !folded,
                  onClick: props.onToggle,
                },
                h('span', { className: 'tb-foldText' }, folded ? t('band.unfoldShort') : t('band.foldShort')),
                h(ChevronIcon, { up: folded }),
              ),
            ),
            h(
              'div',
              { className: 'tb-bandSub', 'aria-hidden': true },
              hasMeter ? h('span', null, t('band.input', { n: formatTokenCount(reading.uncachedInputTokens) })) : null,
              hasMeter ? h('span', null, t('band.output', { n: formatTokenCount(reading.outputTokens) })) : null,
              cacheHit === null ? null : h('span', null, t('band.cache', { p: cacheHit })),
              all !== undefined && all.todayFinishes > 0
                ? h('span', null, t('band.finished', { n: all.todayFinishes }))
                : null,
            ),
          ),
        ),
        h(
          'div',
          { className: 'tb-bandSide' },
          // A lane with no bars still keeps the mode chips: they are the way
          // back to the lifetime view, so hiding the whole strip would strand
          // the person in an empty "today".
          bars.length === 0 && hasToday === false
            ? null
            : h(
                'div',
                { className: 'tb-barsWrap' },
                // One bar is one Session, not one day. Without this caption the
                // strip reads as a date series, which it is not; on a narrow
                // shell it also names the gesture, since the strip there is only
                // ten bars wide.
                h(
                  'div',
                  { className: 'tb-barsCap' },
                  hasToday
                    ? h(
                        'span',
                        { className: 'tb-modes', role: 'group', 'aria-label': t('band.modeToggle') },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tb-mode' + (activeMode === 'total' ? ' is-on' : ''),
                            'aria-pressed': activeMode === 'total',
                            onClick: () => chooseMode('total'),
                          },
                          t('band.modeTotal'),
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'tb-mode' + (activeMode === 'today' ? ' is-on' : ''),
                            'aria-pressed': activeMode === 'today',
                            onClick: () => chooseMode('today'),
                          },
                          t('band.modeToday'),
                        ),
                      )
                    : null,
                  h(
                    'span',
                    { className: 'tb-capText' },
                    activeMode === 'today'
                      ? bars.length === 0
                        ? t('band.captionTodayEmpty')
                        : t('band.captionToday', { n: bars.length })
                      : narrow
                        ? t('band.barsShortNarrow', { n: bars.length })
                        : t('band.barsShort', { n: bars.length }),
                  ),
                ),
                h(
                  'div',
                  {
                    className: 'tb-bars',
                    role: 'group',
                    'aria-label':
                      t(activeMode === 'today' ? 'band.barsToday' : 'band.bars', { n: bars.length }) +
                      ' · ' +
                      t('band.barsKeys'),
                  },
                  bars.map((item, index) => {
                    const metric = metricOf(item)
                    const tokensText = formatTokenExact(activeMode === 'today' ? metric : item.tokens)
                    const label =
                      activeMode === 'today'
                        ? t('band.barToday', { title: item.title, today: tokensText })
                        : t('band.bar', { title: item.title, tokens: tokensText })
                    // A bar is one Session, and a bar is also the way back to it:
                    // the whole column height is the hit area, so a 2px stub is
                    // still a target, and the focus ring is the keyboard's
                    // version of the hover card. Opening the Session is the same
                    // call the lane cards use, so the board never invents its
                    // own navigation.
                    const enter = () => {
                      setCursor(index)
                      setHoveredId(item.id)
                      // The turn count is not a summary projection, so it is not
                      // on the roster row until this Session is asked for its
                      // complete face. The page debounces that ask; the client's
                      // projection store caches the answer.
                      if (typeof props.onPeek === 'function') props.onPeek(item.id)
                    }
                    const leave = () => setHoveredId((current) => (current === item.id ? null : current))
                    return h(
                      'button',
                      {
                        key: item.id,
                        type: 'button',
                        ref: (element) => {
                          barRefs.current[index] = element
                        },
                        // One stop for the strip, then the arrows. A click or a
                        // hover moves the stop to that bar, so Tab returns where
                        // the pointer left off.
                        tabIndex: index === activeIndex ? 0 : -1,
                        className:
                          'tb-barHit' +
                          (hot.has(item.id) ? ' is-hot' : '') +
                          (metric === 0 ? ' is-empty' : ''),
                        'aria-label': label + ' · ' + t('band.barOpen'),
                        style: { '--tb-bar-h': Math.max(2, Math.round((44 * metric) / peak)) + 'px' },
                        onClick: () => {
                          if (typeof props.onOpenSession === 'function') props.onOpenSession(item.id)
                        },
                        onMouseEnter: enter,
                        onMouseLeave: leave,
                        onFocus: enter,
                        onBlur: leave,
                        onKeyDown: (event) => {
                          if (event.key === 'ArrowLeft') {
                            event.preventDefault()
                            focusBar(index - 1)
                          } else if (event.key === 'ArrowRight') {
                            event.preventDefault()
                            focusBar(index + 1)
                          } else if (event.key === 'Home') {
                            event.preventDefault()
                            focusBar(0)
                          } else if (event.key === 'End') {
                            event.preventDefault()
                            focusBar(bars.length - 1)
                          }
                        },
                      },
                      h('span', { className: 'tb-barFill', 'aria-hidden': true }),
                    )
                  }),
                ),
                hovered === null
                  ? null
                  : h(
                      'div',
                      { className: 'tb-barTip', 'aria-hidden': true },
                      h('span', { className: 'tb-barTipTitle' }, hovered.title),
                      h(
                        'span',
                        { className: 'tb-barTipMeta' },
                        hovered.turns !== undefined
                          ? t('band.barTurns', {
                              n: hovered.turns,
                              tokens: formatTokenExact(hovered.tokens),
                            })
                          : activeMode === 'today'
                            ? t('band.barMetaToday', { today: formatTokenExact(metricOf(hovered)) })
                            : t('band.barMeta', { tokens: formatTokenExact(hovered.tokens) }),
                      ),
                      h(
                        'span',
                        { className: 'tb-barTipMeta' },
                        hovered.turns !== undefined
                          ? t('band.barAgo', { ago: formatAgo(props.now - hovered.at, t) })
                          : props.turnErrors !== undefined && props.turnErrors[hovered.id] === true
                            ? t('band.barTurnsUnavailable')
                            : t('band.barTurnsPending'),
                      ),
                    ),
              ),
          h(
            'div',
            { className: 'tb-bandRate' },
            h('span', { className: 'tb-ember' + (props.running > 0 ? '' : ' is-off') }),
            props.running > 0
              ? props.rate > 0
                ? t('band.rate', { rate: formatRate(props.rate), n: props.running })
                : t('band.warming', { n: props.running })
              : t('band.idle'),
          ),
        ),
      )
    }
    //#endregion

    function TaskBoardPage(props) {
      const t = props.t
      const client = props.client
      const list = useRoster(props)
      const statuses = useStatuses(props)
      const registry = useWorkspaceRegistry(props)
      const archived =
        registry !== null && registry !== undefined && Array.isArray(registry.archivedSessionIds)
          ? registry.archivedSessionIds
          : EMPTY_ARCHIVED
      // The projects the running lane groups by; the registry lists them by id
      // only, so its items are the one source that can name a Session's project.
      const projects = registry !== null && registry !== undefined ? registry.items : undefined
      // Plugin work the market is holding for the Agents: its own slow poll, so a
      // queued install stays listed for as long as it waits, not for one second.
      const marketQueue = useMarketQueue()
      // The board's own record of what the person already put away, keyed by
      // Session id and stamped with the finish time that was read. It outlives
      // this panel instance, so coming back from a Session cannot bring a card
      // back, and it is the only rule for the finished lane.
      const seenStore = props.seenStore
      const seen = React.useSyncExternalStore(seenStore.subscribe, seenStore.getSnapshot, seenStore.getSnapshot)
      // Which scheduled tasks deliver into which Session. The store is owned by
      // the plugin (one catalog read per change, not one per render); opening
      // the page asks once more so a mark is never older than the visit.
      const scheduleStore = props.scheduleStore
      const schedules = React.useSyncExternalStore(
        scheduleStore.subscribe,
        scheduleStore.getSnapshot,
        scheduleStore.getSnapshot,
      )
      React.useEffect(() => {
        scheduleStore.refresh()
      }, [scheduleStore])
      const firstSeen = React.useRef(new Map())
      const [now, setNow] = React.useState(() => Date.now())
      // The header's stamp runs on its own ten-second clock and prints to the
      // minute; `now` keeps its one-second tick for the running durations.
      const [stamp, setStamp] = React.useState(now)
      React.useEffect(() => {
        const timer = setInterval(() => setStamp(Date.now()), CLOCK_TICK_MS)
        return () => clearInterval(timer)
      }, [])
      const [host, setHost] = React.useState(null)
      const [hostDown, setHostDown] = React.useState(false)
      // The Sakuga skin draws its objects with a 2px ink outline and a hard cast
      // shadow; `--sk-outline` is its own declaration, so the presence of a value
      // is the whole test. A neutral theme leaves it unset and the board keeps the
      // flat product surfaces.
      const [cel, setCel] = React.useState(() => drawnObject())
      // The band: one line of state for its folded shape, an ephemeral ripple
      // list, and the burn rate the page has observed since it opened.
      const reduced = usePrefersReducedMotion()
      const [folded, setFolded] = React.useState(readBandFolded)
      const [ripples, setRipples] = React.useState(EMPTY_RIPPLES)
      const [rate, setRate] = React.useState(0)
      const rateRef = React.useRef({ total: null, at: 0, ema: null })
      const rateShown = React.useRef(0)
      const runningRef = React.useRef(0)
      const finishedIds = React.useRef(null)
      const rippleSeq = React.useRef(0)
      const rippleTimers = React.useRef(new Set())
      // Bars whose complete projection face has been requested, and the ones
      // that answered without a turn count. The hover card shows "counting…"
      // until the roster carries the value, then the number.
      const [turnErrors, setTurnErrors] = React.useState(EMPTY_TURN_ERRORS)
      const turnPeeked = React.useRef(new Set())
      /** The pending "rest before reading a Session's turns" timer. */
      const peekTimer = React.useRef(0)

      const refresh = React.useCallback(() => {
        const at = Date.now()
        setNow(at)
        setCel(drawnObject())
        if (client === null || client === undefined) return
        client
          .snapshot()
          .then((value) => {
            setHost(value)
            setHostDown(false)
          })
          .catch(() => setHostDown(true))
      }, [client])

      /**
       * Ask the Session store for one Session's complete projection face. The
       * list row carries summaries only — `sessionStats` is deliberately not
       * one, because it grows with the log — so the tab's turn count exists in
       * the browser only after this read. The store dedupes in-flight reads and
       * keeps the answer, and the roster republishes the row, which is what
       * makes `hovered.turns` appear without this page holding a second store.
       */
      const peekTurns = React.useCallback(
        (id) => {
          if (typeof id !== 'string' || id === '' || turnPeeked.current.has(id)) return
          // Rest first: sweeping the strip must not fire one read per bar. The
          // last id wins, and a rest of PEEK_DELAY_MS is short enough that the
          // card's "counting…" line is still a pause, not a blank.
          if (peekTimer.current !== 0) window.clearTimeout(peekTimer.current)
          peekTimer.current = window.setTimeout(() => {
            peekTimer.current = 0
            if (turnPeeked.current.has(id)) return
            turnPeeked.current.add(id)
            const api = props.sessionApi
            if (api === null || api === undefined || typeof api.refreshProjections !== 'function') {
              setTurnErrors((current) => (current[id] === true ? current : { ...current, [id]: true }))
              return
            }
            // If the read resolves but the projection face still has no
            // `sessionStats` (a shell with the unit absent, or a migration-cached
            // face), no later event will bring the number: after this grace the
            // card must say so instead of "counting…" forever.
            const timer = window.setTimeout(() => {
              setTurnErrors((current) => (current[id] === true ? current : { ...current, [id]: true }))
            }, 1600)
            let pending
            try {
              pending = api.refreshProjections(id)
            } catch {
              window.clearTimeout(timer)
              turnPeeked.current.delete(id)
              setTurnErrors((current) => (current[id] === true ? current : { ...current, [id]: true }))
              return
            }
            Promise.resolve(pending).catch(() => {
              window.clearTimeout(timer)
              turnPeeked.current.delete(id)
              setTurnErrors((current) => (current[id] === true ? current : { ...current, [id]: true }))
            })
          }, PEEK_DELAY_MS)
        },
        [props.sessionApi],
      )

      // A pending peek must not fire after the page is gone.
      React.useEffect(
        () => () => {
          if (peekTimer.current !== 0) window.clearTimeout(peekTimer.current)
        },
        [],
      )

      React.useEffect(() => {
        refresh()
        const timer = setInterval(refresh, 1000)
        return () => clearInterval(timer)
      }, [refresh])

      // Archiving a Session moves it from the running and finished columns to
      // nowhere and changes no Session-list row, so the registry's archive set is
      // what tells the board to re-read its numbers instead of waiting for the
      // next tick.
      const archiveKey = React.useMemo(
        () => (Array.isArray(archived) ? [...archived].sort().join('|') : ''),
        [archived],
      )
      React.useEffect(() => {
        if (archiveKey === '') return
        refresh()
      }, [archiveKey, refresh])

      const board = React.useMemo(
        () =>
          buildBoard(list, statuses, host, firstSeen.current, now, t, archived, marketQueue, projects, seen, schedules),
        [list, statuses, host, now, t, archived, marketQueue, projects, seen, schedules],
      )

      const open = (id) => {
        if (typeof props.openSession === 'function') props.openSession(id)
      }

      // ── System notifications ──────────────────────────────────────────────
      // The page is the only surface that sees a turn start waiting on the
      // person and a turn knock off, so it raises the banner for both. The
      // permission belongs to the system and is re-read whenever the window
      // regains focus: the person may have just changed it in Settings and come
      // back, and the guide must show the new state without a reload.
      const [notifyPermission, setNotifyPermission] = React.useState(() => notificationPermission())
      const [notifyOpen, setNotifyOpen] = React.useState(false)
      const notified = React.useRef(new Map())
      const openRef = React.useRef(open)
      React.useEffect(() => {
        openRef.current = open
      })
      React.useEffect(() => {
        const sync = () => setNotifyPermission(notificationPermission())
        window.addEventListener('focus', sync)
        document.addEventListener('visibilitychange', sync)
        return () => {
          window.removeEventListener('focus', sync)
          document.removeEventListener('visibilitychange', sync)
        }
      }, [])
      React.useEffect(() => {
        const plan = notificationEvents(
          notified.current,
          board.running,
          board.finished,
          document.hidden === true || document.hasFocus() === false,
        )
        notified.current = plan.next
        if (notifyPermission !== 'granted') return
        for (const event of plan.events) {
          const project = typeof event.project === 'string' ? event.project : ''
          if (event.kind === 'approval') {
            showNotification(
              t('notify.approvalTitle', { title: event.title }),
              project === '' ? t('notify.approvalBodyBare') : t('notify.approvalBody', { project }),
              'dsh-taskboard/approval/' + event.id,
              () => openRef.current(event.id),
            )
            continue
          }
          const duration = typeof event.durationMs === 'number' ? formatDuration(event.durationMs) : ''
          showNotification(
            t('notify.doneTitle', { title: event.title }),
            project === '' ? t('notify.noProject') : duration === '' ? project : t('notify.doneBody', { project, duration }),
            'dsh-taskboard/done/' + event.id,
            () => openRef.current(event.id),
          )
        }
      }, [board.running, board.finished, notifyPermission, t])

      // ── The band's live figures ──────────────────────────────────────────
      // The burn rate is what the page itself saw: a lifetime total only ever
      // grows while a turn is settling, so the delta between two ticks is the
      // tokens spent in that second. A 72/28 EMA keeps the reading from
      // flickering between step bursts; a negative delta is a Session leaving
      // the roster, not un-spending, and is read as zero.
      const totalTokens = board.tokens.all.total
      const runningCount = board.running.length
      runningRef.current = runningCount


      React.useEffect(() => {
        const previous = rateRef.current
        const at = now
        if (previous.total === null) {
          rateRef.current = { total: totalTokens, at, ema: null }
          return
        }
        const span = at - previous.at
        if (span < 800) return
        const gained = totalTokens - previous.total
        const instant = gained > 0 ? (gained / span) * 60000 : 0
        const ema = previous.ema === null ? instant : previous.ema * 0.72 + instant * 0.28
        rateRef.current = { total: totalTokens, at, ema }
        const rounded = Math.round(ema)
        if (rounded !== rateShown.current) {
          rateShown.current = rounded
          setRate(rounded)
        }
      }, [now, totalTokens])

      /**
       * One drop of ink on the band's water line. Ordinary `setTimeout`
       * bookkeeping rather than CSS animation events: the element is removed by
       * this component, never by its own animation ending.
       */
      const spawnRipple = React.useCallback(
        (kind) => {
          if (reduced) return
          rippleSeq.current += 1
          const ripple = { id: rippleSeq.current, x: 6 + Math.random() * 88, kind }
          setRipples((list) => (list.length >= 3 ? list.slice(1) : list).concat(ripple))
          const timer = setTimeout(() => {
            rippleTimers.current.delete(timer)
            setRipples((list) => list.filter((item) => item.id !== ripple.id))
          }, RIPPLE_MS)
          rippleTimers.current.add(timer)
        },
        [reduced],
      )

      React.useEffect(
        () => () => {
          for (const timer of rippleTimers.current) clearTimeout(timer)
        },
        [],
      )

      // A handoff lands as a drop of ink. The first paint only records the set:
      // opening the board must not fire one ripple per card already waiting.
      React.useEffect(() => {
        const ids = new Set(board.finished.map((item) => item.id))
        const previous = finishedIds.current
        finishedIds.current = ids
        if (previous === null) return
        for (const item of board.finished) {
          if (previous.has(item.id)) continue
          spawnRipple('finish')
          break
        }
      }, [board.finished, spawnRipple])

      // The water keeps breathing while anything runs: the band's own
      // heartbeat, never a progress figure.
      React.useEffect(() => {
        if (reduced) return () => {}
        let stopped = false
        let timer = 0
        const schedule = () => {
          timer = setTimeout(() => {
            if (stopped) return
            if (runningRef.current > 0) spawnRipple('ambient')
            schedule()
          }, 3600 + Math.random() * 2400)
        }
        schedule()
        return () => {
          stopped = true
          clearTimeout(timer)
        }
      }, [reduced, spawnRipple])

      const toggleBand = () => {
        setFolded((value) => {
          const next = !value
          writeBandFolded(next)
          return next
        })
      }

      // Reading a finished Session is what takes it off the board. The store
      // persists synchronously, before the click navigates away and unmounts
      // this panel; its subscription is what repaints the lane.
      const rememberSeen = (item) => {
        if (item === null || item === undefined) return
        seenStore.mark(item.id, item.finishedAt)
      }

      const clearFinished = () => seenStore.markAll(board.finished)

      const openFinished = (item) => {
        rememberSeen(item)
        open(item.id)
      }

      return h(
        'div',
        { className: cel ? 'tb-page tb-cel' : 'tb-page' },
        h(
          'div',
          { className: 'tb-content' },
          h(
            'header',
            { className: 'tb-heading', 'data-window-drag': true },
            h('div', { className: 'tb-headingTitle' }, h('h1', null, t('panel'))),
            h(
              'div',
              { className: 'tb-headingRight' },
              h(
                'div',
                { className: 'tb-clock' },
                h('span', { title: formatClock(stamp) }, t('meta.updated', { time: formatClockMinutes(stamp) })),
                hostDown ? h('span', { className: 'tb-warn' }, t('meta.hostUnavailable')) : null,
              ),
              h(NotifyEntry, {
                t,
                permission: notifyPermission,
                open: notifyOpen,
                onOpen: () => setNotifyOpen(true),
                onClose: () => setNotifyOpen(false),
                onPermission: setNotifyPermission,
              }),
            ),
          ),
          h(
            'div',
            { className: 'tb-board' },
            h(BoardColumn, {
              kind: 'finished',
              items: board.finished,
              groups: board.finishedGroups,
              onClearAll: clearFinished,
              now,
              t,
              onOpen: openFinished,
            }),
            h(BoardColumn, {
              kind: 'running',
              items: board.running,
              groups: board.runningGroups,
              now,
              t,
              onOpen: open,
            }),
            h(BoardColumn, { kind: 'queued', items: board.queued, now, t, onOpen: open }),
          ),
          h(TokenBand, {
            t,
            tokens: board.tokens,
            now,
            rate,
            running: runningCount,
            ripples,
            folded,
            reduced,
            locale: pageLocale(),
            turnErrors,
            onPeek: peekTurns,
            onToggle: toggleBand,
            onOpenSession: open,
          }),
        ),
      )
    }
    //#endregion

    //#region plugin
    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'taskboard: dictionaries')
      ctx.effect(() => ensureStyles(), 'taskboard: styles')

      const client = createBoardClient()
      client.attach(ctx)

      // The Host's scheduled tasks: which Session each one delivers into. Read
      // through the application's own Remote assembly, so the board needs no
      // Host half for it and a shell that cannot read the catalog simply shows
      // no marks. The store follows `schedule/changed` and repairs a missed
      // notice on reconnect; the page asks for one more read when it opens.
      const scheduleStore = createScheduleStore()
      ctx.inject(['remote', 'remote.schedule'], (child) => {
        const remote = child.remote === null || child.remote === undefined ? undefined : child.remote.schedule
        if (remote === undefined || remote === null || typeof remote.catalog !== 'function') return
        child.effect(() => scheduleStore.bind(remote), 'taskboard: schedule catalog')
        if (typeof child.remote.$on === 'function') {
          child.effect(
            () => child.remote.$on('schedule/changed', () => scheduleStore.refresh()),
            'taskboard: schedule changes',
          )
        }
        child.effect(
          () => child.on('connection/reset', () => scheduleStore.refresh()),
          'taskboard: schedule reconnect',
        )
      })

      // Read watermarks shared by the board and the Session menu: one store,
      // one localStorage record, so the two surfaces cannot disagree.
      const seenStore = createSeenStore()
      ctx.effect(() => {
        if (typeof window === 'undefined') return () => {}
        const onStorage = (event) => {
          if (event.key === SEEN_KEY) seenStore.sync()
        }
        window.addEventListener('storage', onStorage)
        return () => window.removeEventListener('storage', onStorage)
      }, 'taskboard: seen storage')

      // First run on this profile: existing Sessions are read, not a week of
      // unread work. The roster may still be loading when the plugin mounts, so
      // wait for its first ready snapshot; the flag makes this a one-time act.
      ctx.effect(() => {
        const store = ctx.sessions.list
        let done = false
        const attempt = () => {
          if (done) return
          if (seedReadMarks(store, seenStore) === false) return
          done = true
        }
        const off = store.subscribe(attempt)
        attempt()
        return () => {
          done = true
          off()
        }
      }, 'taskboard: first-run read watermarks')

      // Opening a Session in the main column is reading it — but only while
      // that conversation is actually on screen. The shell keeps the last
      // Session selected (`retainedBy.mainView`) even while a panel page such
      // as this board is displayed; `activePanelId` is what tells the two
      // apart. The shell's own completion marker uses the same rule; the
      // board's watermark follows it, so a handoff opened from the sidebar list
      // leaves the 未读 lane and the sidebar count drops in the same frame.
      // A Session that finishes while its conversation is open is read too,
      // and a later finish still surfaces because it is newer than the mark.
      //
      // One thing overrides it: a hand mark. If the person marks the open
      // Session unread, that mark holds while the conversation stays on screen
      // — otherwise it would be taken away a frame later — and is read again
      // only when they leave the conversation (a panel page covers it) and come
      // back, or switch to another Session and return.
      const conversationVisible = () => {
        const info =
          ctx.layout !== undefined &&
          ctx.layout !== null &&
          ctx.layout.panelInfo !== undefined &&
          ctx.layout.panelInfo !== null &&
          typeof ctx.layout.panelInfo.getSnapshot === 'function'
            ? ctx.layout.panelInfo.getSnapshot()
            : undefined
        // A shell without the panel store cannot tell a hidden panel from an
        // open conversation; assume the selected Session is the one on screen.
        return info === undefined || info === null ? true : info.activePanelId === null
      }
      ctx.effect(() => {
        const store = ctx.sessions.list
        const panelInfo = ctx.layout !== undefined && ctx.layout !== null ? ctx.layout.panelInfo : undefined
        // What was on screen the last time this ran; `appeared` means the
        // conversation just came into view, which is the moment it is read.
        let lastActive = null
        let wasVisible = false
        const markCurrent = () => {
          if (conversationVisible() === false) {
            wasVisible = false
            return
          }
          const snapshot = store.getSnapshot()
          const byId = snapshot !== null && snapshot !== undefined && snapshot.byId ? snapshot.byId : {}
          const ids =
            snapshot !== null && snapshot !== undefined && Array.isArray(snapshot.ids)
              ? snapshot.ids
              : Object.keys(byId)
          // The shell keeps exactly one Session in the main view; `find` is the
          // same lookup its own document title and shortcuts use.
          let active = null
          for (const id of ids) {
            const row = byId[id]
            if (row === undefined || row === null) continue
            const main =
              row.retainedBy !== undefined && row.retainedBy !== null ? row.retainedBy.mainView : undefined
            if (typeof main !== 'number' || main <= 0) continue
            active = id
            break
          }
          const appeared = active !== lastActive || wasVisible === false
          lastActive = active
          wasVisible = true
          if (active === null) return
          const row = byId[active]
          if (row.running === true || row.blank === true || row.origin === 'subagent') return
          const readAt = seenStore.getSnapshot()[active]
          if (appeared === false) {
            if (readAt === UNREAD_MARK) return
            if (typeof row.updatedAt !== 'number' || Date.now() - row.updatedAt > DONE_WINDOW_MS) return
            if (typeof readAt === 'number' && readAt >= row.updatedAt) return
          }
          seenStore.mark(active, row.updatedAt)
        }
        markCurrent()
        const offList = store.subscribe(markCurrent)
        const offPanel =
          panelInfo !== undefined && panelInfo !== null && typeof panelInfo.subscribe === 'function'
            ? panelInfo.subscribe(markCurrent)
            : () => {}
        return () => {
          offList()
          offPanel()
        }
      }, 'taskboard: an open conversation is read')

      // The counterpart of the board's broom: any Session that has finished can
      // be put back into the unread lane from its own right-click menu, whether
      // it finished a minute or a month ago. Nothing is deleted; the board's
      // watermark for that Session becomes the hand mark, which the lane keeps
      // until the Session is read again.
      ctx.effect(
        () =>
          ctx.contextMenus.register({
            id: PACKAGE + '.markUnread',
            target: 'session',
            order: 500,
            observe: () => [ctx.sessions.list, ctx.workspaces.list],
            resolve: (target) => {
              if (unreadCandidate(ctx, target.sessionId) === null) return []
              return [
                {
                  id: 'markUnread',
                  label: t('menu.markUnread'),
                  icon: { key: PACKAGE + '.markUnread' },
                  run: () => {
                    seenStore.markUnread(target.sessionId)
                    if (typeof ctx.contextMenus.notify === 'function') {
                      ctx.contextMenus.notify(t('menu.markedUnread'), true)
                    }
                  },
                },
              ]
            },
          }),
        'taskboard: mark unread menu action',
      )

      const openSession = (id) => {
        const workspace = ctx.get('uiWorkspace')
        if (workspace === undefined || workspace === null || typeof workspace.openSession !== 'function') return
        workspace.openSession(id)
      }

      ctx.slots.inject('main', () =>
        ctx.slots.register(
          {
            name: 'main',
            key: PANEL_ID,
            locale: NS,
            inject: () => ({
              client,
              // The client's Session store is the one thing that can serve a
              // Session's complete projection face (turn count included) without
              // opening its conversation; the band asks for it on hover.
              sessionApi: ctx.sessions,
              list: ctx.sessions.list,
              workspaceList: ctx.workspaces.list,
              seenStore,
              scheduleStore,
              openSession,
            }),
          },
          TaskBoardPage,
        ),
      )

      ctx.slots.inject('contextMenu.icon', () =>
        ctx.slots.register({ name: 'contextMenu.icon', key: PACKAGE + '.markUnread' }, UnreadIcon),
      )

      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 11,
            locale: NS,
            label: () => t('panel'),
            // The glyph reads the same roster and watermark store as the page,
            // so the row's count and the lane head can never disagree. The
            // stores are also the fallback for a shell that does not hand the
            // standard selector hooks to a panel-list entry.
            inject: () => ({ list: ctx.sessions.list, workspaceList: ctx.workspaces.list, seenStore }),
          },
          BoardIcon,
        ),
      )
    }

    return { inject: ['slots', 'locale', 'sessions', 'workspaces', 'layout', 'contextMenus'], apply }
    //#endregion
  },
})
