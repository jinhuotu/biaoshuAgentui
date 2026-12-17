# 前端测试

在前端项目根目录运行 `npm test`。入口递归收集 tests 下的 *.test.cjs 文件。

| 目录 | 覆盖内容 |
|---|---|
| bid-gen/ | 表单、上传、流程、确认与预览 |
| invite-zip/ | ZIP 读取与邀请书选择组件 |
| tenders/ | 公司选择、手动修改名称与资料隔离 |
| helpers/ | Vue setup 的隔离环境，不单独运行 |

`npm run test:tenders:blank` 单独检查未选公司时名称和地址必须为空的预期。当前 TendersView 有预填数据，这项检查会失败。它与切换已选公司的资料隔离测试分开执行，保留原始断言，便于核对默认值规则。
