import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const rule = (name) => readFileSync(new URL(`../rules/${name}`, import.meta.url), 'utf8')

test('the child prompt must stop on a host denial and report existing changes', () => {
  const contract = rule('subagent.template.md').split('## 3. 子 agent 契约')[1].split('## 4.')[0]
  assert.match(contract, /宿主拒绝.*立即停止受拒操作.*MUST NOT 换工具或命令、重试、自行提权.*`blocked`.*`blocked_reason`.*`changed_paths`/)
})

test('dispatch and recovery distinguish permission denial from transient failure', () => {
  const dispatch = rule('subagent.template.md')
  assert.match(dispatch, /超时或崩溃.*不自动重试/)
  assert.match(dispatch, /run_in_background.*仅|仅.*run_in_background/)
  assert.match(dispatch, /Activation.*完成通知/)
  assert.doesNotMatch(dispatch, /单文件任务也应声明其父目录/)
  assert.match(dispatch, /权限不足[^\n]*`blocked`，不自动重试/)
  assert.match(dispatch, /宿主拒绝[^\n]*置 `PAUSED`，停止新增派发[^\n]*不得自动重派、代做受拒操作或请用户切换权限/)
  assert.doesNotMatch(dispatch, /请用户切换权限级别后重派/)
  assert.match(rule('merge.rules.md'), /`blocked` 不自动重试；权限拒绝时停新增派发[^\n]*不改用其他工具或由主 agent 代做/)
})
