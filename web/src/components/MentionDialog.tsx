import {Entry} from "./Library";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, FileSearch, Search, X } from "lucide-react";
import { useI18n } from "../i18n";
import { api } from "../lib/api";
import { matchLabel } from "../lib/search-field";
import type { AtlasMention, MentionScope } from "../types";
import "./mention-dialog.css";

type Kind = AtlasMention["kind"];
type Page = { hits: AtlasMention[]; total: number; pageSize: number; page: number };
type Open = (hit: AtlasMention) => void;
const kinds = ["event", "chunk", "entity"] as const;

export function Highlight({ text, term }: { text: string; term: string }) {
  const fold = (s: string) => s.replace(/[A-Z]/g, c => c.toLowerCase())
    .replace(/[₀-₉]/gu, c => String(c.charCodeAt(0) - 0x2080));
  const source = fold(text), key = fold(term);
  const parts: ReactNode[] = [];
  let offset = 0;
  for (let at = source.indexOf(key); at >= 0 && key; at = source.indexOf(key, offset)) {
    parts.push(text.slice(offset, at), <mark key={at}>{text.slice(at, at + key.length)}</mark>);
    offset = at + key.length;
  }
  return <>{parts}{text.slice(offset)}</>;
}

export function PageNumber({ page, last, turn }: { page: number; last: number; turn: (n: number) => void }) {
  const { t } = useI18n();
  const [value, setValue] = useState(String(page));
  return <label className="mention-jump">
    {t("第", "Page")}
    <input type="number" min={1} max={last} value={value} title={t("输入批次后按回车", "Enter a page number and press Enter")}
      aria-label={t("跳至批次", "Go to page")} onChange={e => setValue(e.target.value)}
      onBlur={() => setValue(String(page))}
      onKeyDown={e => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        if (e.currentTarget.reportValidity() && value && Number(value) !== page) turn(Number(value));
      }} />
    / {last} {t("批", "")}
  </label>;
}

export function TextResults({ term, projectId, documentId, onOpen, includeEntities, directory, textFirst, initialKind, delay = 0 }: {
  term: string; projectId?: string; documentId?: string; onOpen: Open;
  initialKind?: Kind; textFirst?: boolean; includeEntities?: boolean; directory?: { count: number; content: ReactNode }; delay?: number;
}) {
  const { t, language } = useI18n();
  const [showDirectory, setShowDirectory] = useState(Boolean(directory?.count && !textFirst));
  const [active, setActive] = useState<Kind>(initialKind||"event");
  const [pages, setPages] = useState<Partial<Record<Kind, Page>>>({});
  const [request, setRequest] = useState<{ kind?: Kind; page: number } | null>({ page: 1 });
  const [failed, setFailed] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  // The cache belongs to one submitted query and one scope. Keep only a few
  // visited pages so returning is instant even in a very large result set.
  const cache = useRef(new Map<string, Page>());
  const data = pages[active];
  const busy = Boolean(request && !failed);
  const last = data ? Math.ceil(data.total / data.pageSize) : 0;

  useEffect(() => {
    if (!request || failed || !term) return;
    const controller = new AbortController();
    const { kind, page } = request;
    const timer = window.setTimeout(() => {
    void api.searchAtlasMentions({ term, projectId, documentId, kind, page, includeEntities }, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      const updates: Partial<Record<Kind, Page>> = {};
      for (const section of kinds) {
        const total = result.totals[section];
        if (total === undefined) continue;
        const batch = { hits: result.hits.filter(h => h.kind === section), page, pageSize: result.pageSize, total };
        updates[section] = batch;
        const saved = cache.current;
        saved.set(section + page, batch);
        if (saved.size > 8) saved.delete(saved.keys().next().value!);
      }
      setPages(previous => ({ ...previous, ...updates }));
      if (!kind && !initialKind && !updates.event?.total) {
        if (updates.chunk?.total) setActive("chunk");
        else if (updates.entity?.total) setActive("entity");
      }
      setRequest(null);
    }, () => { if (!controller.signal.aborted) setFailed(true); });
    }, kind ? 0 : delay);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [request, term, projectId, documentId, failed, includeEntities, delay]);

  useEffect(() => { list.current?.scrollTo(0, 0); }, [data, active]);

  function turn(page: number) {
    const cached = cache.current.get(active + page);
    setFailed(false);
    if (cached) {
      setRequest(null);
      setPages(previous => ({ ...previous, [active]: cached }));
    } else setRequest({ kind: active, page });
  }

  return <>
    <div className="mention-tabs">
      <Entry term={term}/>
      {directory && <button type="button" aria-pressed={showDirectory} onClick={() => setShowDirectory(true)}>
        {t("目录节点", "Directory")}<span>{directory.count}</span>
      </button>}
      {kinds.filter(k => k !== "entity" || includeEntities).map(k => <button key={k} type="button" aria-pressed={!showDirectory && active === k}
        disabled={!pages[k] && !directory} onClick={() => {
          setShowDirectory(false); setActive(k);
          if (pages[k]) { setRequest(null); setFailed(false); }
        }}>
        {k === "event" ? t("事件", "Events") : k === "entity" ? t("实体", "Entities") : t("原文切片", "Source chunks")}
        <span>{pages[k]?.total.toLocaleString() ?? "…"}</span>
      </button>)}
    </div>
    {showDirectory && directory ? directory.content : <>
    <div className="mention-results scrollbar-thin" ref={list} aria-busy={busy}>
      {failed && <p className="mention-message" role="alert">
        {t("原文检索失败。", "Text search failed. ")}
        <button className="underline" onClick={() => setFailed(false)}>{t("重试", "Retry")}</button>
      </p>}
      {!data && busy && <p className="mention-message" role="status">{t("正在查找原文…", "Searching text…")}</p>}
      {data?.total === 0 && <p className="mention-message">{pages.event?.total || pages.chunk?.total || pages.entity?.total
        ? t("此类没有匹配，切换上方分类查看其他结果。", "No matches here. Try the other tab.")
        : t("未找到匹配的文字。可换用别名，或扩大检索范围。", "Try an alias or a wider scope.")}</p>}
      {data?.hits.map(hit => <button key={hit.kind + hit.id} className="mention-result" onClick={() => onOpen(hit)}>
        <span className="mention-title"><small>{hit.kind === "entity" ? t("实体", "Entity") : matchLabel(hit.field, language)}</small>
          <strong><Highlight text={hit.title || hit.document} term={term} /></strong></span>
        {hit.snippet && hit.snippet !== hit.title && <span><Highlight text={hit.snippet} term={term} /></span>}
        <small>{hit.project} › {hit.document}</small>
      </button>)}
    </div>
    <footer className="mention-footer">
      <button type="button" disabled={busy || !data || data.page <= 1} onClick={() => turn(data!.page - 1)}>
        <ChevronLeft size={15}/>{t("上一批", "Previous")}
      </button>
      <span role="status">{busy ? t("正在查找…", "Loading…") : data && last
        ? <><PageNumber key={active + data.page} page={data.page} last={last} turn={turn} />
          <span className="ml-1.5">{t(`每批 ${data.pageSize} 条`, `${data.pageSize} per page`)}</span></>
        : t("暂无结果", "No results")}</span>
      <button type="button" disabled={busy || !data || data.page >= last} onClick={() => turn(data!.page + 1)}>
        {t("下一批", "Next")}<ChevronRight size={15}/>
      </button>
    </footer>
    </>}
  </>;
}

