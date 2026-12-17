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

用户要求多智能体协作时，遵循同级后端仓库的 [协作流程与任务卡](../weitaiAgent/docs/agent-workflow.md)。主代理维护前端任务卡和基线，frontend-worker 独占写入，frontend-reviewer 只读复核。构建与测试由主代理串行安排，任一失败均不得判定前端通过。

- 后端接口以任务卡附带的接口契约为准,不要猜测字段;契约缺失时停下报告。
- 受保护文件:`src/views/TendersView.vue`,未经用户授权禁止修改。
- 不要引入新依赖;不要修改 `vite.config.ts`、`tsconfig*.json`、Tailwind 配置。
- 一轮只改一个业务域;不要"顺手"修改无关组件,不要改动其他域的 `lib/*-api.ts`。
- 优先复用 `src/components/ui`、`src/components/ui-kit` 中已有组件。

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
