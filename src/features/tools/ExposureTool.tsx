/**
 * @file ExposureTool.tsx — 小工具 C「曝光 / 快门速算」（V4.19.0 U2）
 * @description
 *  ① 曝光值：输入 光圈（f/N）、快门（1/N 秒）、ISO → EV 设置 / EV100 + Sunny 16 建议
 *  ② ND 减光镜换算：在原快门上叠 ND 倍率 → 新快门
 *  ③ 冻结运动（Brisk）：目标横向速度、距离、焦距、裁切系数 → 所需最快快门
 *  ④ 手持安全快门：1/(焦距×裁切系数)
 *  纯前端、纯公式，不发请求。均为估算，仅供参考。
 */

import { useState } from 'react';
import {
  ND_FACTORS,
  applyNd,
  ev100FromSettings,
  evFromSettings,
  formatShutter,
  freezeShutterSeconds,
  handheldMinShutterSeconds,
  ndStops,
  nearestCommonShutter,
  sunny16,
} from './exposure';

const num = (s: string) => Number(s);
const positive = (s: string) => s.trim() !== '' && Number.isFinite(num(s)) && num(s) > 0;

export function ExposureTool() {
  const [apertureStr, setApertureStr] = useState('16');
  const [denStr, setDenStr] = useState('125');
  const [isoStr, setIsoStr] = useState('100');
  const [ndStr, setNdStr] = useState('1');

  const [speedStr, setSpeedStr] = useState('10');
  const [distStr, setDistStr] = useState('50');
  const [focalStr, setFocalStr] = useState('200');
  const [cropStr, setCropStr] = useState('1');

  const inputCls =
    'mt-1 w-full h-11 rounded-lg border border-gray-300 px-3 text-gray-900 bg-white focus:outline-none focus:ring-1 focus:ring-blue-700 focus:border-blue-700 text-sm';

  const settingsOk =
    positive(apertureStr) && positive(denStr) && positive(isoStr) && num(apertureStr) >= 0.5 && num(apertureStr) <= 64;
  const aperture = num(apertureStr);
  const den = num(denStr);
  const iso = num(isoStr);
  const shutter = 1 / den;
  const ev = settingsOk ? evFromSettings(aperture, shutter) : null;
  const ev100 = settingsOk ? ev100FromSettings(aperture, shutter, iso) : null;

  const sunny = settingsOk ? sunny16(iso) : null;
  const sunnyNearest = sunny ? nearestCommonShutter(sunny.shutterSeconds) : null;

  const ndFactor = num(ndStr);
  const ndOk = Number.isFinite(ndFactor) && ndFactor >= 1 && ndFactor <= 4096;
  const ndResult = settingsOk && ndOk ? applyNd(shutter, ndFactor) : null;

  const freezeValid = positive(speedStr) && positive(distStr) && positive(focalStr) && positive(cropStr);
  const freezeSec = freezeValid ? freezeShutterSeconds(num(focalStr), num(speedStr), num(distStr), num(cropStr)) : null;
  const handheldSec = positive(focalStr) && positive(cropStr) ? handheldMinShutterSeconds(num(focalStr), num(cropStr)) : null;

  return (
    <div>
      {/* ① 曝光值 */}
      <div className="rounded-xl border border-gray-200 p-4 md:p-5 mb-6">
        <div className="text-sm font-medium text-gray-700 mb-3">曝光值（EV）</div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="block">
            <span className="text-xs text-gray-500">光圈（f/）</span>
            <input type="number" inputMode="decimal" min={0.5} max={64} step={0.1} value={apertureStr} onChange={(e) => setApertureStr(e.target.value)} className={inputCls} />
          </label>
          <label className="block">
            <span className="text-xs text-gray-500">快门（1 / N 秒）</span>
            <input type="number" inputMode="numeric" min={1} step={1} value={denStr} onChange={(e) => setDenStr(e.target.value)} className={inputCls} />
          </label>
          <label className="block">
            <span className="text-xs text-gray-500">ISO</span>
            <input type="number" inputMode="numeric" min={1} step={1} value={isoStr} onChange={(e) => setIsoStr(e.target.value)} className={inputCls} />
          </label>
        </div>

        {!settingsOk && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            请输入有效的曝光参数：光圈 0.5–64、快门分母 &gt; 0、ISO &gt; 0。
          </div>
        )}

        {settingsOk && ev !== null && ev100 !== null && (
          <>
            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-lg bg-blue-50 border border-blue-100 p-4">
                <div className="text-xs text-blue-700 font-medium mb-1">曝光设置 EV</div>
                <div className="text-3xl font-semibold text-gray-900 tabular-nums">{ev.toFixed(1)}</div>
                <div className="text-xs text-gray-500 mt-1">
                  f/{aperture} · {formatShutter(shutter)} · ISO {iso}
                </div>
              </div>
              <div className="rounded-lg bg-blue-50 border border-blue-100 p-4">
                <div className="text-xs text-blue-700 font-medium mb-1">场景亮度 EV100</div>
                <div className="text-3xl font-semibold text-gray-900 tabular-nums">{ev100.toFixed(1)}</div>
                <div className="text-xs text-gray-500 mt-1">EV设置 − log2(ISO/100)</div>
              </div>
            </div>

            {sunny && (
              <div className="mt-4 rounded-lg border border-gray-200 p-4">
                <div className="text-sm font-medium text-gray-700 mb-1">Sunny 16 晴天法则</div>
                <p className="text-sm text-gray-800">
                  晴天直射阳光：光圈 <b>f/{sunny.aperture}</b>，快门约 <b>1/{iso} s</b>
                  {sunnyNearest ? `（相机上取最近档 ≈ ${formatShutter(sunnyNearest)}）` : ''}。
                </p>
                <p className="text-xs text-gray-400 mt-1">经验法则，实际约 ±1/3 档以内，仅供参考。</p>
              </div>
            )}
          </>
        )}
      </div>

      {/* ② ND 减光镜换算 */}
      <div className="rounded-xl border border-gray-200 p-4 md:p-5 mb-6">
        <div className="text-sm font-medium text-gray-700 mb-3">ND 减光镜换算</div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block">
            <span className="text-xs text-gray-500">ND 档位（倍率）</span>
            <select value={ndStr} onChange={(e) => setNdStr(e.target.value)} className={inputCls}>
              {ND_FACTORS.map((f) => (
                <option key={f} value={String(f)}>
                  {f === 1 ? '不加 ND（1×）' : `ND${f}（${f}× · ${Math.round(ndStops(f))} 档）`}
                </option>
              ))}
            </select>
          </label>
          <div className="rounded-lg bg-gray-50 border border-gray-200 p-4">
            <div className="text-xs text-gray-500 mb-1">加 ND 后的快门（基于上方曝光卡的原快门）</div>
            {ndResult !== null && settingsOk ? (
              <div className="text-2xl font-semibold text-gray-900 tabular-nums">
                {formatShutter(shutter)} → {formatShutter(ndResult)}
                <span className="ml-2 text-sm font-normal text-gray-500">{Math.round(ndStops(ndFactor))} 档</span>
              </div>
            ) : (
              <div className="text-sm text-gray-400">—</div>
            )}
          </div>
        </div>
        <p className="mt-2 text-xs text-gray-400">ND1024 = OD 3.0 = 10 档：1/125 s → 8.19 s。长曝光时注意倒易律失效。</p>
      </div>

      {/* ③ 冻结运动 */}
      <div className="rounded-xl border border-gray-200 p-4 md:p-5 mb-6">
        <div className="text-sm font-medium text-gray-700 mb-3">冻结运动的最快快门（Brisk 模型）</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <label className="block">
            <span className="text-xs text-gray-500">目标横向速度（m/s）</span>
            <input type="number" inputMode="decimal" min={0.1} step={0.1} value={speedStr} onChange={(e) => setSpeedStr(e.target.value)} className={inputCls} />
          </label>
          <label className="block">
            <span className="text-xs text-gray-500">拍摄距离（m）</span>
            <input type="number" inputMode="decimal" min={0.1} step={1} value={distStr} onChange={(e) => setDistStr(e.target.value)} className={inputCls} />
          </label>
          <label className="block">
            <span className="text-xs text-gray-500">焦距（mm）</span>
            <input type="number" inputMode="decimal" min={1} step={1} value={focalStr} onChange={(e) => setFocalStr(e.target.value)} className={inputCls} />
          </label>
          <label className="block">
            <span className="text-xs text-gray-500">裁切系数</span>
            <input type="number" inputMode="decimal" min={0.1} step={0.1} value={cropStr} onChange={(e) => setCropStr(e.target.value)} className={inputCls} />
          </label>
        </div>

        {freezeValid && freezeSec !== null ? (
          <div className="mt-4 rounded-lg bg-blue-50 border border-blue-100 p-4">
            <div className="text-xs text-blue-700 font-medium mb-1">所需最快快门</div>
            <div className="text-3xl font-semibold text-gray-900 tabular-nums">约 {formatShutter(freezeSec)}</div>
            <div className="text-xs text-gray-500 mt-1">
              Brisk：N ≥ F·V / (D·C)，C = 20 µm ÷ 裁切系数；此处 N ≥ {Math.round(1 / freezeSec)}
            </div>
            <div className="text-xs text-gray-500 mt-1">
              手持安全快门（{num(focalStr)} mm × {num(cropStr)}×）≈ {formatShutter(handheldSec)}
            </div>
          </div>
        ) : (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            请输入有效的正数：速度、距离、焦距、裁切系数。
          </div>
        )}
        <p className="mt-2 text-xs text-gray-400">仅按「横向穿过画面」的角速度估算；迎面/背向运动所需快门更慢。经验模型，仅供参考。</p>
      </div>
    </div>
  );
}
