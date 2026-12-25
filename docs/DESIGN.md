# 设计系统摘要：pharmacy-rule-check

- 生成器：`uis/ui-ux-pro-max-skill`（query: `pharmacy-rule-check`）
- 主文件：`design-system/pharmacy-rule-check/MASTER.md`
- 令牌：`design-system/pharmacy-rule-check/tokens.css` / `tokens.json`
- 硬约束：`uis/UI_BASELINE.md`（冲突时以基线为准）
- 体检：`python3 cf_ui_ref.py --audit .`

## 令牌预览

```css
/* Design Tokens - Auto-generated */
/* Do not edit directly - modify tokens.json instead */

/* === PRIMITIVES === */
:root {

}

/* === SEMANTIC === */
:root {
  --color-primary: #15803D;
  --color-on-primary: #FFFFFF;
  --color-secondary: #22C55E;
  --color-on-secondary: #0F172A;
  --color-accent: #0369A1;
  --color-on-accent: #FFFFFF;
  --color-background: #F0FDF4;
  --color-foreground: #14532D;
  --color-card: #FFFFFF;
  --color-card-foreground: #14532D;
  --color-muted: #E8F0F1;
  --color-muted-foreground: #475569;
  --color-border: #BBF7D0;
  --color-destructive: #DC2626;
  --color-on-destructive: #FFFFFF;
  --color-ring: #15803D;
  --font-heading: Inter, sans-serif;
  --font-body: "Playfair Display", serif;
  --space-xs: 4px;
  --space-sm: 8px;
  --space-md: 16px;
  --space-lg: 24px;
  --space-xl: 32px;
  --space-2xl: 48px;
  --space-3xl: 64px;
}

/* === COMPONENTS === */
:root {

}
```

## 待人工确认

- [ ] 主色是否为机构识别色，饱和度是否低于 60%
- [ ] 字体是否落到中文系统栈（不是 Fira Code 一类技术感字体）
- [ ] 语义四色是否齐全
- [ ] 是否补齐 radius / shadow / duration / ring 四组令牌
- [ ] `docs/ui-stack.md` 六项决策是否填实
