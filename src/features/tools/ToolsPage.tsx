/**
 * @file ToolsPage.tsx — 工具箱首页 /tools（V4.18.0）
 * @description
 *  变体 A 卡片网格（wayfinder #16/#11 定稿；V4.19.0 按 #19 扩为 8 张：桌面 2 列 × 4 行、移动端单列）。
 *  每张卡：字母方块 + 工具名 + 一句话 + 人群标签 + 「需登录」角标（仅 D）。
 *  匿名可访问；单独懒加载路由，不进首屏主包。
 */

import { useNavigate } from 'react-router-dom';
import { TOOLS } from './toolsRegistry';

export function ToolsPage() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-6xl mx-auto px-4 py-8">
        <h1 className="text-2xl font-bold text-gray-900">小工具</h1>
        <p className="mt-1 text-sm text-gray-500">给飞友、摄影者和上传用户用的几个小工具，选一个开始。</p>

        <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-4">
          {TOOLS.map((tool) => (
            <button
              key={tool.id}
              type="button"
              data-tool={tool.id}
              onClick={() => navigate(`/tools/${tool.id}`)}
              className="text-left w-full rounded-xl border border-gray-200 bg-white p-5 hover:border-blue-300 hover:shadow-sm transition-all min-h-[44px] focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-blue-50 text-blue-700 font-semibold">
                    {tool.letter}
                  </span>
                  <span className="font-semibold text-gray-900">{tool.name}</span>
                </div>
                {tool.login && (
                  <span className="inline-block px-2 py-0.5 rounded-full text-xs bg-amber-50 text-amber-700">
                    需登录
                  </span>
                )}
              </div>
              <p className="mt-2 text-sm text-gray-500 leading-relaxed">{tool.desc}</p>
              <div className="mt-3 flex gap-1.5">
                {tool.audience.map((a) => (
                  <span key={a} className="inline-block px-2 py-0.5 rounded-full text-xs bg-gray-100 text-gray-600">
                    {a}
                  </span>
                ))}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
