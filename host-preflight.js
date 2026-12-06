// DSH's sandbox resolver returns a standing mode, not an effective grant for
// an operation, path, or child. No adapter here requests or stamps a wider mode.
const MODES = new Set(['read-only', 'workspace-write', 'danger-full-access'])
const STAGES = new Set(['evaluate', 'dispatch', 'recover'])

export function checkHostStage(ctx, session, stage) {
  if (!STAGES.has(stage)) throw new TypeError('Unknown host orchestration stage')
  let sandboxMode = null
  try {
    if (typeof session?.id === 'string' && session.id.length > 0) {
      const policy = ctx.get('sandboxPolicy')?.resolve({ session })
      if (policy?.sessionId === session.id && MODES.has(policy.mode)) sandboxMode = policy.mode
    }
  } catch {
    // Missing, incompatible, or unready services are not access evidence.
  }
  return Object.freeze({
    stage,
    sandboxMode,
    fileAccess: 'unverified',
    approval: 'not-requested',
    decision: stage === 'evaluate' ? 'input-only' : 'blocked',
    reason: stage === 'evaluate' ? 'no-verified-path-grant' : 'no-host-handoff-or-scoped-delegation',
  })
}

export function registerHostCheck(ctx) {
  // Optional, human-only command. It can run without opening a model turn.
  return ctx.get('commands')?.register({
    name: 'subagent-check',
    description: '检查当前会话的编排与文件权限边界（不执行任务）',
    recordInput: false,
    handler({ agent, signal, rawInput }) {
      if (signal.aborted) return { kind: 'error', text: '诊断已取消。' }
      if (rawInput.trim()) return { kind: 'error', text: '用法：/subagent-check（不接受参数或路径）' }
      const { sandboxMode } = checkHostStage(ctx, agent.session, 'evaluate')
      return {
        kind: 'success',
        text: [
          `会话沙箱策略：${sandboxMode ?? '未知或不可用'}（不是路径授权）。`,
          '宿主编排仅作建议：可基于已提供材料评估；未自动接管、派发或恢复，未申请文件权限。普通会话不受影响。',
        ].join('\n'),
      }
    },
  })
}
