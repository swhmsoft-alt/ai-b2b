import { describe, expect, it } from 'vitest';
import { auditPage } from '../lib/audit-engine.ts';
import { buildDoc, collectImages } from '../lib/doc-model.ts';

const URL = 'https://cnc.bozemetal.com/parts/';

const item = (report: ReturnType<typeof auditPage>, id: string) => {
  for (const m of report.modules) {
    const found = m.items.find((i) => i.id === id);
    if (found !== undefined) return found;
  }
  return undefined;
};

const HTML = `<html lang="en"><head><title>Parts</title></head><body><main>
  <h1>Parts</h1>
  <img src="/images/part-a.webp" alt="Grade 5 titanium bracket" width="1200" height="800" />
  <img src="/images/divider.svg" alt="" aria-hidden="true" />
  <img src="/images/part-b.webp" alt="CNC machined flange" class="w-full aspect-[4/3]" />
  <img src="/images/unknown-a.webp" />
  <img src="/images/logo.svg" alt="Boze logo" width="120" height="40" />
  <a href="/rfq/" aria-label="Request a quote"><img src="/images/icon-arrow.svg" width="24" height="24" /></a>
</main></body></html>`;

describe('T14 图片检测（V2 需求九-D）', () => {
  const images = collectImages(buildDoc(HTML, URL).$);

  it('区分内容 / 装饰 / logo / 功能 / 待确认', () => {
    expect(images.map((i) => i.role)).toEqual(['content', 'decorative', 'content', 'unknown', 'logo', 'functional']);
  });

  it('装饰图片 alt="" 不算失败；缺失 alt（无属性）判 unknown 而非编造 ALT', () => {
    const decorative = images[1]!;
    expect(decorative.role).toBe('decorative');
    expect(decorative.altCompliant).toBe(true);

    const unknown = images[3]!;
    expect(unknown.role).toBe('unknown');
    expect(unknown.hasAltAttr).toBe(false);
    expect(unknown.needsReview).toBe(true);
    expect(unknown.alt).toBe(''); // 绝不自动编造 ALT
  });

  it('尺寸约束：width+height 与 CSS aspect-ratio 都算有约束', () => {
    expect(images[0]!.hasDim).toBe(true);
    expect(images[2]!.hasAspectRatio).toBe(true);
    expect(images[2]!.hasDim).toBe(false);
  });

  it('报告输出 ALT 合规率 / 尺寸约束覆盖率 / 需人工确认数量', () => {
    const report = auditPage({ html: HTML, url: URL, targetKeywords: ['parts'] });
    expect(report.images.content).toBe(2);
    expect(report.images.contentCompliant).toBe(2);
    expect(report.images.needsReview).toBe(1);
    expect(item(report, 'image-alt')?.status).toBe('passed');
    expect(item(report, 'image-dimension')?.result).toContain('尺寸约束覆盖率');
    const review = item(report, 'image-review');
    expect(review?.referenceOnly).toBe(true);
    expect(review?.needsReview).toBe(true);
    expect(review?.result).toContain('需人工确认 1 张');
  });

  it('内容图片缺 ALT 才算失败（不给装饰图扣分）', () => {
    const html = `<html lang="en"><head><title>Parts</title></head><body><main><h1>Parts</h1>
      <img src="/a.webp" alt="ok" width="800" height="600" />
      <img src="/b.webp" alt="" aria-hidden="true" />
    </main></body></html>`;
    const ok = auditPage({ html, url: URL, targetKeywords: ['parts'] });
    expect(item(ok, 'image-alt')?.status).toBe('passed');

    const bad = `<html lang="en"><head><title>Parts</title></head><body><main><h1>Parts</h1>
      <img src="/a.webp" alt="" width="800" height="600" />
    </main></body></html>`;
    const report = auditPage({ html: bad, url: URL, targetKeywords: ['parts'] });
    // alt=""（显式空值）被视为装饰图 → 不判失败；但内容图数为 0 → 该项通过且说明无内容图
    expect(report.images.decorative).toBe(1);
    expect(report.images.content).toBe(0);
  });
});
