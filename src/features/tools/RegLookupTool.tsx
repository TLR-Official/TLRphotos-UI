/**
 * @file RegLookupTool.tsx — 小工具 D「注册号速查」（V4.18.0）
 * @description
 *  输入飞机注册号 → 复用现有 GET /api/aircraft/lookup（需登录、60 次/分/IP）。
 *  未登录不跳走，页内给登录提示；登录成功回到本页（AuthPage 支持 ?redirect=）。
 *  404 / 429 / 网络错误均给出明确中文提示，不阻断页面。
 */

import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useUser } from '../../shared/UserContext';
import { lookupAircraft } from '../../api/aircraft';
import type { AircraftLookupResult } from '../../api/aircraft';
import {
  normalizeRegistrationInput,
  isRegistrationFilledValid,
  REGISTRATION_NA,
} from '../../shared/registration';

export function RegLookupTool() {
  const { isAuthenticated } = useUser();
  const navigate = useNavigate();
  const location = useLocation();
  const [reg, setReg] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<AircraftLookupResult | null>(null);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);

  const handleLookup = async () => {
    setError('');
    setNotFound(false);
    setResult(null);

    const normalized = normalizeRegistrationInput(reg);
    if (!normalized) {
      setError('请输入飞机注册号。');
      return;
    }
    if (normalized === REGISTRATION_NA) {
      setError('「无注册号」不是可查询的注册号，请输入实际的飞机注册号。');
      return;
    }
    if (!isRegistrationFilledValid(normalized)) {
      setError('注册号格式不正确：应为 2~20 位字母、数字或连字符，且不能以连字符开头。');
      return;
    }

    setLoading(true);
    try {
      const res = await lookupAircraft(normalized);
      if (res.success && res.data) {
        setResult(res.data);
      } else if (res.code === 'AIRCRAFT_NOT_FOUND') {
        setNotFound(true);
        setError('未收录该注册号。可以换个写法再试，或在上传页手动填写机型与航司。');
      } else if (res.code === 'INVALID_REGISTRATION') {
        setError('注册号格式不正确，请检查后重试。');
      } else {
        setError(res.message || '查询失败，请稍后再试。');
      }
    } catch {
      setError('网络异常，请检查网络连接后重试。');
    } finally {
      setLoading(false);
    }
  };

  if (!isAuthenticated) {
    const to = `${location.pathname}${location.search}`;
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
        <p className="text-sm text-amber-800">
          查询飞机注册号需要先登录（该接口按登录用户 + 限流保护上游数据源）。
        </p>
        <button
          type="button"
          onClick={() => navigate(`/auth?redirect=${encodeURIComponent(to)}`)}
          className="mt-3 px-4 py-2 bg-blue-700 text-white rounded-lg hover:bg-blue-800 transition-colors min-h-[44px]"
        >
          去登录
        </button>
      </div>
    );
  }

  const inputCls =
    'mt-1 w-full h-11 rounded-lg border border-gray-300 px-3 text-gray-900 bg-white focus:outline-none focus:ring-1 focus:ring-blue-700 focus:border-blue-700';

  return (
    <div>
      <div className="rounded-xl border border-gray-200 p-4 md:p-5 mb-6">
        <label className="block">
          <span className="text-sm font-medium text-gray-700">飞机注册号</span>
          <input
            type="text"
            value={reg}
            onChange={(e) => setReg(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleLookup();
            }}
            placeholder="例如 B-1234、N12345、JA801A"
            autoComplete="off"
            className={inputCls}
          />
        </label>
        <button
          type="button"
          onClick={handleLookup}
          disabled={loading}
          className="mt-4 px-6 py-2 rounded-lg bg-blue-700 text-white font-medium hover:bg-blue-800 transition-colors disabled:opacity-60 min-h-[44px]"
        >
          {loading ? '查询中…' : '查询'}
        </button>
        <p className="mt-2 text-xs text-gray-400">
          数据来自第三方公开库（adsbdb），未收录时可手动填写机型与航司。
        </p>
      </div>

      {error && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm mb-4 ${
            notFound
              ? 'border-gray-200 bg-gray-50 text-gray-700'
              : 'border-amber-200 bg-amber-50 text-amber-800'
          }`}
        >
          {error}
        </div>
      )}

      {result && (
        <div className="rounded-xl border border-gray-200 overflow-hidden">
          <table className="w-full text-sm">
            <tbody>
              {[
                ['注册号', result.registration],
                ['机型', result.aircraft_type],
                ['ICAO 机型代码', result.icao_type],
                ['制造商', result.manufacturer],
                ['所属航司', result.airline],
                ['注册国家', result.country],
                ['数据来源', result.source],
              ]
                .filter(([, v]) => Boolean(v))
                .map(([k, v], i) => (
                  <tr key={k} className={i % 2 ? 'bg-gray-50/60' : 'bg-white'}>
                    <td className="px-4 py-2.5 text-gray-500 w-40">{k}</td>
                    <td className="px-4 py-2.5 text-gray-900 font-medium break-all">{v}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
