import { describe, expect, it } from 'vitest';
import { auditPage, tokenize } from '../lib/audit-engine.ts';

describe('T10 中文分词 / 中英混排（SPEC §6.3）', () => {
  it('Intl.Segmenter 路径不抛异常（切分结果由词典决定，不写死）', () => {
    expect(() => tokenize('钛合金精密加工，公差 ±0.005mm。')).not.toThrow();
    const { tokens } = tokenize('钛合金精密加工');
    expect(tokens.length).toBeGreaterThan(0);
    // 切分粒度由 Intl.Segmenter 词典决定（如 钛|合金|精密|加工），但 token 拼接后必须无损还原
    expect(tokens.join('')).toBe('钛合金精密加工');
  });

  it('中文停用词表独立于英文表（的/和/是 被剔除，实词保留）', () => {
    const { tokens } = tokenize('钛合金的加工和检验是重要的');
    expect(tokens).not.toContain('的');
    expect(tokens).not.toContain('和');
    expect(tokens).not.toContain('是');
    expect(tokens).toContain('加工');
    expect(tokens).toContain('检验');
  });

  it('中英混排：英数段走英文规则（含标准号保留），中文段走 Segmenter', () => {
    const { tokens } = tokenize('Ti-6Al-4V 钛合金按 ASTM B348 供货');
    expect(tokens).toContain('ti-6al-4v');
    expect(tokens).toContain('astm b348');
    // 中文段被切分为词典词（如 钛 / 合金），用拼接还原校验未丢字
    const cjkPart = tokens.filter((t) => /[\u4e00-\u9fff]/.test(t));
    expect(cjkPart.length).toBeGreaterThan(0);
    expect(cjkPart.join('')).toContain('合金');
    expect(tokens).not.toContain('the');
  });

  it('审计整页中文 HTML 不抛异常且能出报告', () => {
    const html = `<html lang="zh-CN"><head><title>钛合金 CNC 加工｜精密零件</title></head><body><main>
      <h1>钛合金 CNC 加工</h1>
      <p>我们提供钛合金精密加工服务，材质符合 ASTM B348 标准，公差 ±0.005mm。</p>
      <h2>规格</h2>
      <table><tr><td>牌号 Grade 5</td></tr></table>
      <a href="mailto:sales@example.com">联系</a>
    </main></body></html>`;
    const report = auditPage({
      html,
      url: 'https://cnc.bozemetal.com/zh/',
      targetKeywords: ['钛合金', 'cnc 加工'],
    });
    expect(report.modules.length).toBe(7);
    expect(report.wordCount).toBeGreaterThan(0);
    expect(Number.isFinite(report.focusScore)).toBe(true);
    expect(report.densityBoard.some((row) => row.ngram.includes('钛'))).toBe(true);
  });
});
