/**
 * @file LensFovTool.tsx — 小工具 B「镜头视场 / 拍摄距离换算」（V4.19.0 U1）
 * @description
 *  变体 A「表单 + 结果表」（原型 docs/prototypes/tools-phase2-prototype.html @ prototype/tools-phase2）：
 *  输入卡（14 条传感器预设 select + 焦距 number + 快捷焦距 chips + 目标宽度）
 *  → 蓝色「等效焦距（全画幅）」大数字卡 → 5 行结果表 → 「填满画面需要多远」卡 → rectilinear 脚注。
 *  纯前端计算，不发请求。
 */

import { useMemo, useState } from 'react';
import {
  QUICK_FOCALS,
  SENSOR_PRESETS,
  anglesOfView,
  coverageAtDistance,
  cropFactor,
  equivalentFocal,
  fillDistance,
  getSensorPreset,
  isValidFocal,
  isValidObjectWidth,
} from './lensFov';

const fx = (v: number, n = 1) => (Number.isFinite(v) ? v.toFixed(n) : '—');

export function LensFovTool() {
  const [sensorId, setSensorId] = useState('ff');
  const [focalStr, setFocalStr] = useState('50');
  const [objWStr, setObjWStr] = useState('37.5');

  const sensor = getSensorPreset(sensorId);
  const focal = Number(focalStr);
  const objW = Number(objWStr);
  const focalOk = focalStr.trim() !== '' && isValidFocal(focal);
  const objWOk = objWStr.trim() !== '' && isValidObjectWidth(objW);
  const valid = focalOk && objWOk;

  const result = useMemo(() => {
    if (!valid) return null;
    const crop = cropFactor(sensor.w, sensor.h);
    const efl = equivalentFocal(focal, sensor.w, sensor.h);
    const aov = anglesOfView(sensor.w, sensor.h, focal);
    const d = fillDistance(objW, focal, sensor.w);
    const coverW = coverageAtDistance(100, focal, sensor.w);
    return { crop, efl, aov, d, coverW };
  }, [valid, sensor, focal, objW]);

  const inputCls =
    'mt-1 w-full h-11 rounded-lg border border-gray-300 px-3 text-gray-900 bg-white focus:outline-none focus:ring-1 focus:ring-blue-700 focus:border-blue-700';

  return (
    <div>
      <div className="rounded-xl border border-gray-200 p-4 md:p-5 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="block">
            <span className="text-sm font-medium text-gray-700">传感器</span>
            <select value={sensorId} onChange={(e) => setSensorId(e.target.value)} className={inputCls}>
              {SENSOR_PRESETS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}（{s.w.toFixed(2)} × {s.h.toFixed(2)} mm）
                </option>
              ))}
            </select>
          </label>
          <div>
            <label className="block">
              <span className="text-sm font-medium text-gray-700">焦距（mm）</span>
              <input
                type="number"
                inputMode="decimal"
                min={4}
                max={2000}
                step={1}
                value={focalStr}
                onChange={(e) => setFocalStr(e.target.value)}
                className={inputCls}
              />
            </label>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {QUICK_FOCALS.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFocalStr(String(f))}
                  className={`min-h-[36px] px-2.5 rounded-md border text-xs ${
                    focalOk && focal === f
                      ? 'border-blue-300 bg-blue-50 text-blue-700 font-medium'
                      : 'border-gray-200 text-gray-600 hover:border-blue-300'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="text-sm font-medium text-gray-700">想拍下的物体宽度（m）</span>
            <input
              type="number"
              inputMode="decimal"
              min={0.1}
              step={1}
              value={objWStr}
              onChange={(e) => setObjWStr(e.target.value)}
              className={inputCls}
            />
            <p className="mt-1 text-xs text-gray-400">例：A320 机长约 37.6 m</p>
          </label>
        </div>
      </div>

      {!valid && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 mb-6">
          {!focalOk && <p>请输入有效的焦距（4–2000 mm 的数字）。</p>}
          {!objWOk && <p>请输入有效的物体宽度（0.1–100000 m 的数字）。</p>}
        </div>
      )}

      {result && (
        <>
          <div className="rounded-xl bg-blue-50 border border-blue-100 p-4 mb-6">
            <div className="text-xs text-blue-700 font-medium mb-1">等效焦距（全画幅）</div>
            <div className="text-3xl font-semibold text-gray-900 tabular-nums">{fx(result.efl, 0)} mm</div>
            <div className="text-xs text-gray-500 mt-1">
              {sensor.name} · 焦距 {focal} mm · 裁切系数 {fx(result.crop, 2)}×
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 overflow-hidden mb-6">
            <table className="w-full text-sm">
              <tbody>
                {[
                  ['水平视角', `${fx(result.aov.h)}°`],
                  ['垂直视角', `${fx(result.aov.v)}°`],
                  ['对角线视角', `${fx(result.aov.d)}°`],
                  ['裁切系数', `${fx(result.crop, 2)}×`],
                  ['传感器尺寸', `${fx(sensor.w, 2)} × ${fx(sensor.h, 2)} mm`],
                ].map(([k, v], i) => (
                  <tr key={k} className={i % 2 ? 'bg-gray-50/60' : 'bg-white'}>
                    <td className="px-4 py-2.5 text-gray-500 w-40">{k}</td>
                    <td className="px-4 py-2.5 text-gray-900 font-medium tabular-nums">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border border-gray-200 p-4 md:p-5">
            <div className="text-sm font-medium text-gray-700 mb-1">填满画面需要多远（水平方向）</div>
            <div className="text-2xl font-semibold text-gray-900 tabular-nums">约 {fx(result.d, 1)} m</div>
            <p className="text-xs text-gray-500 mt-1">
              在 {objW} m 宽的目标恰好填满画面时，约需站 {fx(result.d, 1)} m 外。
            </p>
            <p className="text-xs text-gray-400 mt-1">参考：100 m 处可拍约 {fx(result.coverW, 1)} m 宽。</p>
          </div>
          <p className="mt-3 text-xs text-gray-400">
            按无限远对焦、直线投影（rectilinear）估算；实际受镜头畸变、裁切模式影响，仅供参考。
          </p>
        </>
      )}
    </div>
  );
}
