import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const tokensPath = resolve(process.cwd(), 'src/renderer/theme/tokens.css');
const css = readFileSync(tokensPath, 'utf-8');

describe('设计令牌单源', () => {
  it('包含 8px 间距栅格', () => {
    const grid: Array<[string, string]> = [
      ['--space-1', '4px'],
      ['--space-2', '8px'],
      ['--space-3', '12px'],
      ['--space-4', '16px'],
      ['--space-5', '20px'],
      ['--space-6', '24px'],
      ['--space-8', '32px'],
      ['--space-10', '40px'],
    ];
    for (const [name, value] of grid) {
      expect(css, `${name} 必须是 ${value}`).toContain(`${name}: ${value}`);
    }
  });

  it('包含领域四语义色、扫描色与页面背景', () => {
    for (const hex of ['#C0392B', '#D97706', '#6D28D9', '#15803D', '#2563EB', '#F5F6F8']) {
      expect(css, `${hex} 必须在令牌文件中定义`).toContain(hex);
    }
    expect(css).toContain('--color-conflict: #C0392B');
    expect(css).toContain('--color-orphan: #D97706');
    expect(css).toContain('--color-semantic: #6D28D9');
    expect(css).toContain('--color-effective: #15803D');
    expect(css).toContain('--color-scanning: #2563EB');
    expect(css).toContain('--color-bg: #F5F6F8');
  });

  it('字号阶梯用 rem，基准 14px = 0.875rem', () => {
    const scale: Array<[string, string]> = [
      ['--text-2xs', '0.6875rem'],
      ['--text-xs', '0.75rem'],
      ['--text-sm', '0.8125rem'],
      ['--text-base', '0.875rem'],
      ['--text-lg', '1rem'],
      ['--text-xl', '1.25rem'],
      ['--text-2xl', '1.625rem'],
      ['--text-3xl', '2rem'],
    ];
    for (const [name, value] of scale) {
      expect(css, `${name} 必须是 ${value}`).toContain(`${name}: ${value}`);
    }
    expect(css).toContain('--font-sans:');
    expect(css).toContain('"PingFang SC"');
    expect(css).toContain('--font-mono:');
    expect(css).toContain('ui-monospace');
  });

  it('1280 与 768 两档断点均定义布局变量', () => {
    const blocks = css.match(/@media\s*\(max-width:\s*(1280|768)px\)\s*\{[\s\S]*?\n\}/g) ?? [];
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toContain('1280px');
    expect(blocks[1]).toContain('768px');
    for (const block of blocks) {
      expect(block).toContain('--sidebar-width');
      expect(block).toContain('--detail-width');
      expect(block).toContain('--row-height');
    }
    expect(css).toContain('--line-no-width: 44px');
  });

  it('按钮四态、表格数值列、焦点环与动效降级齐备', () => {
    expect(css).toContain('.btn:hover');
    expect(css).toContain('.btn:focus-visible');
    expect(css).toContain('.btn:disabled');
    expect(css).toContain('.btn:active');
    expect(css).toContain('--btn-bg');
    expect(css).toContain('--btn-bg-hover');
    expect(css).toContain('--btn-fg-disabled');
    expect(css).toContain('font-variant-numeric: tabular-nums');
    expect(css).toContain('--ring-width');
    expect(css).toContain('prefers-reduced-motion: reduce');
    expect(css).toContain('--dur-1');
    expect(css).toContain('--dur-4');
    expect(css).toContain('--radius-md');
    expect(css).toContain('--shadow-2');
    expect(css).toContain('.skeleton');
    expect(css).toContain('.badge');
    expect(css).toContain('.scroll-area');
    expect(css).toContain('.divider');
  });
});
