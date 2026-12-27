/**
 * @file ToolPage.tsx — 单工具页 /tools/:toolId（V4.18.0）
 * @description
 *  按 URL 里的 toolId 找到工具元数据，包上 ToolShell 再渲染对应工具组件。
 *  未知 toolId 直接回退 /tools（避免空白页）。
 *  整个 ToolPage 由 App.tsx 路由级 lazy 加载；8 个工具组件随本 chunk 一起按需加载（V4.19.0 起）。
 */

import { Navigate, useParams } from 'react-router-dom';
import { getTool } from './toolsRegistry';
import { ToolShell } from './ToolShell';
import { GoldenHourTool } from './GoldenHourTool';
import { ExifTool } from './ExifTool';
import { RegLookupTool } from './RegLookupTool';
import { TimeConverterTool } from './TimeConverterTool';
import { LensFovTool } from './LensFovTool';
import { ExposureTool } from './ExposureTool';
import { CodeLookupTool } from './CodeLookupTool';
import { UploadCheckTool } from './UploadCheckTool';

export function ToolPage() {
  const { toolId } = useParams<{ toolId: string }>();
  const tool = getTool(toolId || '');
  if (!tool) return <Navigate to="/tools" replace />;

  return (
    <ToolShell tool={tool}>
      {tool.id === 'golden-hour' && <GoldenHourTool />}
      {tool.id === 'exif' && <ExifTool />}
      {tool.id === 'reg-lookup' && <RegLookupTool />}
      {tool.id === 'time-converter' && <TimeConverterTool />}
      {tool.id === 'lens-fov' && <LensFovTool />}
      {tool.id === 'exposure' && <ExposureTool />}
      {tool.id === 'code-lookup' && <CodeLookupTool />}
      {tool.id === 'upload-check' && <UploadCheckTool />}
    </ToolShell>
  );
}
