import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GoldenHourTool } from './GoldenHourTool';

// vitest globals=false 时 @testing-library/react 不会自动 cleanup，需手动注册
afterEach(cleanup);

describe('小工具 A：选机场自动切时区（V4.19.0 D1）', () => {
  it('选 HND → Asia/Tokyo；手改时区后保留手改；「恢复自动」再跟随机场', async () => {
    render(<GoldenHourTool />);
    const search = screen.getByPlaceholderText(/三字码/) as HTMLInputElement;
    await waitFor(() => expect(search.value).toContain('PEK'));
    const tzSel = screen.getByRole('combobox') as HTMLSelectElement;

    // 1) 选东京羽田 → 时区自动切到 Asia/Tokyo
    fireEvent.change(search, { target: { value: 'HND' } });
    fireEvent.click(await screen.findByText('东京羽田机场'));
    await waitFor(() => expect(tzSel.value).toBe('Asia/Tokyo'));

    // 2) 手改时区 → Europe/London
    fireEvent.change(tzSel, { target: { value: 'Europe/London' } });
    await waitFor(() => expect(tzSel.value).toBe('Europe/London'));

    // 3) 再选 JFK → 手改保留 Europe/London（不被自动覆盖）
    fireEvent.change(search, { target: { value: 'JFK' } });
    fireEvent.click(await screen.findByText('纽约肯尼迪国际机场'));
    await waitFor(() => expect(tzSel.value).toBe('Europe/London'));

    // 4) 恢复自动 → 跟随当前机场（JFK → America/New_York）
    fireEvent.click(screen.getByRole('button', { name: /恢复自动/ }));
    await waitFor(() => expect(tzSel.value).toBe('America/New_York'));
  });

  it('中国机场统一 Asia/Shanghai（选乌鲁木齐 URC 也不会是 Asia/Urumqi）', async () => {
    render(<GoldenHourTool />);
    const search = screen.getByPlaceholderText(/三字码/) as HTMLInputElement;
    await waitFor(() => expect(search.value).toContain('PEK'));
    const tzSel = screen.getByRole('combobox') as HTMLSelectElement;

    fireEvent.change(search, { target: { value: 'URC' } });
    fireEvent.click(await screen.findByText(/乌鲁木齐/));
    await waitFor(() => expect(tzSel.value).toBe('Asia/Shanghai'));
  });
});
