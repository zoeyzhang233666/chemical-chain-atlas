import { chemicalIdentityTerms, resolveChemicalByName } from "../lib/chemical-identity.js";

const contextWords = /请问|请介绍|介绍一下|帮我(?:查一下|分析|介绍|看看)?|我想了解|想了解|请解释|比较|对比|有哪些|是什么|都有什么|有什么|分别|以及|如何|怎么|用于|有关|相关|上游|中游|下游|产业链|供应链|生产工艺|应用领域|工艺流程|资料里|知识库里|数据库中(?:是否|有没有|记录了)?|^那(?:它|这|这个|这些)?|^它/gu;

export function questionTopics(query: string): string[] {
  const normalized = query.normalize("NFKC").trim().replace(contextWords, " ")
    .replace(/(?<=\p{Script=Han})(?:和|与)(?=\p{Script=Han})/gu, " ");
  return [...new Set(normalized
    .split(/[\s\p{P}]+/u)
    .map((term) => term.trim().replace(/^的|的$/gu, ""))
    .filter((term) => (term.length >= 2 || /^[水盐煤油气氢氨铁铜铝锌]$/u.test(term)) &&
      term.length <= 40 && /\p{L}/u.test(term))
    .filter((term) => !/^(用途|应用|生产|价格|行情|最新|相关|分析|查询|新闻|进展|流程|数据|影响|介绍|情况|谢谢|你好|吗)$/u.test(term)),
  )].slice(0, 4);
}

export function equivalentTopicNames(topic: string): string[] {
  const chemical = resolveChemicalByName(topic);
  const terms = chemical ? [chemical.name, ...chemicalIdentityTerms(chemical)] : [topic];
  return [...new Set(terms)].filter((term) => /\p{L}/u.test(term)).slice(0, 4);
}
