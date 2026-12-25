# UI 栈决策：pharmacy-rule-check

- 轮次：`round_087_20261110_223901`
- 生成：`cf_retrofit.py` 于 2026-11-17 04:40:19（机器可证部分已填，其余必须人工或模型填实）
- 渲染栈（已核）：`electron` / Electron（桌面壳 + Web 渲染）
- 令牌文件（已核）：`design-system/pharmacy-rule-check/tokens.css`
- 硬约束：`uis/UI_BASELINE.md`

> 下面六项决策里仍为空的行，是补建还没完成的部分。空着就是没做完。

# 选型包（参考候选）

- 场景：pharmacy rule check
- 渲染栈：electron
- 生成方式：`cf_ui_ref.py --brief`，数据源 `uis/SOURCES.json` 与 `uis/*/data/`
- 硬约束：[`uis/UI_BASELINE.md`](../uis/UI_BASELINE.md)

## 一、栈的判断

Web：用现代 CSS（容器查询、:has、oklch、View Transitions），组件优先原生 dialog/popover，不引重型 UI 库；图标用 Lucide/Phosphor。

## 二、视觉方向候选

**Shopify Polaris**（`shopify-polaris`，Platform/System，复杂度 Medium）
- 关键词：shopify polaris, merchant admin, commerce, checkout, web components, app home
- 适用：Shopify admin apps, merchant tools, checkout, customer accounts, POS, and extensions
- 禁用场景：Generic marketing sites or products outside Shopify surfaces
- 效果与动效：Purposeful admin feedback and restrained transitions
- 令牌建议：--color-primary, --color-surface, --color-on-surface, --radius-control, --motion-duration, --focus-ring
- 可访问性要求：risk:conditional|requires:contrast-text-4.5,keyboard,visible-focus,reduced-motion

## 三、配色候选（需按 UI_BASELINE 第四节覆盖）

**Pharmacy/Drug Store**：主 #15803D / 强调 #0369A1 / 底 #F0FDF4 / 文字 #14532D / 边框 #BBF7D0
- 说明：Pharmacy green + trust blue
**SaaS (General)**：主 #2563EB / 强调 #EA580C / 底 #F8FAFC / 文字 #1E293B / 边框 #E2E8F0
- 说明：Trust blue + orange CTA contrast [Accent adjusted from #F97316]

## 四、字体候选

**Classic Elegant**（Serif + Sans）：标题 Playfair Display / 正文 Inter
- 调性：elegant, luxury, sophisticated, timeless, premium, editorial
**Modern Professional**（Sans + Sans）：标题 Poppins / 正文 Open Sans
- 调性：modern, professional, clean, corporate, friendly, approachable
- 中文必须落到 `PingFang SC / HarmonyOS Sans / Source Han Sans / Microsoft YaHei`，不联网加载中文字体。

## 五、动效候选

**Hover Micro-interaction**（强度 Subtle）：hover
- 时长 150-200ms，缓动 power1.out
- 注意：Runs on transform/opacity only so it stays on the compositor thread
**Hover Micro-interaction**（强度 Standard）：hover
- 时长 200-300ms，缓动 power2.out
- 注意：quickTo() avoids GC churn on lists with 20+ hoverable cards

## 六、必读规范条目

- 未命中，按 `uis/INDEX.md` 的「要写一个核查工作台界面」路线手工取用。

## 七、参考仓库

- **现代 Web 平台规范（250 项特性 / 22 个 UI 组件 / 21 篇视觉设计）**（`modern-web-guidance`，Apache-2.0）
  - Google 官方整理的现代 CSS 与原生组件用法，专治「2026 年还在写 2012 年的前端」。
  - 禁区：纯桌面 Qt / Tkinter 项目不适用其具体 API，但视觉与交互纪律仍然适用
- **风格 / 色板 / 字体 / 动效 / 图表 的本地检索库，附设计系统生成器**（`ui-ux-pro-max-skill`，MIT）
  - 51 种可用风格、192 套产品配色、74 组字体搭配、120 条 UX 规则，全部是 CSV，可 grep 可权重检索。
  - 禁区：它的默认输出偏通用（蓝色主色 + 技术感字体），必须叠加 uis/UI_BASELINE.md 的领域约束才算完成选型

## 八、下一步

```bash
python3 cf_ui_ref.py --design-system -p "<产品名>" --query "pharmacy rule check" --stack electron --out <项目根>
python3 cf_ui_ref.py --audit <项目根>
```
