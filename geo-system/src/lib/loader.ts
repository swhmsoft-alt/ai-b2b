import { getCollection } from 'astro:content';

/** 通用行结构：id 来自文件名，其余为 JSON 字段 */
export interface Row {
  id: string;
  fixture: boolean;
  [key: string]: unknown;
}

/**
 * 统一取数入口：新增模块时在 switch 中追加一个 case 即可。
 * getCollection 只能静态引用已注册的集合名，因此这里用 switch 显式列举。
 */
export async function getModuleEntries(key: string): Promise<Row[]> {
  switch (key) {
    case 'scenarios':
      return (await getCollection('scenarios')).map((e) => ({ id: e.id, ...e.data })) as Row[];
    case 'demands':
      return (await getCollection('demands')).map((e) => ({ id: e.id, ...e.data })) as Row[];
    case 'intents':
      return (await getCollection('intents')).map((e) => ({ id: e.id, ...e.data })) as Row[];
    case 'competitors':
      return (await getCollection('competitors')).map((e) => ({ id: e.id, ...e.data })) as Row[];
    case 'entities':
      return (await getCollection('entities')).map((e) => ({ id: e.id, ...e.data })) as Row[];
    case 'evidences':
      return (await getCollection('evidences')).map((e) => ({ id: e.id, ...e.data })) as Row[];
    case 'contents':
      return (await getCollection('contents')).map((e) => ({ id: e.id, ...e.data })) as Row[];
    case 'indexations':
      return (await getCollection('indexations')).map((e) => ({ id: e.id, ...e.data })) as Row[];
    case 'citations':
      return (await getCollection('citations')).map((e) => ({ id: e.id, ...e.data })) as Row[];
    case 'actions':
      return (await getCollection('actions')).map((e) => ({ id: e.id, ...e.data })) as Row[];
    case 'measurements':
      return (await getCollection('measurements')).map((e) => ({ id: e.id, ...e.data })) as Row[];
    case 'compliance':
      return (await getCollection('compliance')).map((e) => ({ id: e.id, ...e.data })) as Row[];
    default:
      return [];
  }
}
