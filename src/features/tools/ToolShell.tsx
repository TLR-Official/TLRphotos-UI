/**
 * @file ToolShell.tsx — 单工具页统一外壳（V4.18.0）
 * @description
 *  返回工具箱的链接 + 字母徽标 + 工具标题 + 一句话说明；内容由各工具自己填。
 *  三个变体原型定稿为卡片网格后，单工具页统一用这一套外壳。
 */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ToolMeta } from './toolsRegistry';

interface ToolShellProps {
  tool: ToolMeta;
  children: ReactNode;
}

export function ToolShell({ tool, children }: ToolShellProps) {
  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-4xl mx-auto px-4 py-8">
        <Link
          to="/tools"
          className="inline-flex items-center gap-1 min-h-[44px] text-sm text-blue-700 hover:underline"
        >
          ← 返回工具箱
        </Link>

        <div className="mt-2 mb-6">
          <div className="flex items-center gap-2 mb-1">
            <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-50 text-blue-700 text-sm font-semibold">
              {tool.letter}
            </span>
            <h1 className="text-2xl font-bold text-gray-900">{tool.name}</h1>
            {tool.login && (
              <span className="ml-1 inline-block px-2 py-0.5 rounded-full text-xs bg-amber-50 text-amber-700">
                需登录
              </span>
            )}
          </div>
          <p className="text-sm text-gray-500">{tool.desc}</p>
        </div>

        {children}
      </div>
    </div>
  );
}
