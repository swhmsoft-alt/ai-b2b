import { describe, expect, it } from 'vitest';
import { buildDensityBoard, tokenize } from '../lib/audit-engine.ts';
import { DENSITY_TOP_N } from '../config/keyword-rules.ts';

describe('T3 密度计算（SPEC §4.2）', () => {
  it('1–5 词各取前 15，次数与密度精确', () => {
    const text = 'titanium grade 5 titanium grade 5 titanium alloy';
    const { tokens } = tokenize(text);
    const rows = buildDensityBoard(tokens, ['titanium'], tokens.length);

    for (const size of [1, 2, 3, 4, 5]) {
      expect(rows.filter((r) => r.size === size).length).toBeLessThanOrEqual(DENSITY_TOP_N);
    }

    const unigram = rows.find((r) => r.size === 1 && r.ngram === 'titanium');
    expect(unigram).toBeDefined();
    expect(unigram?.count).toBe(3);
    expect(unigram?.densityPct).toBe(Math.round((3 / tokens.length) * 10000) / 100);
    expect(unigram?.isTarget).toBe(true);

    const bigram = rows.find((r) => r.size === 2 && r.ngram === 'titanium grade 5');
    expect(bigram?.count).toBe(2);
  });

  it('目标词高亮：isTarget 仅为目标词置真', () => {
    const { tokens } = tokenize('titanium alloy titanium alloy titanium alloy');
    const rows = buildDensityBoard(tokens, ['titanium alloy'], tokens.length);
    const hit = rows.filter((r) => r.isTarget);
    expect(hit.length).toBeGreaterThan(0);
    expect(hit.every((r) => r.ngram === 'titanium alloy')).toBe(true);
  });

  it('排序稳定：次数降序 → 长度（字符数）降序 → 字典序升序', () => {
    // 构造同次数但不同长度 / 同长度的 n-gram
    const { tokens } = tokenize('ab abc abd abc abd ab');
    const rows = buildDensityBoard(tokens, [], tokens.length).filter((r) => r.size === 1);
    const counts = rows.map((r) => r.count);
    for (let i = 1; i < counts.length; i += 1) expect(counts[i - 1]!).toBeGreaterThanOrEqual(counts[i]!);
    const sameCount = rows.filter((r) => r.count === rows[0]?.count);
    for (let i = 1; i < sameCount.length; i += 1) {
      const prev = sameCount[i - 1]!;
      const cur = sameCount[i]!;
      const ordered =
        prev.ngram.length > cur.ngram.length ||
        (prev.ngram.length === cur.ngram.length && prev.ngram <= cur.ngram);
      expect(ordered).toBe(true);
    }
    // 同输入两次结果完全一致（可复现）
    const again = buildDensityBoard(tokens, [], tokens.length).filter((r) => r.size === 1);
    expect(again).toEqual(rows);
  });

  it('每档最多 15 行（超过 15 个候选时截断）', () => {
    const words = Array.from({ length: 40 }, (_, i) => `word${String(i).padStart(2, '0')}`).join(' ');
    const { tokens } = tokenize(words);
    const rows = buildDensityBoard(tokens, [], tokens.length).filter((r) => r.size === 1);
    expect(rows.length).toBe(DENSITY_TOP_N);
  });
});
