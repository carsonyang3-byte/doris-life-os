# Life OS 只读导出

给站外的 AI 代理用：按日期取出 Doris 记在 Life OS 里的内容，用来写周总结或月总结。

这个仓库是公开的。不要把导出的 JSON、登录密码、Gemini key、代理令牌提交进来。

## 现在实际能用的方式

Supabase 上的专用函数还没有部署。当前环境没有数据库管理权限，所以这次只把 SQL 和脚本放进仓库。

在函数部署之前，用脚本直接读 `app_data`：

```bash
export SUPABASE_URL="https://你的项目.supabase.co"
export SUPABASE_KEY="公开站点使用的 publishable / anon key"
python scripts/export_records.py --from 2026-12-01 --to 2026-12-31
```

`SUPABASE_URL` 和 `SUPABASE_KEY` 与现有同步脚本相同，来自 GitHub Actions secrets `VITE_SUPABASE_URL`、`VITE_SUPABASE_KEY`，也打包在公开网页的 JS 里。脚本会丢掉密码和 API key，但在表权限收紧之前，拿到这个公开 key 的人仍然可以直接读整张表。

输出写到文件时，放到仓库外面：

```bash
python scripts/export_records.py --from 2026-12-01 --to 2026-12-31 --out /tmp/lifeos-week.json
```

## 部署只读函数之后

1. 在 Supabase SQL Editor 执行 `supabase/lifeos_agent_api.sql`。
2. 自己生成一串至少 24 位的令牌，只放在代理那台机器上。
3. 在 SQL Editor 执行，把令牌换成真实值，不要写进 git：

```sql
select lifeos_private.set_agent_token('换成你的长令牌', 'weekly-summary');
```

4. 代理这样调用：

```bash
curl -sS "$SUPABASE_URL/rest/v1/rpc/lifeos_export_records" \
  -H "apikey: $SUPABASE_KEY" \
  -H "Authorization: Bearer $SUPABASE_KEY" \
  -H "Content-Type: application/json" \
  -d '{"p_token":"专用令牌","p_from":"2026-12-01","p_to":"2026-12-31"}'
```

Supabase 网关仍然要求带上公开的 publishable / anon key。真正决定能不能导出的是 `p_token`。函数用 SHA-256 核对令牌，只返回去掉密钥后的记录。

脚本在设置了 `LIFEOS_AGENT_TOKEN` 时会先走这个函数，再整理成下面的 JSON。函数还没部署时，`--source auto` 会退回读表。

```bash
export LIFEOS_AGENT_TOKEN="专用令牌"
python scripts/export_records.py --from 2026-12-01 --to 2026-12-31 --source rpc
```

撤销令牌：

```sql
update lifeos_private.agent_tokens
set revoked_at = now()
where label = 'weekly-summary';
```

## 返回的 JSON

脚本输出一个对象：

| 字段 | 内容 |
| --- | --- |
| `from` / `to` | 查询的日期范围，含首尾 |
| `smallDifferences` | 每日小不同，`life-os-xiaobutong-YYYY-MM-DD` |
| `weeklyReviews` | 周末回顾。新记录的周键是周一日期，旧记录可能是 `YYYY-Www` |
| `legacyReflections` | 以前的每日反思、每周反思、觉察 |
| `journals.me` | Doris 的日记 |
| `journals.chenchen` | 宸宸的日记 |
| `travel.plans` | 与日期范围有交集的行程 |
| `travel.journals` | 范围内的游记 |
| `library.books` / `library.films` / `library.other` | 电影按观看日期；书按读完日期或范围内的划线。书架同步可能把很多书的 `date` 写成同一天，所以书目不按这个字段筛选 |
| `weread` | 同步时间、书架计数、范围内读完的书、范围内的新划线 |
| `garmin` | 范围内的每日健康数据，以及步数、睡眠、静息心率摘要 |
| `habits` | 范围内的习惯打卡 |
| `goals` | 已存目标，以及按结束日期估算的 2027 节奏 |
| `bodyMetrics` | 范围内的腰围和体脂 |
| `money` | 范围内的记账。没有记录时是空数组 |

照片和封面如果是存在记录里的压缩图，导出时会去掉图片本身，只留 `hasPhoto` 或 `photoCount`。

不会返回这些键：

- `__auth_password__`
- `life-os-gemini-key`
- 其他以 `__` 开头的内部键
- 名字里带 password、secret、token、api key 的键

## 各个存储键

数据都在 Supabase 表 `app_data` 里，一行一个 `key`，`value` 多半是 JSON 字符串。

| Key | 内容 |
| --- | --- |
| `life-os-xiaobutong-YYYY-MM-DD` | 每日小不同：`date`、`text`、可选 `photo` |
| `life-os-week-review-YYYY-MM-DD` | 周末回顾：`quote`、`difference`、`keep` |
| `life-os-week-review-dismiss-YYYY-MM-DD` | 这周先不写。导出 JSON 不单独列出 |
| `life-os-journal-me` | Doris 日记数组 |
| `life-os-journal-chenchen` | 宸宸日记数组 |
| `life-os-today-YYYY-MM-DD` | 每日三件事、开心小事、觉察 |
| `life-os-reflect-daily-*` / `life-os-reflect-weekly-*` | 改版前的反思 |
| `doris_travel_plans` | 旅行计划 |
| `doris_travel_journals` | 旅行游记 |
| `doris_library` | 书、电影、播客 |
| `doris_weread_snapshot` | 微信读书完整快照 |
| `garmin_health` | Garmin 健康摘要 |
| `garmin_ai_insight` | 健康页的 AI 洞察 |
| `life-os-habits` | 按日期保存的习惯打卡 |
| `life-os-habit-list` | 习惯名称 |
| `life-os-goals` | 目标列表 |
| `doris_goal_book_tags` | 哪些书算进哲学/佛学目标 |
| `doris_strength_log` | 力量训练周记录 |
| `doris_body_metrics` | 腰围、体脂 |
| `life-os-money` | 记账 |
| `__auth_password__` | 站点登录密码。导出接口永不返回 |
| `life-os-gemini-key` | 页面里保存的 Gemini key。导出接口永不返回 |

## 安全现状

公开网页会带上 Supabase 项目地址和 publishable key。用这个 key 可以直接：

- 读出 `app_data` 的全部行，包括 `__auth_password__` 和 `life-os-gemini-key`
- 新增、修改、删除这些行

没有这个 key 时，接口返回 401。站点密码只挡住页面，挡不住直接调用数据库。

最小修复要另开一次改动，并且必须和站点的读写路径一起改，否则页面会同步失败：

1. 不要再把登录密码和 Gemini key 放在 `app_data` 里。
2. 收紧 `app_data` 的 RLS，禁止匿名角色直接读写。
3. 页面改走登录后的会话，或走只允许本人写入的服务端函数。
4. 代理只保留上面的令牌函数。
5. 密码和 Gemini key 已经能被公开 key 读到，收紧之后需要更换。

在那之前，不要把 `SUPABASE_KEY` 当成代理专用密钥。
