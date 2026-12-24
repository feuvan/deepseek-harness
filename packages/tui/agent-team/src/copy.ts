/**
 * English and Chinese copy for the read-only terminal Agent Teams panel. A
 * controller creates one live dictionary bound to the seam locale getter.
 *
 * @module @deepseek-ai/dsh-tui-agent-team/copy
 */

/** English dictionary; its keys define the copy contract. */
export const english = {
  moreRows: (count: number): string => `${String(count)} more ${count === 1 ? 'row' : 'rows'}`,
  team: {
    title: 'Agent Team',
    membersTab: 'Members',
    tasksTab: 'Shared tasks',
    failure: (message: string): string => `Invalid persisted Team record: ${message}`,
    hint: 'Tab/←/→ section · ↑/↓ move · Enter open · Esc close',
    memberStatuses: {
      running: 'Running',
      inactive: 'Inactive',
    },
    memberReasons: {
      corrupt: 'History unreadable',
      unsupported: 'Unsupported mode',
      unavailable: 'History unavailable',
    },
    statuses: {
      pending: 'Pending',
      inProgress: 'In progress',
      completed: 'Completed',
    },
    readyLabel: 'Ready',
    blockedLabel: 'Blocked',
    owner: 'Owner',
    unowned: 'Unowned',
    blockedBy: 'Blocked by',
    writeScopes: 'Write scopes',
    emptyMembers: 'No teammates yet. Delegate through the conversation.',
    emptyTasks: 'No shared tasks yet. Create them through the conversation.',
    taskDetailStatus: 'Status',
    taskDetailId: 'Task',
    detailHint: '↑/↓ scroll · Esc back',
    teammates: (count: number): string => `${String(count)} teammate(s)`,
    running: (count: number): string => `${String(count)} running`,
    tasks: (count: number): string => `${String(count)} task(s)`,
    ready: (count: number): string => `${String(count)} ready`,
    blocked: (count: number): string => `${String(count)} blocked`,
    inProgress: (count: number): string => `${String(count)} in progress`,
    completed: (count: number): string => `${String(count)} completed`,
    unavailable: 'Agent Teams is not available in this composition. The Team service ships with the base composition.',
    disabled: 'Agent Team mode is off for this Session. Turn on Use Agent Teams in /config → Model & effort.',
    historyUnavailable: 'Teammate history is unavailable in this composition.',
    actionFailed: (message: string): string => `Team action failed: ${message}`,
    memberTitle: (name: string): string => `Teammate ${name}`,
    memberUser: (text: string): string => `› ${text}`,
    memberAssistant: (text: string): string => `  ${text}`,
    memberTool: (name: string): string => `  ⚙ ${name}`,
    memberTurnEnd: (reason: string): string => `  · ${reason}`,
    memberEmpty: 'No recorded events yet.',
    memberHint: '↑/↓ scroll · Esc back to the Agent Team panel',
  },
} as const

type Widen<T> = {
  readonly [K in keyof T]: T[K] extends string ? string
    : T[K] extends readonly unknown[] ? T[K]
      : T[K] extends (...args: infer A) => infer R ? (...args: A) => R
        : T[K] extends object ? Widen<T[K]> : T[K]
}

/** The active dictionary shape. */
export type Copy = Widen<typeof english>

/** Chinese dictionary checked against the English key set. */
export const chinese: Copy = {
  moreRows: count => `另外 ${String(count)} 行`,
  team: {
    title: '智能体团队',
    membersTab: '成员',
    tasksTab: '共享任务',
    failure: message => `团队持久记录无效：${message}`,
    hint: 'Tab/←/→ 切换 · ↑/↓ 移动 · Enter 打开 · Esc 关闭',
    memberStatuses: {
      running: '运行中',
      inactive: '未运行',
    },
    memberReasons: {
      corrupt: '历史不可读',
      unsupported: '不支持的模式',
      unavailable: '历史不可用',
    },
    statuses: {
      pending: '待处理',
      inProgress: '进行中',
      completed: '已完成',
    },
    readyLabel: '可开始',
    blockedLabel: '被依赖阻塞',
    owner: 'Owner',
    unowned: '未分配',
    blockedBy: '依赖',
    writeScopes: '写入范围',
    emptyMembers: '暂无成员，可以通过对话委派任务。',
    emptyTasks: '暂无共享任务，可以通过对话创建',
    taskDetailStatus: '状态',
    taskDetailId: '任务',
    detailHint: '↑/↓ 滚动 · Esc 返回',
    teammates: count => `${String(count)} 名成员`,
    running: count => `${String(count)} 运行中`,
    tasks: count => `${String(count)} 个任务`,
    ready: count => `${String(count)} 可开始`,
    blocked: count => `${String(count)} 阻塞`,
    inProgress: count => `${String(count)} 进行中`,
    completed: count => `${String(count)} 已完成`,
    unavailable: '当前组合没有组装 Agent Teams。Team 服务随基础组合提供。',
    disabled: '当前会话未启用智能体团队模式。请在 /config → 模型与推理强度 中打开 Use Agent Teams。',
    historyUnavailable: '当前组合无法读取 teammate 历史。',
    actionFailed: message => `Team 操作失败：${message}`,
    memberTitle: name => `Teammate ${name}`,
    memberUser: text => `› ${text}`,
    memberAssistant: text => `  ${text}`,
    memberTool: name => `  ⚙ ${name}`,
    memberTurnEnd: reason => `  · ${reason}`,
    memberEmpty: '还没有记录事件。',
    memberHint: '↑/↓ 滚动 · Esc 返回 Agent Teams 面板',
  },
}

/**
 * Create one dictionary that follows a live locale getter.
 * @param locale - reads the current resolved interface locale.
 * @returns a dictionary resolving each top-level key against the current locale.
 */
export function createCopy(locale: () => 'en' | 'zh'): Copy {
  return new Proxy(english, {
    get(_target, property) {
      const active = locale() === 'zh' ? chinese : english
      return active[property as keyof Copy]
    },
  })
}
