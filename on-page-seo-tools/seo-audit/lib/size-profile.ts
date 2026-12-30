/**
 * lib/size-profile.ts — HTML 体积构成（V2 需求四）
 *
 * 只测量**实际可测**的数据；无法测量的写 `null`（报告里显示 N/A），不做估算。
 * 注意：gzip / brotli 是**本地按默认级别压缩**的估算值，不是服务器实际响应头（报告会标注）。
 */
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib';

export interface SizeBreakdown {
  /** 原始 HTML 总大小（UTF-8 字节） */
  totalBytes: number;
  /** 内联 <style> 文本字节（不含外部 stylesheet） */
  inlineCssBytes: number;
  /** 内联 <script>（无 src）文本字节（不含外部脚本） */
  inlineJsBytes: number;
  /** 内联 <svg> 子树序列化字节 */
  inlineSvgBytes: number;
  /** JSON-LD 块字节（属内联脚本的一部分，单独列出便于判断"是不是结构化数据占体积"） */
  inlineJsonLdBulleBytes: number;
  /** data:image/...;base64 内容的字符字节 */
  base64Bytes: number;
  /** 主内容（main/article）子树字节 */
  mainContentBytes: number;
  /** 模板外壳（total − main）字节 */
  templateBytes: number;
  /** 可见正文纯文本字节（剔除标签后） */
  textBytes: number;
  /** 内联 CSS 中「重复声明块」占用字节（可可靠测量的重复，不代表未使用样式） */
  cssDuplicateBytes: number;
  /** 最外层内联 SVG 数量 / 其中重复占用的字节 */
  svgCount: number;
  svgDuplicateBytes: number;
}

export interface CompressionSizes {
  gzipBytes: number | null;
  brotliBytes: number | null;
  /** 说明：本地压缩估算，非服务器实际响应 */
  note: string;
}

const encoder = new TextEncoder();

export function byteLength(input: string): number {
  return encoder.encode(input).length;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return 'N/A';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatPercent(part: number, total: number): string {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return 'N/A';
  return `${((part / total) * 100).toFixed(1)}%`;
}

/** 本地压缩估算（默认级别）。不可用时返回 null，不编造数值。 */
export function compressionSizes(html: string): CompressionSizes {
  const note = '本地按默认压缩级别估算，非服务器实际响应';
  try {
    const buffer = Buffer.from(html, 'utf8');
    const gzipBytes = gzipSync(buffer).length;
    const brotliBytes = brotliCompressSync(buffer, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 },
    }).length;
    return { gzipBytes, brotliBytes, note };
  } catch {
    return { gzipBytes: null, brotliBytes: null, note };
  }
}

/** 依据**实际构成**生成体积优化建议（不套模板话术） */
export function sizeAdvice(b: SizeBreakdown, comp: CompressionSizes | null): string[] {
  const advice: string[] = [];
  const total = b.totalBytes;
  if (total <= 0) return advice;
  const share = (part: number): number => part / total;

  if (b.svgCount > 0 && b.svgDuplicateBytes >= 8 * 1024) {
    advice.push(`内联 SVG 共 ${b.svgCount} 个，其中**重复 SVG** 占 ${formatBytes(b.svgDuplicateBytes)}：只处理重复的那部分（抽成 sprite / <use>）。内联 SVG 本身不是错误，不必整体抽离。`);
  } else if (b.svgCount > 0) {
    advice.push(`内联 SVG 共 ${b.svgCount} 个（${formatBytes(b.inlineSvgBytes)}）：未发现可测量的重复，内联本身不构成问题，无需处理。`);
  }
  if (share(b.inlineJsBytes) >= 0.15 && b.inlineJsBytes >= 20 * 1024) {
    advice.push(`内联 JS 占 ${formatPercent(b.inlineJsBytes, total)}（${formatBytes(b.inlineJsBytes)}）：抽成外部脚本并加 defer/async。`);
  }
  if (b.inlineCssBytes > 0) {
    if (b.cssDuplicateBytes >= 4 * 1024) {
      advice.push(`内联 CSS 中有可测量的**重复声明块** ${formatBytes(b.cssDuplicateBytes)}（占内联 CSS ${formatPercent(b.cssDuplicateBytes, b.inlineCssBytes)}）：先去重。`);
    } else {
      advice.push(`内联 CSS ${formatBytes(b.inlineCssBytes)}（${formatPercent(b.inlineCssBytes, total)}）：未发现重复声明块；**是否有未使用样式无法仅凭 HTML 判断**（需构建期数据），因此不建议据此抽离。`);
    }
  }
  if (share(b.base64Bytes) >= 0.05 && b.base64Bytes >= 10 * 1024) {
    advice.push(`Base64 图片占 ${formatPercent(b.base64Bytes, total)}（${formatBytes(b.base64Bytes)}）：改为独立图片文件，可缓存、可懒加载。`);
  }
  if (share(b.inlineJsonLdBulleBytes) >= 0.05) {
    advice.push(`JSON-LD 占 ${formatPercent(b.inlineJsonLdBulleBytes, total)}（${formatBytes(b.inlineJsonLdBulleBytes)}）：体积本身不是问题，**不要为了减体积删掉必要的结构化数据**；只看 Schema 区块的「重复节点 / 重复实体」结论。`);
  }
  if (share(b.templateBytes) >= 0.5 && b.templateBytes >= 150 * 1024) {
    advice.push(`模板外壳（导航/页脚/脚本等）占 ${formatPercent(b.templateBytes, total)}（${formatBytes(b.templateBytes)}）：这是全站共性开销，应在全站层面处理而不是单页。`);
  }
  if (comp !== null && comp.gzipBytes !== null && total >= 120 * 1024 && comp.gzipBytes <= 40 * 1024) {
    advice.push(`原始 ${formatBytes(total)} 但 gzip 后仅 ${formatBytes(comp.gzipBytes)}：压缩比高，说明主要是重复标记/内联样式，传输压力没有数字看起来那么大。`);
  }
  return advice;
}