export function MentionDialog({ scope, onOpen, onClose, onDismissDetail, children }: {
  scope: MentionScope; onOpen: Open; onClose: () => void; onDismissDetail: () => void; children: ReactNode;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  return <dialog ref={dialog} className="mention-dialog" aria-labelledby="mention-title"
    onCancel={e => { e.preventDefault(); if (children) onDismissDetail(); else onClose(); }}
    onClick={e => { if (e.target === dialog.current) onClose(); }}>
    <section className="mention-layout">
      <header className="flex items-center gap-2">
        <FileSearch size={18} className="text-primary" />
        <h2 className="text-base font-semibold" id="mention-title">{t("查看原文", "Source text")}</h2>
        <span className="flex-1" />
        <button className="p-1" aria-label={t("关闭原文", "Close source text")} onClick={onClose}><X size={18} /></button>
      </header>
      <TextLookup scope={scope} onOpen={onOpen} />
    </section>
    {children}
  </dialog>;
}

export function TextLookup({ scope, onOpen }: { scope: MentionScope; onOpen: Open }) {
  const { t } = useI18n();
  const [input, setInput] = useState(scope.term);
  const [term, setTerm] = useState(scope.term);
  const [revision, setRevision] = useState(0);
  const [document, setDocument] = useState(scope.document);
  const alternatives = [...new Set([scope.term, ...scope.names ?? []])].filter(s => s !== term && s && s.length <= 120);
  function submit(value: string) {
    if (!value.trim() || value.trim().length > 120) return;
    setInput(value.trim());
    setTerm(value.trim());
    setRevision(n => n + 1);
  }

  return <>
    <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {document ? document.title : scope.projectId ? t("当前项目", "Current project") : t("全部知识库", "Entire library")}
        </span>
        {document && <button className="shrink-0 text-xs text-primary" onClick={() => setDocument(undefined)}>
          {t("不限文档", "All documents")}</button>}
    </div>
      <form onSubmit={e => { e.preventDefault(); submit(input); }}>
        <input type="text" maxLength={120} aria-label={t("原文关键词", "Text query")}
          value={input} onChange={e => setInput(e.target.value)} />
        {alternatives.length > 0 && <select value="" aria-label={t("更换检索词", "Use an alias or CAS")}
          onChange={e => submit(e.target.value)}>
          <option value="" disabled>{t("其他名称", "Other names")}</option>
          {alternatives.map(n => <option key={n} value={n}>{n}</option>)}
        </select>}
        <button type="submit" disabled={!input.trim() || input.trim().length > 120}>
          <Search size={14}/>{t("查原文", "Search")}
        </button>
        <Entry term={input}/>
      </form>
      <p className="text-xs leading-5 text-muted-foreground">{t(
        "按文字包含关系查找，英文不区分大小写。命中可能出现在其他化合物名称中，请核对上下文。",
        "Case-insensitive substring search. Check context for mentions within other chemical names.")}</p>
      <TextResults key={JSON.stringify([term, document?.id, revision])} term={term}
        projectId={scope.projectId} documentId={document?.id} onOpen={onOpen} />
  </>;
}
