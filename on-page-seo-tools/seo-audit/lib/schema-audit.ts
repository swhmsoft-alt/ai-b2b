/**
 * lib/schema-audit.ts — JSON-LD 质量检测（V2 需求三-3）
 * 语法 / @context / @type 有效性 / 实体关系 / 内容一致性 / FAQ 与可见内容一致。
 * **不强制要求任何页面拥有某类 Schema**。纯函数，无 I/O。
 */
import { SCHEMA_RULES } from '../config/seo-rules.ts';
import type { DocModel, JsonLdBlock } from './doc-model.ts';
import { charTrigramDice } from './tokenize.ts';

export interface SchemaFinding {
  id: string;
  /** review = 无法自动判定，需人工确认（不是警告） */
  level: 'ok' | 'warn' | 'fail' | 'review';
  message: string;
  evidence?: string;
}

export interface OrganizationNode {
  id: string;
  name: string;
  /** 声明 = 带除 @type/@id 以外的属性；引用 = 只是 { "@id": ... } 或 @type+@id */
  isDeclaration: boolean;
  isReference: boolean;
}

export type OrganizationFinding =
  | 'none'
  | 'single'
  | 'duplicate-declaration'
  | 'multiple-entities-related'
  | 'multiple-entities-unknown';

export interface FaqParityDetail {
  matched: { question: string; answerSimilarity: number }[];
  /** Schema 有但页面不可见（真正的问题） */
  schemaOnly: string[];
  /** 页面可见但未标记（信息，不算错） */
  visibleOnly: string[];
  answerMismatch: { question: string; similarity: number; schemaAnswer: string; visibleAnswer: string }[];
  duplicates: string[];
}

export interface SchemaAudit {
  blockCount: number;
  validBlockCount: number;
  syntaxOk: boolean;
  invalidContexts: string[];
  types: string[];
  invalidTypes: string[];
  /** 不在本地类型表内但格式合法（PascalCase）→ 不误报，仅列出 */
  unverifiedTypes: string[];
  /** Organization 节点（区分声明 / 引用） */
  organizationNodes: OrganizationNode[];
  organizationDeclarations: number;
  organizationReferences: number;
  /** 缺少 @id 的 Organization 声明数 */
  organizationMissingId: number;
  organizationIds: string[];
  organizationFinding: OrganizationFinding;
  /** 实体间关系证据（parentOrganization / subOrganization / department / member） */
  organizationRelations: string[];
  duplicateOrganizations: boolean;
  brokenRefs: string[];
  missingLinks: string[];
  breadcrumbLast?: string;
  breadcrumbMatchesUrl: boolean | null;
  faqSchemaCount: number;
  faqVisibleCount: number;
  faqParity: 'ok' | 'mismatch' | 'na';
  faqDetail: FaqParityDetail;
  urlMismatches: string[];
  unconsumedTypes: string[];
  /** JSON-LD 节点统计（重复节点 / 重复实体） */
  jsonLdNodeCount: number;
  duplicateNodeIds: string[];
  duplicateEntityKeys: string[];
  findings: SchemaFinding[];
}

type Node = Record<string, unknown>;

function typeList(node: Node): string[] {
  const t = node['@type'];
  if (typeof t === 'string') return [t];
  if (Array.isArray(t)) return t.filter((x): x is string => typeof x === 'string');
  return [];
}

function collectNodes(blocks: readonly JsonLdBlock[]): Node[] {
  const nodes: Node[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (typeof value !== 'object' || value === null) return;
    const node = value as Node;
    nodes.push(node);
    for (const [key, child] of Object.entries(node)) {
      if (key !== '@context') walk(child);
    }
  };
  for (const block of blocks) if (block.valid) walk(block.parsed);
  return nodes;
}

function idOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && value !== null) {
    const id = (value as Node)['@id'];
    if (typeof id === 'string') return id;
  }
  return '';
}

