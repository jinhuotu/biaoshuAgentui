# AGENTS.md · weitaiAgentui 前端

本文件是本仓库的最高优先级开发规则,所有 AI 代理修改本仓库前必须先读取并遵守。

## 1. 技术栈与目录结构

- Vue 3 + TypeScript + Vite + Pinia + Tailwind 4 + vue-flow。
- 测试使用 Node 内置 test runner:`tests/**/*.test.cjs`,运行 `npm test`;不是 Vitest。
- `src/lib/*-api.ts`:每个业务域一个文件,封装该域所有后端调用,路径前缀 `/api/v1/...`。View 和 Component **禁止**直接 fetch,必须经过对应的 `lib/*-api.ts`。
- `src/views/*View.vue`:页面级组件;`src/components/<domain>/**`:域内组件;`src/stores/*.ts`:Pinia 全局状态。
- 开发时 `/api` 由 Vite 代理到 `http://127.0.0.1:8100`;直连后端时使用 `VITE_API_BASE_URL`。
- 后端仓库位于 `E:\code\python\weitaiAgent`,接口以 `routers/*.py` 为准;多智能体协作流程见 `..\weitaiAgent\docs\agent-workflow.md`,整体开发进度见 `..\weitaiAgent\docs\progress.md`。

## 2. 修改约束

主代理接到自然语言需求时，主动读取同级后端仓库的 [项目开发技能](../weitaiAgent/.agents/skills/weitai-development/SKILL.md) 和 [进度台账](../weitaiAgent/docs/progress.md)，自行决定分工，用户无需指定流程或准备提示词。只读请求保持只读，明确的低风险单模块修改由主代理直接处理，保留本文件的全部适用检查。子代理只执行分配的职责，不再调度。

每次启动子智能体前，主代理都要先在对话中向用户说明中文角色名、与界面对应的任务名和本次具体职责。并行启动时逐个列明，重试、替补和独立复核也要提示。例如「即将启动代码分析师（Fix4 scan），负责只读排查 4 项测试失败的原因。」

跨仓、跨模块、契约、权限、持久化、标书生成与交付等复杂或高风险改动，以及用户明确要求协作时，主代理须主动调用子代理，遵循 [协作流程与任务卡](../weitaiAgent/docs/agent-workflow.md)。主代理维护前端任务卡和基线，frontend-worker 独占写入，frontend-reviewer 只读复核。仅主代理用原卡执行正式 `check`，串行运行完整构建和测试，任一失败均不得判定前端通过。开发者只做定向红绿验证，复核者只读核对证据。

- 后端接口以任务卡附带的接口契约为准,不要猜测字段;契约缺失时停下报告。
- 受保护文件:`src/views/TendersView.vue`,未经用户授权禁止修改。
- 不要引入新依赖;不要修改 `vite.config.ts`、`tsconfig*.json`、Tailwind 配置。
- 一轮只改一个业务域;不要"顺手"修改无关组件,不要改动其他域的 `lib/*-api.ts`。
- 优先复用 `src/components/ui`、`src/components/ui-kit` 中已有组件。

### 验收轮次与停止条件

- 每卡只读探索 1 轮，正式验收首次加最多 2 次有依据的重验。独立复核 1 轮，最多追加 1 轮，只复查阻断项及受影响范围。只修当前卡获授权的 P0。
- 代码与索引、依赖与环境、配置与命令均相同且证据完整时复用结果，不重复跑，不自动签收。同一快照确需重验时用 `check` 原卡加 `--reason` 说明证据失效原因，仍计入次数。
- 同一失败连续 2 次无进展或额度耗尽仍未通过时，停止派遣与重试，保存进度、证据和阻断原因，报告待验收。跨会话、重派均用原卡查 `status`，不得清零或换卡绕过。
- 按共享流程用原卡执行 `watch` 和 `unchanged`。正式验收、独立复核及只读核验都通过后，主代理用原卡执行 `finish`，更新台账并交付即停，不再主动排查其他问题。

## 3. 验收命令

```powershell
npm run build      # vue-tsc -b + vite build,类型错误即失败
npm test           # node --test tests/**/*.test.cjs
```

提交前两条都必须通过;改动了 `src/lib` 中的逻辑时,必须补充或更新对应的 `tests/<domain>/*.test.cjs`。

## 4. 问题处理与修复授权

发现问题和修改代码是两件事。任何代理在执行任务卡时发现卡外问题,一律只记录,不修改。

| 级别 | 判定 | 处理 |
|---|---|---|
| P0 | `npm run build` 或 `npm test` 失败、接口契约不符、触碰 `TendersView.vue` | 当前卡内必须修 |
| P1 | 卡内路径、有可复现操作步骤、行为与契约不符 | 写入报告"待确认"清单,用户确认后另开一张卡 |
| P2 | 需特殊输入 / 并发 / 时序 / 空值才触发,且不在契约范围内 | 追加到 `tmp/agents/findings.md`,不修,不影响 PASS |
| P3 | 改进建议、可能的边界问题 | 不记录,不提 |

修复类任务卡必须遵守:一卡一问题;先写出能复现该问题的失败测试(`tests/<domain>/*.test.cjs`),再改代码;验收 = 该测试由红转绿且 `npm run build`、`npm test` 不回归;不顺带重构,不加没有失败测试证明需要的校验、兜底、兼容分支。报告中的每个问题必须附触发操作、期望 vs 实际、复现步骤,三者缺一直接按 P3 处理。

没有任务卡的普通对话同样适用:只回答用户提出的问题,不主动列出用户未问到的问题、边界情况或改进建议。用户明确要求审查时,审查结果按上表分级输出,只报告,不修改代码;修改需用户确认后另开任务卡。
