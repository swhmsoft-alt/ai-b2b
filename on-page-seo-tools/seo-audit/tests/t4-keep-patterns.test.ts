import { describe, expect, it } from 'vitest';
import { findKeepMatches, tokenize } from '../lib/audit-engine.ts';

describe('T4 标准号 / 型号 / 牌号保留（SPEC §6.2 的 5 个用例）', () => {
  const cases: { text: string; token: string }[] = [
    { text: 'We machine ASTM A193 B7 bolts', token: 'astm a193 b7' },
    { text: 'UNS S31600 stainless', token: 'uns s31600' },
    { text: 'Grade 5 titanium bar', token: 'grade 5' },
    { text: 'according to DIN 912 standard', token: 'din 912' },
    { text: 'size M8x30 socket screw', token: 'm8x30' },
  ];

  for (const { text, token } of cases) {
    it(`保留为单个不可拆分 token：${text} → ${token}`, () => {
      const { tokens } = tokenize(text);
      expect(tokens).toContain(token);
      // 未被拆成多个 token（例如 'grade' + '5' 或 'astm' + 'a193' + 'b7'）
      const parts = token.split(' ');
      if (parts.length > 1) {
        const first = parts[0]!;
        expect(tokens.includes(first)).toBe(false);
      }
      // 关键片段不被停用词剔除
      expect(tokens.join(' ')).toContain(token);
    });
  }

  it('保留匹配优先于停用词剔除（Grade 5 中的数字不被丢弃）', () => {
    const { tokens } = tokenize('Grade 5');
    expect(tokens).toEqual(['grade 5']);
  });

  it('保留区间不重叠，且不吞掉周边普通词', () => {
    const text = 'Titanium ASTM A193 B7 and UNS S31600 per DIN 912';
    const keeps = findKeepMatches(text);
    expect(keeps.length).toBe(3);
    for (let i = 1; i < keeps.length; i += 1) {
      expect(keeps[i]!.start).toBeGreaterThanOrEqual(keeps[i - 1]!.end);
    }
    const { tokens } = tokenize(text);
    expect(tokens).toContain('titanium');
    expect(tokens).toContain('astm a193 b7');
    expect(tokens).toContain('uns s31600');
    expect(tokens).toContain('din 912');
  });
});