function normalizePath(input: string, base: string): string {
  try {
    return new URL(input, base).pathname.replace(/\/+$/, '') || '/';
  } catch {
    return '';
  }
}

export function auditSchema(doc: DocModel, pageUrl: string): SchemaAudit {
  const findings: SchemaFinding[] = [];
  const blocks = doc.jsonLd;
  const validBlocks = blocks.filter((b) => b.valid);
  const syntaxOk = blocks.length > 0 && validBlocks.length === blocks.length;

  if (blocks.length === 0) {
    findings.push({ id: 'no-jsonld', level: 'warn', message: '页面未输出任何 JSON-LD' });
  } else if (!syntaxOk) {
    findings.push({
      id: 'jsonld-syntax-error',
      level: 'fail',
      message: `${blocks.length - validBlocks.length} / ${blocks.length} 个 JSON-LD 块 JSON 语法非法（无法解析）`,
    });
  }

  const contexts: string[] = [];
  for (const block of validBlocks) {
    const ctx = (block.parsed as Node | undefined)?.['@context'];
    if (typeof ctx === 'string') contexts.push(ctx);
    else if (ctx !== undefined) contexts.push(JSON.stringify(ctx));
  }
  const invalidContexts = contexts.filter((c) => !SCHEMA_RULES.validContexts.some((v) => c === v || c.startsWith(v)));
  if (invalidContexts.length > 0) {
    findings.push({ id: 'bad-context', level: 'warn', message: `@context 不是 schema.org：${invalidContexts.join(', ')}` });
  }

  const nodes = collectNodes(blocks);
  const types = [...new Set(nodes.flatMap((n) => typeList(n)))];
  const validTypeSet = new Set<string>(SCHEMA_RULES.validTypes);
  // 不在类型表内但符合 PascalCase 的视为「未校验类型」（常见的新增 schema.org 类型），不误报；
  // 只有明显非法的类型（小写、含空格、非标识符）才判无效。
  const invalidTypes = types.filter((t) => !validTypeSet.has(t) && !/^[A-Z][A-Za-z0-9]*$/.test(t));
  const unverifiedTypes = types.filter((t) => !validTypeSet.has(t) && /^[A-Z][A-Za-z0-9]*$/.test(t));
  if (invalidTypes.length > 0) {
    findings.push({ id: 'invalid-types', level: 'warn', message: `出现无效 @type：${invalidTypes.join(', ')}` });
  }

  // ── Organization：区分「声明」与「引用」，不因存在多个实体就判重复 ──
  const orgNodes = nodes.filter((n) =>
    typeList(n).some((t) => t === 'Organization' || t === 'Corporation' || t === 'LocalBusiness'),
  );
  const META_KEYS = new Set(['@type', '@id', '@context']);
  const orgDetail: OrganizationNode[] = orgNodes.map((node) => {
    const keys = Object.keys(node).filter((k) => !META_KEYS.has(k));
    const id = idOf(node['@id']);
    const name = typeof node.name === 'string' ? node.name : '';
    return { id, name, isDeclaration: keys.length > 0, isReference: keys.length === 0 };
  });
  const declarations = orgDetail.filter((o) => o.isDeclaration);
  const declarationsWithoutId = declarations.filter((o) => o.id === '').length;
  const declarationIds = [...new Set(declarations.map((o) => o.id).filter((id) => id !== ''))];
  const declarationNames = [...new Set(declarations.map((o) => o.name.toLowerCase()).filter((n) => n !== ''))];

  // 「引用处数」= 图里任何只含 @id/@type 的对象，且 id 指向某个 Organization 声明
  const orgDeclIdSet = new Set(declarationIds);
  let referenceCount = 0;
  const countOrgRefs = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(countOrgRefs);
      return;
    }
    if (typeof value !== 'object' || value === null) return;
    const node = value as Node;
    const extraKeys = Object.keys(node).filter((k) => !META_KEYS.has(k));
    if (extraKeys.length === 0) {
      const id = idOf(node['@id']);
      if (id !== '' && orgDeclIdSet.has(id)) referenceCount += 1;
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== '@context') countOrgRefs(child);
    }
  };
  for (const block of validBlocks) countOrgRefs(block.parsed);
  const organizationIds = [...new Set(orgDetail.map((o) => o.id).filter((id) => id !== ''))];

  // 同一 @id 被多次声明，或同名主体用了不同 @id → 真正的「重复声明」
  const sameIdDeclaredTwice = declarationIds.some(
    (id) => declarations.filter((o) => o.id === id).length > 1,
  );
  const sameNameDifferentId = declarationNames.length > 0 && declarationIds.length > declarationNames.length;
  const duplicateOrganizations = sameIdDeclaredTwice || sameNameDifferentId;

  // 不同实体之间是否存在合法关系（parentOrganization / subOrganization / department / member）
  const orgRelationKeys = ['parentOrganization', 'subOrganization', 'department', 'member'];
  const organizationRelations: string[] = [];
  for (const node of orgNodes) {
    for (const key of orgRelationKeys) {
      const value = node[key];
      if (value === undefined) continue;
      const refs = Array.isArray(value) ? value : [value];
      for (const ref of refs) {
        const target = idOf(ref);
        const own = idOf(node['@id']);
        if (own !== '' && target !== '') organizationRelations.push(`${own} ${key} → ${target}`);
      }
    }
  }

  let organizationFinding: OrganizationFinding;
  if (orgDetail.length === 0) organizationFinding = 'none';
  else if (duplicateOrganizations) organizationFinding = 'duplicate-declaration';
  else if (declarationIds.length <= 1) organizationFinding = 'single';
  else if (organizationRelations.length > 0) organizationFinding = 'multiple-entities-related';
  else organizationFinding = 'multiple-entities-unknown';

  if (declarationsWithoutId > 0) {
    findings.push({
      id: 'organization-missing-id',
      level: 'warn',
      message: `有 ${declarationsWithoutId} 个 Organization 声明缺少 @id（无法被其它实体稳定引用）`,
      evidence: declarations
        .filter((o) => o.id === '')
        .map((o) => o.name || '(无 name)')
        .slice(0, 3)
        .join(' | ')
        .slice(0, 200),
    });
  }
  if (duplicateOrganizations) {
    findings.push({
      id: 'duplicate-organization',
      level: 'warn',
      message: sameIdDeclaredTwice
        ? `同一个 Organization @id 被声明多次（重复声明）`
        : `同名 Organization 声明在多个不同 @id 下（疑似重复声明）`,
      evidence: `${declarationIds.join(' | ')}${declarationNames.length > 0 ? ` · name: ${declarationNames.join(' | ')}` : ''}`.slice(0, 240),
    });
  } else if (organizationFinding === 'multiple-entities-related') {
    findings.push({
      id: 'organization-related-entities',
      level: 'ok',
      message: `存在 ${declarationIds.length} 个 Organization 声明，且已用关系字段互指（视为合法实体层级，不判重复）`,
      evidence: organizationRelations.slice(0, 4).join(' | ').slice(0, 240),
    });
  } else if (organizationFinding === 'multiple-entities-unknown') {
    findings.push({
      id: 'organization-entities-review',
      level: 'review',
      message: `存在 ${declarationIds.length} 个不同 @id 的 Organization 声明且未声明相互关系：无法确认是"同一企业的重复声明"还是"不同真实实体"，需人工确认（不会自动合并）`,
      evidence: declarationIds.join(' | ').slice(0, 240),
    });
  }

  const definedIds = new Set<string>();
  for (const node of nodes) {
    const id = node['@id'];
    // 只有带 @type 的节点才算「定义」；仅含 @id 的对象是引用（否则断裂引用永远被当作已定义）
    if (typeof id === 'string' && id !== '' && node['@type'] !== undefined) definedIds.add(id);
  }
  const referenced = new Set<string>();
  const collectRefs = (value: unknown, key?: string): void => {
    if (typeof value === 'string') {
      if (key === '@id' || (value.startsWith('#') && value.length > 1)) referenced.add(value);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((v) => collectRefs(v, key));
      return;
    }
    if (typeof value === 'object' && value !== null) {
      for (const [k, child] of Object.entries(value as Node)) collectRefs(child, k);
    }
  };
  for (const node of nodes) collectRefs(node);
  for (const id of definedIds) referenced.delete(id);
  const brokenRefs = [...referenced].filter((id) => id.startsWith('#') && !definedIds.has(id));
  if (brokenRefs.length > 0) {
    findings.push({ id: 'broken-refs', level: 'warn', message: `存在断裂的 @id 引用：${brokenRefs.join(', ')}` });
  }

  // 实体引用关系：WebPage.publisher / Service.provider 是否指向本页 Organization @id
  const missingLinks: string[] = [];
  const orgIdSet = new Set(organizationIds);
  const webpageNodes = nodes.filter((n) => typeList(n).some((t) => t === 'WebPage' || t === 'CollectionPage'));
  const serviceNodes = nodes.filter((n) => typeList(n).includes('Service'));
  if (orgNodes.length > 0) {
    for (const page of webpageNodes) {
      const publisher = idOf(page.publisher);
      if (publisher !== '' && !orgIdSet.has(publisher)) missingLinks.push(`WebPage.publisher=${publisher}`);
    }
    for (const service of serviceNodes) {
      const provider = idOf(service.provider);
      if (provider !== '' && !orgIdSet.has(provider)) missingLinks.push(`Service.provider=${provider}`);
    }
  }
  if (missingLinks.length > 0) {
    findings.push({
      id: 'entity-link-mismatch',
      level: 'warn',
      message: `实体引用未指向本页 Organization @id：${missingLinks.join(', ')}`,
    });
  }

  // BreadcrumbList 末项 vs 当前路径
  const breadcrumbNode = nodes.find((n) => typeList(n).includes('BreadcrumbList'));
  let breadcrumbLast: string | undefined;
  let breadcrumbMatchesUrl: boolean | null = null;
  if (breadcrumbNode !== undefined) {
    const rawItems = breadcrumbNode.itemListElement;
    const list = Array.isArray(rawItems) ? rawItems : rawItems === undefined ? [] : [rawItems];
    const last = list[list.length - 1];
    if (typeof last === 'object' && last !== null) {
      const item = (last as Node).item;
      breadcrumbLast = typeof item === 'string' ? item : idOf(item);
      if (breadcrumbLast !== '') {
        breadcrumbMatchesUrl = normalizePath(breadcrumbLast, pageUrl) === normalizePath(pageUrl, pageUrl);
      }
    }
    if (breadcrumbMatchesUrl === false) {
      findings.push({
        id: 'breadcrumb-mismatch',
        level: 'warn',
        message: `BreadcrumbList 末项与当前路径不一致：${breadcrumbLast ?? '?'}`,
        evidence: breadcrumbLast,
      });
    }
  }

  // ── FAQPage：逐条核对问题与答案（数量差 1 不自动判错） ──
  const clean = (s: string): string => s.replace(/\s+/g, ' ').trim();
  const normQ = (s: string): string =>
    s.normalize('NFKC').toLowerCase().replace(/[\s?？。.,，:：'"“”‘’()（）\-–—]/g, '');
  const faqNode = nodes.find((n) => typeList(n).includes('FAQPage'));
  const rawEntities = faqNode?.mainEntity;
  const questionNodes = (Array.isArray(rawEntities) ? rawEntities : rawEntities === undefined ? [] : [rawEntities]).filter(
    (e): e is Node => typeof e === 'object' && e !== null,
  );
  const schemaFaq = questionNodes
    .map((q) => {
      const question = typeof q.name === 'string' ? clean(q.name) : '';
      const ans = q.acceptedAnswer;
      const answer =
        typeof ans === 'object' && ans !== null && typeof (ans as Node).text === 'string'
          ? clean((ans as Node).text as string)
          : typeof ans === 'string'
            ? clean(ans)
            : '';
      return { question, answer };
    })
    .filter((q) => q.question !== '');

  const faqDetail: FaqParityDetail = { matched: [], schemaOnly: [], visibleOnly: [], answerMismatch: [], duplicates: [] };
  const seenQuestions = new Map<string, number>();
  for (const q of schemaFaq) {
    const key = normQ(q.question);
    seenQuestions.set(key, (seenQuestions.get(key) ?? 0) + 1);
  }
  faqDetail.duplicates = [...seenQuestions.entries()].filter(([, n]) => n > 1).map(([k]) => k);

  const visibleFaq = doc.faqItems;
  const usedVisible = new Set<number>();
  for (const q of schemaFaq) {
    const key = normQ(q.question);
    let bestIndex = -1;
    let bestScore = 0;
    visibleFaq.forEach((v, index) => {
      if (usedVisible.has(index)) return;
      const vk = normQ(v.question);
      const score = vk === key ? 2 : charTrigramDice(vk, key);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    });
    if (bestIndex < 0 || bestScore < 0.8) {
      faqDetail.schemaOnly.push(q.question);
      continue;
    }
    usedVisible.add(bestIndex);
    const v = visibleFaq[bestIndex]!;
    if (q.answer === '' && v.answer === '') {
      faqDetail.matched.push({ question: q.question, answerSimilarity: 1 });
      continue;
    }
    const answerSim = q.answer === '' || v.answer === '' ? 0 : charTrigramDice(q.answer, v.answer);
    if (answerSim >= 0.5) {
      faqDetail.matched.push({ question: q.question, answerSimilarity: Math.round(answerSim * 100) / 100 });
    } else {
      faqDetail.answerMismatch.push({
        question: q.question,
        similarity: Math.round(answerSim * 100) / 100,
        schemaAnswer: q.answer.slice(0, 200),
        visibleAnswer: v.answer.slice(0, 200),
      });
    }
  }
  visibleFaq.forEach((v, index) => {
    if (!usedVisible.has(index)) faqDetail.visibleOnly.push(v.question);
  });

  const faqSchemaCount = schemaFaq.length;
  const faqVisibleCount = visibleFaq.length;
  let faqParity: 'ok' | 'mismatch' | 'na' = 'na';
  if (faqSchemaCount > 0) {
    const hasIssue =
      faqDetail.schemaOnly.length > 0 || faqDetail.answerMismatch.length > 0 || faqDetail.duplicates.length > 0;
    faqParity = hasIssue ? 'mismatch' : 'ok';
  }
  if (faqParity === 'mismatch') {
    findings.push({
      id: 'faq-parity',
      level: 'warn',
      message: `FAQPage 与可见 FAQ 逐条核对不一致：Schema 独有 ${faqDetail.schemaOnly.length} · 答案不一致 ${faqDetail.answerMismatch.length} · 重复问答 ${faqDetail.duplicates.length}${faqDetail.visibleOnly.length > 0 ? `（另有 ${faqDetail.visibleOnly.length} 条可见 FAQ 未标记，属信息不判错）` : ''}`,
      evidence: [...faqDetail.schemaOnly, ...faqDetail.answerMismatch.map((m) => m.question)].slice(0, 3).join(' | ').slice(0, 240),
    });
  } else if (faqParity === 'ok' && faqDetail.visibleOnly.length > 0) {
    findings.push({
      id: 'faq-visible-extra',
      level: 'ok',
      message: `${faqSchemaCount} 条 FAQPage 问题全部在页面可见；页面另有 ${faqDetail.visibleOnly.length} 条可见 FAQ 未标记（不影响正确性）`,
    });
  }

  // 内容一致性：schema url vs 实际页面 URL
  const urlMismatches: string[] = [];
  const pagePath = normalizePath(pageUrl, pageUrl);
  for (const node of webpageNodes) {
    const url = node.url ?? node['@id'];
    if (typeof url !== 'string' || url === '') continue;
    const path = normalizePath(url, pageUrl);
    if (pagePath !== '' && path !== '' && path !== pagePath) urlMismatches.push(`${url} ≠ ${pageUrl}`);
  }
  if (urlMismatches.length > 0) {
    findings.push({
      id: 'url-mismatch',
      level: 'warn',
      message: `Schema 中的 URL 与当前页面不一致：${urlMismatches.join('; ')}`,
      evidence: urlMismatches[0],
    });
  }

  // 不必要的类型：声明了但页面无对应可见内容
  const lowerText = doc.text.toLowerCase();
  const unconsumedTypes: string[] = [];
  for (const rule of SCHEMA_RULES.contentBackedTypes) {
    if (!types.includes(rule.type)) continue;
    const backed = rule.needs.some((needle) => lowerText.includes(needle.toLowerCase()));
    if (!backed) unconsumedTypes.push(rule.type);
  }
  if (unconsumedTypes.length > 0) {
    findings.push({
      id: 'unnecessary-types',
      level: 'warn',
      message: `声明了页面无对应可见内容的 Schema 类型：${unconsumedTypes.join(', ')}（不要为拿分堆类型）`,
    });
  }

  // ── JSON-LD 节点统计：重复节点 id / 重复实体（type + name/url） ──
  const typedNodes = nodes.filter((n) => n['@type'] !== undefined);
  const idCount = new Map<string, number>();
  for (const node of typedNodes) {
    const id = idOf(node['@id']);
    if (id !== '') idCount.set(id, (idCount.get(id) ?? 0) + 1);
  }
  const duplicateNodeIds = [...idCount.entries()].filter(([, n]) => n > 1).map(([k]) => k);
  const entityCount = new Map<string, number>();
  for (const node of typedNodes) {
    const t = typeList(node).join(',');
    const label = typeof node.name === 'string' ? node.name.toLowerCase().trim() : typeof node.url === 'string' ? node.url : '';
    if (t === '' || label === '') continue;
    const key = `${t}|${label}`;
    entityCount.set(key, (entityCount.get(key) ?? 0) + 1);
  }
  const duplicateEntityKeys = [...entityCount.entries()].filter(([, n]) => n > 1).map(([k]) => k);
  if (duplicateNodeIds.length > 0 || duplicateEntityKeys.length > 0) {
    findings.push({
      id: 'duplicate-jsonld-nodes',
      level: 'warn',
      message: `JSON-LD 存在重复节点：重复 @id ${duplicateNodeIds.length} 个 · 重复实体（type+name）${duplicateEntityKeys.length} 个`,
      evidence: [...duplicateNodeIds, ...duplicateEntityKeys].slice(0, 4).join(' | ').slice(0, 240),
    });
  }

  return {
    blockCount: blocks.length,
    validBlockCount: validBlocks.length,
    syntaxOk,
    invalidContexts,
    types,
    invalidTypes,
    unverifiedTypes,
    organizationNodes: orgDetail,
    organizationDeclarations: declarations.length,
    organizationReferences: referenceCount,
    organizationMissingId: declarationsWithoutId,
    organizationIds,
    organizationFinding,
    organizationRelations,
    duplicateOrganizations,
    brokenRefs,
    missingLinks,
    ...(breadcrumbLast === undefined ? {} : { breadcrumbLast }),
    breadcrumbMatchesUrl,
    faqSchemaCount,
    faqVisibleCount,
    faqParity,
    faqDetail,
    urlMismatches,
    unconsumedTypes,
    jsonLdNodeCount: typedNodes.length,
    duplicateNodeIds,
    duplicateEntityKeys,
    findings,
  };
}
