# 发布操作手册

## 自动部署

公开仓库 [hubnhu/wildfire](https://github.com/hubnhu/wildfire) 的默认分支是 staging，所有 PR 先合入 staging 验收；main 是发布分支，维护者负责发布。Cloudflare Workers Builds 安装锁定依赖，运行 `npm run build:ci`，再运行 `npm run deploy:ci`，以 wrangler.jsonc 更新 wildfire Worker。GitHub Actions 的 `.github/workflows/ci.yml` 在 PR 及 main、staging 推送上运行 `npm run build:ci`，不部署。

发布记录在 Git 与 Cloudflare；当前验证见 [PROJECT](PROJECT.md)。

## 后台设置

入口：wildfire → Settings → Builds。后台由维护者操作。

| 设置 | 值 |
| --- | --- |
| Git repository | hubnhu/wildfire（公开） |
| Production branch | main |
| Root directory | 仓库根目录，默认留空 |
| Build command | npm run build:ci |
| Deploy command | npm run deploy:ci |
| Preview command | npx wrangler versions upload --config wrangler.jsonc |
| 非 main 分支构建 | 关闭 |
| Node.js | .node-version 指定版本 |
| 部署 Token | Cloudflare 构建生成，不提交或分享 |
| 运行时发信配置 | 见 [环境变量](../CONTRIBUTING.md#环境变量)；不填 Build Secrets |

申请开放前须配置发信密钥和收件邮箱。

Preview command 只上传版本。变量与密钥见 [CONTRIBUTING](../CONTRIBUTING.md#环境变量)。

## 存储与管理后台

正式站和测试站各用一个 D1 数据库和一个通用的 R2 存储桶（不同类型的文件用路径前缀区分，不另开桶），存储桶名称和数据库 ID 在 `wrangler.jsonc`；数据库名为 `wildfire` 和 `wildfire-staging`，配置里只写 ID。数据库 ID 不是凭据，可以提交；密钥只放运行时 Secret。免费额度按账号合计，两站共用。

首次设置由维护者完成，R2 需先在 Cloudflare 后台开通并绑定支付方式：

```sh
node scripts/wrangler.mjs d1 create wildfire
node scripts/wrangler.mjs d1 create wildfire-staging
node scripts/wrangler.mjs r2 bucket create wildfire-files
node scripts/wrangler.mjs r2 bucket create wildfire-staging-files
```

把两条 `d1 create` 输出的 `database_id` 分别填进 `wrangler.jsonc` 正式和 staging 的 `d1_databases`。

- **建表：** 各部署命令在发布前先运行 `npm run migrate` 或 `npm run migrate:staging`，按顺序执行 `migrations/` 里尚未执行的文件，重复运行无副作用。构建 Token 须有 D1 编辑权限。表结构只增不改，保证新旧版本代码都能运行，回滚代码不回滚数据库。
- **Google 登录：** 在 Google Cloud 新建项目，配置 OAuth 同意屏幕（保持测试状态，把负责人邮箱加为测试用户），创建“Web 应用”类型的 OAuth 客户端，已获授权的重定向 URI 填 `https://wildfire.hubn.com/admin/auth/callback` 和 `https://wildfire-staging.hubn.com/admin/auth/callback`。
- **变量：** 在两个 Worker 的后台各设 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` 和 `ADMIN_EMAILS`，见 [环境变量](../CONTRIBUTING.md#环境变量)。workers.dev 等其他域名没有登记回调地址，无法登录。
- **发布后检查：** 未登录访问 `/admin` 跳到登录页、`/api/admin/meta` 返回 401；名单内账号能登录，名单外账号被拒；用合成资料提交一份申请，后台出现该记录且简历可下载，再删除它。
- **用量：** 在 Cloudflare 后台为 R2 和 D1 设用量提醒，作为应用内限额之外的第二道保险。

## 团队测试站

`wildfire-staging` 服务 `wildfire-staging.hubn.com`，公开访问，无需登录。复用正式表单，关闭索引和备用网址；邮件标题加 `[测试]`，缺测试配置不回退正式发信。

统计不覆盖测试域名。首次部署后，在测试 Worker 设置[发信变量](../CONTRIBUTING.md#环境变量)。

测试部署保留后台变量，跳过 Wrangler 的严格差异拦截，并关闭差异日志以免打印收件名单。正式站的 CI 仍用严格检查。

- GitHub：两分支均须 PR、负责人审批和 `build` 通过；新提交须重审。员工从 fork 向 staging 提 PR；Dependabot 安全更新按默认分支提到 staging，同样验收后再进 main。到 main 的 PR 只能从本仓库 staging 发起，由 `from-staging` 检查把关，且只允许合并提交；紧急修复直接进 main 须负责人以管理员权限绕过，之后以 main → staging 的 PR 补回。
- Cloudflare：测试 Worker 连同仓库，发布分支选 `staging`；根目录与 Build command 留空，Deploy command 填 `npm run deploy:staging`。关闭其他分支预览；如须填写 Preview command，填 `npx wrangler versions upload --env staging`。
- 合入 staging 后自动部署；一次验收一个版本，用合成资料检查页面、移动端、申请、收件及附件。staging 上的改动全部验收后，负责人开 staging → main 的 PR 发布，合并后两分支内容一致。

## 手动发布与打包检查

维护者先确认账号、Worker 与环境；多账号通过 CLOUDFLARE_ACCOUNT_ID 指定目标，实际账号标识不写共享文档。

```sh
node scripts/wrangler.mjs login
node scripts/wrangler.mjs whoami
npm run build:ci
npm run worker:check
```

`worker:check` 对 dist 做 dry-run。dry-run 不发布、不验证远程配置或真实投递。Wrangler 的本地日志在忽略的 `.wrangler/logs`，统计关闭，日志不得包含密钥。

获准手动发布执行 `npm run deploy`，直接上传本机产物，不同步 GitHub。发布清除开发构建变量，并做严格检查；占位由 `scripts/check-content.mjs` 阻止发布。

strict 差异检查失败时先核对配置，不默认去掉 strict 覆盖后台设置。发布前核对 assets、须知版本、大小、限流与发信绑定；发布后检查各类页面、404、同域资源、HTTPS、申请接口及 Secret 名称，不读取密钥值。真实邮件测试需负责人授权。

## 回滚

```sh
node scripts/wrangler.mjs rollback --config wrangler.jsonc --env=
```

选择已验证且配置兼容的版本。代码与静态资源一起回滚；核对当前及历史须知可访问、同意版本一致。回滚不改变 main，下次自动部署仍从 main 构建，需要同步源码修复或回退。

## 常见故障

- **没有新构建**：核对 main、仓库连接及 GitHub App 权限。构建历史在 Deployments 底部 View build history；Settings → Builds 是设置入口。
- **正式站部署因 strict 中止**：在 Cloudflare 后台改过正式 Worker 之后，下一次部署会比对后台与 `wrangler.jsonc`，有任何差异（包括本地多写的字段、后台多出的变量）就中止，日志里列出差异。让两边一致后重试；确认差异无害、需要先发布时，由维护者手动执行一次 `npm run deploy`。正式站的密钥优先用 `wrangler secret put` 修改。
- **构建失败**：查看安装、测试、Node、assets 路径和 strict 差异日志。旧网站可访问不代表新版本成功；从干净 Git 克隆复现，避免本机文件掩盖缺失。
- **归档目录 ENOENT**：保留 `.gitkeep`，原因见 [CONTRIBUTING](../CONTRIBUTING.md#参与须知更新)。
- **申请拒绝或发信失败**：核对关闭状态、须知日期、邮件绑定及供应商额度；API 受理不等于实际送达，不打印个人信息或供应商异常正文。
- **后台无法登录**：核对三个后台变量、Google 客户端的重定向 URI 与访问域名完全一致、邮箱在名单内且已加为测试用户。
- **申请全部失败且 D1 报错**：核对数据库 ID、建表是否执行，以及 D1 当日免费读写额度。
- **权限不足**：由维护者检查构建 Token 或本地登录权限，不通过分享密钥解决。
