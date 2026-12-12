# 协作指南

公开仓库 [hubnhu/wildfire](https://github.com/hubnhu/wildfire)。贡献者 fork 后在自己的 fork 开分支，向本仓库的 staging 分支（默认分支）提 PR，说明改了什么、为什么、本地跑了哪些检查；较大的改动请先开 issue 讨论。staging 和 main 不接受直接推送，仅维护者（文档中称负责人，GitHub 上的 @hubnhu）能合并并发布。合入 staging 后部署到测试站，负责人验收通过后再合入 main 发布正式站，流程见 [DEPLOY](docs/DEPLOY.md)。Node.js 版本与本地命令见 [README](README.md)；贡献不需要任何生产凭据，维护者也不会索取你的凭据。

提交 PR 即表示同意你的代码贡献按 [MIT 许可证](LICENSE) 发布。网站文案、项目和发起人资料由维护者确认后更新，外部 PR 请不要改 `src/data/` 里的内容，除非 issue 里已经商定。仓库历史重建过，更早的克隆不能直接合并回来。

PR 里写清涉及的页面和预期结果；负责人审批合入 staging 后自动部署到测试站，验收通过后再发布到正式站；流程见[团队测试站](docs/DEPLOY.md#团队测试站)。

一个改动只开一个 PR。收到修改意见后，在同一个分支上继续提交并推送，PR 会自动更新，不要关掉再开新的；讨论和修改记录都留在同一处。需要同步 staging 时，在你的分支上合并最新的 staging 再推送，不要 rebase 或强制推送。改完后在 PR 里回复，或点 "Re-request review" 请负责人再看。

## 内容编辑

以下供维护者更新内容时参考。

- 加岗位：在 `src/data/roles.json` 追加唯一 id 和名称，数组顺序决定表单顺序，项目仅引用 id。
- 加发起人：在 `src/data/initiators.json` 填唯一 slug、姓名、简介及 bio 段落；至少有一个已发布项目才生成专页。首页发起人由 `src/data/site.json` 的 founder 指定。
- 发起人可选 `links: [{ "label": "博客", "url": "https://..." }]`。
- 加项目：在 `src/data/projects.json` 按[项目字段](#项目字段)填写，引用存在的发起人和岗位；详情岗位须有说明。published 控制展示，已发布且未满员即可申请；下拉框列出全部已发布项目，满员的禁用，接口拒绝其申请。slug 发布后不要改。
- 更新人数：负责人提供全站参与总人数，在 `src/data/site.json` 的 `participantCount` 单独维护，不从项目或岗位人数计算，不随项目发布状态变化；各岗位 `filledCount`、`requiredCount` 的规则见[项目字段](#项目字段)。统一由 `scripts/validate-data.mjs` 校验，改完运行数据检查并重新构建部署。
- 站点大小变化同步 `RESUME_MAX_MB`；公共协作条目在 `src/data/collaboration.json`，按稳定 id 替换说明。
- 未确认占位由 `scripts/check-content.mjs` 阻止发布。

### 项目字段

`src/data/projects.json` 每项的字段：

| 字段 | 说明 |
| --- | --- |
| `slug`、`name`、`oneLiner` | 路径、名称及卡片/详情简介；名称中文、全角符号和 emoji 每个计 1.5，其他字符计 1，合计不超过 14；简介不超过 70 字；超限由数据检查阻止构建 |
| `status` | 开发中、已上线 |
| `profitPotential` | 暂无、低、中、高、未知 |
| `roles` | 有序数组 `{ role: 岗位id, description?: 说明, filledCount?: 已到位人数, requiredCount?: 总需求人数 }`；岗位须存在，有详情页时每项说明必填 |
| `rolesHeading` | 可选岗位区标题 |
| `collaboration` | 合作条件，自由文本 |
| `mode` | cocreate 共创；company 实习或招聘 |
| `initiator` | 发起人 slug；已发布项目必须引用存在的发起人 |
| `published` | 控制卡片、计数及发起人列表，不提供仓库保密 |
| `hasDetailPage` | 是否生成详情；为 false 时不显示详情链接 |
| `about`、`progress` | 详情介绍与进展 |
| `externalUrl` | 可选；经负责人确认的体验链接，详情页新标签打开 |

人数为非负安全整数，缺省或 null 的岗位人数按 0/4 处理。已到位人数大于等于需求人数即满员，超额照实展示；需求为 0 的岗位没有缺口。项目须有至少一个岗位且全部满员才视为满员。未获展示许可的资料不入库。

## 参与须知更新

正文与版本来自 `src/data/terms/current.json`；`version: null` 为草稿，不发信。普通网站部署不更新须知日期。

1. 改正文前运行 `npm run terms:archive`，原样归档旧版。
2. 改正文及新版本日期，不覆盖归档或重用版本。
3. 同步正式与测试配置的 `TERMS_VERSION`，验证 `/terms/archive/{旧版本}`；旧版本须重读并勾选。

`src/data/terms/archive/.gitkeep` 必须存在：Git 不保存空目录，校验及归档测试需要该目录。

## 环境变量

本地复制 `.dev.vars.example` 到忽略的 `.dev.vars`，填示例值即可。发件邮箱获准共享；收件邮箱和密钥不进 Git、日志、浏览器或构建产物。部署保留后台运行时变量（`keep_vars`）。

| 名称 | 用途 / 存放位置 |
| --- | --- |
| `EMAIL_PROVIDER` | resend；Wrangler vars |
| `EMAIL_API_KEY` | 发信凭据；Runtime Secret |
| `EMAIL_FROM` | 固定已验证发件人；Wrangler vars |
| `APPLY_TO_EMAIL` | 正式站单一收件邮箱，申请和项目提交共用；Runtime Secret |
| `TERMS_VERSION` | 等于须知最后更新日期；Wrangler vars |
| `RESUME_MAX_MB` | 与站点限制一致，5MiB；Wrangler vars |
| `RESUME_STORAGE_MAX_MB` | 后台保存简历的总量上限，缺省 8192；测试站为 1024；Wrangler vars |
| `ALLOW_DRAFT` | 1 允许开发占位；仅开发构建环境 |
| `GOOGLE_CLIENT_ID` | 后台 Google 登录的 OAuth 客户端 ID；Runtime Secret |
| `GOOGLE_CLIENT_SECRET` | 对应的客户端密钥；Runtime Secret |
| `ADMIN_EMAILS` | 可登录后台的 Google 邮箱，英文逗号分隔；Runtime Secret。为空时后台无法登录 |

后台的三个变量在正式和测试 Worker 各设一份。数据库绑定 `DB`（D1）和文件存储绑定 `FILES`（R2）在 `wrangler.jsonc`，表结构变更在 `migrations/` 新增编号文件，不改已发布的文件。

仅测试 Worker：`STAGING_EMAIL_API_KEY` 用可复用的 Resend 发送密钥，设为 Runtime Secret；`STAGING_EMAIL_FROM` 用已验证域名的发件地址，`STAGING_APPLY_TO_EMAILS` 用英文逗号分隔 1–50 个测试邮箱，均可用后台运行时变量或 Secret。

## 文件边界

| 可提交 | 不提交 |
| --- | --- |
| 源码、网站内容、公共资源及 QR、依赖锁文件 | 密钥、`.dev.vars` 等实际环境文件、账号标识 |
| 指南、架构和当前状态 | 真实申请、简历、邮件导出、申请人联系方式 |
| Wrangler 配置、获准共享的发件邮箱、合成测试夹具 | 本地日志、构建产物、截图、机器状态 |

维护者的私人笔记在忽略的 `docs/local/`，构建不依赖它。忽略目录也不用来保存真实申请或简历，不用强制添加绕过规则。误提交密钥或个人信息后立即通知维护者，由维护者决定撤销凭据或清理历史；忽略规则不清除旧历史。

## 提交前检查

运行 `npm test`、`npm run check:data`、`npm run build:ci`。页面变化运行 `npm run test:browser`；数据或归档变化运行 `npm run test:data-build`，该测试暂改并恢复数据，勿同时编辑。配置变化按 [DEPLOY](docs/DEPLOY.md#手动发布与打包检查) 做 dry-run。

提 PR 前先自己审一遍，能解决的问题尽量先解决：每个新行为或修复都有测试，而且把改动撤掉时这个测试会失败；测试断言用户看得到的结果，期望值手写，不从被测代码算出来；改动留下的无用代码、配置和文档一并删掉。维护者自己用的是公开的 [engineering-standard](https://github.com/hubnhu/engineering-standard) 技能，可以直接拿来给编码代理用；不强制，用你自己的代码整洁和测试规范也行，达到上面几条即可。维护者合入前仍会做代码审查，自查是为了少来回。

PR 说明写清行为、原因和实际跑过的检查，以及没解决的问题和没跑的检查。真实验证范围见 [PROJECT](docs/PROJECT.md#验证现状)。
