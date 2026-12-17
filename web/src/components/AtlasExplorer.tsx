import type { MentionScope } from "../types";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, ChevronRight, FileSearch, X } from "lucide-react";
import { useI18n } from "../i18n";
import { normalizeAtlasSearch as clean } from "../lib/chain-atlas";
import { loadTopicStats, topicCounts, type EvidenceDocument, type TopicStats } from "../lib/atlas-evidence";
import { topicPaths, type AtlasLocation } from "../lib/atlas-paths";
import type { AtlasTarget } from "../lib/atlas-matches";

type Jump = (location: AtlasLocation) => void;

function PathRow({ row, jump, preview }: { row: AtlasLocation; jump: Jump; preview?: boolean }) {
  const { t } = useI18n();
  const { node, track } = row;
  return <button type="button" className="atlas-path-row" onClick={() => jump(row)}>
    <span>
      <b>{track === "source" ? t("来源", "Source") : t("应用", "Use")}</b>
      {node.code && <code>{node.code} · </code>}{row.path}
      {preview && node.children.length > 0 && <small>{node.children.slice(0, 4).map(n => n.label).join("、")}
        {node.children.length > 4 ? " …" : ""} · {t(node.children.length + " 个分支", node.children.length + " branches")}</small>}
    </span>
    <ChevronRight size={15} aria-hidden />
  </button>;
}

function TopicPaths({ title, jump }: { title: string; jump: Jump }) {
  const { t } = useI18n();
  const paths = topicPaths(title);
  const [open, setOpen] = useState(false);
  if (!paths.length) return null;
  return <details className="atlas-paths" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{t("全部目录路径", "All directory paths")} · {paths.length}</summary>
    {open && paths.map(row => <PathRow key={row.track + row.node.id} row={row} jump={jump} />)}
  </details>;
}

export function AtlasTopics({ targets, projectId, complete, failed, onOpen, onSearchText, jump }: {
  targets: AtlasTarget[]; projectId?: string; complete: boolean; failed: boolean;
  onSearchText: (scope: MentionScope) => void;
  onOpen: (target: AtlasTarget, document?: EvidenceDocument) => void; jump: Jump;
}) {
  const { t } = useI18n();
  const [stats, setStats] = useState<TopicStats>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState("");
  const [source, setSource] = useState("");
  const [ranked, setRanked] = useState(false);
  const [limit, setLimit] = useState(40);
  const term = clean(useDeferredValue(filter));
  useEffect(() => {
    setStats(undefined);
    setError(false);
    if (!complete || !targets.length) return;
    const controller = new AbortController();
    void loadTopicStats(targets, projectId, controller.signal).then(result => {
      if (!controller.signal.aborted) setStats(result);
    }, () => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [targets, projectId, complete, retry]);

  const selected = stats?.documents.find(d => d.id === source);
  const rows = useMemo(() => {
    const entries = targets.flatMap((hit, index) => {
      if (term && ![hit.title, hit.matched, ...hit.names].some(n => clean(n).includes(term))) return [];
      const counts = stats && topicCounts(stats.byTopic[index], selected?.id ?? "");
      return selected && !counts?.events ? [] : [{ hit, counts }];
    });
    return ranked && stats ? entries.sort((a,b) => b.counts!.events - a.counts!.events) : entries;
  }, [targets, term, selected, stats, ranked]);
  return <>
    <div className="atlas-topic-tools">
      <input type="search" value={filter} placeholder={t("筛选名称、别名或 CAS", "Filter names, aliases or CAS")}
        aria-label={t("筛选名称", "Filter topics")} onChange={e => { setFilter(e.target.value); setLimit(40); }} />
      <select disabled={!stats} aria-label={t("筛选来源文档", "Filter source document")}
        value={source} onChange={e => { setSource(e.target.value); setLimit(40); }}>
        <option value="">{t("全部来源", "All documents")}{stats && " · " + stats.documents.length}</option>
        {stats?.documents.map(doc => <option key={doc.id} value={doc.id}>{doc.title}{!projectId && " · " + doc.project}</option>)}
      </select>
      <button type="button" disabled={!stats} aria-pressed={ranked} onClick={() => { setRanked(!ranked); setLimit(40); }}>
        {t("事件数 ↓", "Events ↓")}
      </button>
    </div>
    <p className="atlas-topic-note" role="status">
      {failed ? t("部分名称未加载，请关闭后重试。", "Some names did not load. Close and retry.") :
        error ? <>{t("统计暂不可用，仍可打开知识。", "Counts unavailable. You can still open topics.")}
        <button onClick={() => setRetry(n => n + 1)}>{t("重试", "Retry")}</button></> :
        !complete ? t("正在核对名称…", "Checking names…") :
        !stats && targets.length ? t("正在统计事件和来源…", "Counting events and documents…") :
        t(rows.length + " 个名称 · 各名称下的事件已去重。不同名称可关联同一事件，用途请核对原文。",
          rows.length + " names · Events are unique per name. Verify uses in the original text.")}
    </p>
    {rows.slice(0, limit).map(({ hit, counts }) => <div className="atlas-topic-card" key={hit.title}>
      <button type="button" className="atlas-result" onClick={() => onOpen(hit, selected)}>
        <span className="atlas-topic-line">
          <strong>{hit.title}<ArrowUpRight size={14} aria-hidden /></strong>
          {counts && <span className="atlas-evidence">{t(counts.events.toLocaleString() + " 个事件", counts.events.toLocaleString() + " events")}
            {" · "}{t(counts.docs + " 份文档", counts.docs + " documents")}</span>}
        </span>
        {(hit.matched !== hit.title || hit.chemical?.cas) && <small>
          {hit.matched !== hit.title && t("命中「" + hit.matched + "」 ", "Matched “" + hit.matched + "” ")}
          {hit.chemical?.cas && "CAS " + hit.chemical.cas}
        </small>}
      </button>
      <div className="atlas-topic-links">
        <button type="button" className="atlas-path-link" aria-haspopup="dialog"
          aria-label={t("查看原文 " + hit.title, "Source text for " + hit.title)}
          onClick={() => onSearchText({ term: hit.title, names: hit.names, projectId, document: selected })}>
          <FileSearch size={13} />{t("查看原文", "Source text")}
        </button>
        <TopicPaths title={hit.title} jump={jump} />
      </div>
    </div>)}
    {!rows.length && complete && <p className="py-3 text-sm">{t("没有符合筛选条件的名称", "No matching names")}</p>}
    {rows.length > limit && <button className="atlas-more" onClick={() => setLimit(n => n + 40)}>{t("显示更多", "Show more")}</button>}
  </>;
}

export function DirectoryPaths({ title, jump, close }: { title: string; jump: Jump; close: () => void }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const rows = topicPaths(title);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={dialog} className="atlas-references" aria-labelledby="atlas-path-title"
    onCancel={close} onClick={e => { if (e.target === dialog.current) close(); }}>
    <div className="flex max-h-[78vh] flex-col p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="atlas-path-title" className="text-base font-semibold">{title} · {t("全部目录路径", "All directory paths")} · {rows.length}</h2>
        <button type="button" aria-label={t("关闭", "Close")} onClick={close}><X size={18} /></button>
      </div>
      <div className="min-h-0 overflow-y-auto">
        {rows.map(row => <PathRow key={row.track + row.node.id} row={row} jump={jump} />)}
      </div>
    </div>
  </dialog>;
}
