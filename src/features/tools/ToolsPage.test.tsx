import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToolsPage } from './ToolsPage';
import { GoldenHourTool } from './GoldenHourTool';
import { TimeConverterTool } from './TimeConverterTool';
import { TOOLS } from './toolsRegistry';

// vitest globals=false 时 @testing-library/react 不会自动 cleanup，需手动注册
afterEach(cleanup);

describe('工具箱首页 /tools', () => {
  it('V4.19.0：按 A → F → D → G → B → C → E → H 渲染八张卡片，D 带「需登录」角标', () => {
    render(
      <MemoryRouter initialEntries={['/tools']}>
        <Routes>
          <Route path="/tools" element={<ToolsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('小工具')).toBeTruthy();
    expect(screen.getByText('给飞友、摄影者和上传用户用的几个小工具，选一个开始。')).toBeTruthy();
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(8);
    expect(buttons.map((b) => b.getAttribute('data-tool'))).toEqual([
      'golden-hour',
      'exif',
      'reg-lookup',
      'time-converter',
      'lens-fov',
      'exposure',
      'code-lookup',
      'upload-check',
    ]);
    for (const t of TOOLS) {
      expect(screen.getByText(t.name)).toBeTruthy();
    }
    // 只有 D 带「需登录」
    expect(screen.getAllByText('需登录')).toHaveLength(1);
  });

  it('点击卡片进入对应的 /tools/:toolId 路由', async () => {
    render(
      <MemoryRouter initialEntries={['/tools']}>
        <Routes>
          <Route path="/tools" element={<ToolsPage />} />
          <Route path="/tools/:toolId" element={<div data-testid="tool-probe">probe</div>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getAllByRole('button')[0]);
    await waitFor(() => expect(screen.getByTestId('tool-probe')).toBeTruthy());
  });
});

describe('小工具 A 黄金时刻组件', () => {
  it('默认选中北京并算出 日出 / 正午高度角', async () => {
    render(<GoldenHourTool />);
    await waitFor(() => expect(screen.getByText('正午高度角')).toBeTruthy(), { timeout: 5000 });
    expect(screen.getByText('日出')).toBeTruthy();
    expect(screen.getByText('日落')).toBeTruthy();
    expect(screen.getByText('黄金时刻（早）')).toBeTruthy();
    // 默认北京：输入框里应当是 PEK 的展示文案
    expect((screen.getByPlaceholderText(/三字码/) as HTMLInputElement).value).toContain('PEK');
  });
});

describe('小工具 G 时区换算组件', () => {
  it('默认渲染结果卡片（UTC → 时区），切换方向不报错', () => {
    render(<TimeConverterTool />);
    expect(screen.getByText('UTC → 时区时间')).toBeTruthy();
    expect(screen.getByText('时区时间 → UTC')).toBeTruthy();
    // 结果区显示时区与 UTC 偏移
    expect(screen.getByText(/UTC[+-]\d{2}:\d{2}/)).toBeTruthy();
    fireEvent.click(screen.getByText('时区时间 → UTC'));
    expect(screen.getByText('UTC 时间')).toBeTruthy();
  });
});
