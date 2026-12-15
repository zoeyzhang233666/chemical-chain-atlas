import { api } from "./api.js";
import type { AtlasTarget } from "./atlas-matches.js";

export type EvidenceDocument = { id: string; title: string; project: string };
export type TopicStats = { documents: EvidenceDocument[]; byTopic: Map<string, number>[] };

export async function loadTopicStats(targets: AtlasTarget[], projectId: string | undefined, signal: AbortSignal): Promise<TopicStats> {
  const docs = new Map<string, EvidenceDocument>();
  const byTopic = targets.map(() => new Map<string, number>());
  // Never split one name across two requests. Otherwise events shared by
  // two aliases could be counted twice. Bound both payload size and rows.
  let start = 0;
  while (start < targets.length) {
    const groups: string[][] = [];
    let size = 0;
    for (const target of targets.slice(start, start + 1200)) {
      if (size + target.entityIds.size > 12000) break;
      groups.push([...target.entityIds]);
      size += target.entityIds.size;
    }
    if (!groups.length) throw new Error("Too many entities for one topic");
    signal.throwIfAborted();
    const { documents, counts } = await api.atlasTopicEvidence(groups, projectId, signal);
    for (const doc of documents) docs.set(doc.id, doc);
    for (const row of counts) byTopic[start + row.topic].set(row.documentId, row.events);
    start += groups.length;
  }
  const documents = [...docs.values()].sort((a,b) => a.title.localeCompare(b.title, "zh-CN") || a.project.localeCompare(b.project));
  return { documents, byTopic };
}

export function topicCounts(counts: Map<string, number>, documentId: string) {
  if (documentId) return { events: counts.get(documentId) ?? 0, docs: Number(counts.has(documentId)) };
  let events = 0;
  for (const count of counts.values()) events += count;
  return { events, docs: counts.size };
}
