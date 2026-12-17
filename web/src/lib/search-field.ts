import type { MatchField } from "../types";
import type { SupportedLanguage } from "../i18n";

const labels: Record<MatchField, [string, string]> = {
  direct: ["事件", "Event"], selectedChunk: ["切片", "Chunk"],
  title: ["事件标题", "Event title"], entity: ["关联实体", "Linked entity"],
  keywords: ["事件关键词", "Event keywords"], summary: ["事件摘要", "Summary"],
  content: ["事件正文", "Event text"], heading: ["切片标题", "Chunk heading"],
  chunk: ["切片正文", "Chunk text"], raw: ["原始切片", "Raw chunk"]
};
export function matchLabel(field: MatchField, language: SupportedLanguage) {
  return labels[field][language === "zh" ? 0 : 1];
}
