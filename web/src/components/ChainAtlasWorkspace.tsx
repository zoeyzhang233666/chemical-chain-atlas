import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Circle,
  Database,
  Factory,
  FileSearch,
  Layers,
  ListTree,
  Search,
  Waypoints,
  X,
} from "lucide-react";
import { useI18n } from "../i18n";
import { api } from "../lib/api";
import {
  chainAtlas,
  chainRelations,
  normalizeAtlasSearch,
  type ChainNode,
  type ChainTrack,
  type Chemical,
} from "../lib/chain-atlas";
import { atlasKeys, atlasTargetIndex, type AtlasTarget } from "../lib/atlas-matches.js";
import type { MentionScope, ChainAtlasEntityMatch, SourceRecord } from "../types";
import { AtlasTopics, DirectoryPaths } from "./AtlasExplorer";
import { topicPaths, type AtlasLocation } from "../lib/atlas-paths";
import type { EvidenceDocument } from "../lib/atlas-evidence";
import "./chain-atlas.css";

type ReferenceTab = "topics" | "subtopics";

const RESULT_LIMIT = 60;
const MATCH_BATCH_SIZE = 400;
const FIRST_BATCH_SIZE = 64;

interface TreeSelection {
  rootId?: string;
  expanded: Set<string>;
  focusedId?: string;
}

function collapsedSelection(rootId?: string): TreeSelection {
  return { rootId, expanded: new Set() };
}

function mentionTerm(item: ChainNode) {
  return (item.terms.find(s => s.length >= 2 && !/^[A-Z]-\d+/.test(s)) ?? item.label).trim();
}

function visibleNodes(nodes: ChainNode[], expanded: Set<string>): ChainNode[] {
  return nodes.flatMap(node => [node, ...(expanded.has(node.id) ? visibleNodes(node.children, expanded) : [])]);
}

export type AtlasKnowledgeOpenInput = {
  names: string[];
  title: string;
  chemical?: Chemical;
  document?: EvidenceDocument;
  confirmedIds?: string[];
  projectId?: string;
};

export default function ChainAtlasWorkspace({
  project,
  onOpenKnowledge,
  onSearchText,
}: {
  project: SourceRecord | null;
  onSearchText: (scope: MentionScope) => void;
  onOpenKnowledge: (input: AtlasKnowledgeOpenInput) => void;
}) {
  const { t } = useI18n();
  const [track, setTrack] = useState<ChainTrack>("source");
  const [selections, setSelections] = useState<Record<ChainTrack, TreeSelection>>(() => ({
    source: collapsedSelection(),
    applications: collapsedSelection(),
  }));
  const [query, setQuery] = useState("");
  const [resultPage, setResultPage] = useState(0);
  const searchTerm = normalizeAtlasSearch(useDeferredValue(query));
  const updatingResults = searchTerm !== normalizeAtlasSearch(query);
  const [scope, setScope] = useState<"library" | "project">(
    () => localStorage.getItem("sag:atlas:scope") === "library" ? "library" : "project"
  );
  const projectId = scope === "project" && !project?.archivedAt ? project?.id : undefined;
  const [retry, setRetry] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  const atlas = chainAtlas[track];
  const selection = selections[track];
  const root = atlas.roots.find(item => item.id === selection.rootId);
  const branches = useMemo(() => atlas.entries.filter(node => node.children.length), [atlas]);

  const results = useMemo(() => {
    if (!searchTerm) return [];
    return atlas.entries.filter(item => item.searchText.includes(searchTerm));
  }, [atlas, searchTerm]);
  const nodes = useMemo(
    () => {
      if (searchTerm) return results.slice(resultPage * RESULT_LIMIT, (resultPage + 1) * RESULT_LIMIT);
      return root ? [root, ...visibleNodes(root.children, selection.expanded)] : visibleNodes(atlas.roots, selection.expanded);
    },
    [searchTerm, results, resultPage, root, atlas.roots, selection.expanded],
  );
  const trackTerms = useMemo(() => atlas.entries.flatMap(atlasKeys), [atlas]);
  const terms = useMemo(
    // Visible terms first. Background batches let collapsed sectors expose their child knowledge.
    () => [...new Set([...nodes.flatMap(atlasKeys), ...trackTerms])],
    [nodes, trackTerms],
  );
  const cache = useRef({ projectId, terms: new Map<string, ChainAtlasEntityMatch[]>() });
  const [lookup, setLookup] = useState<{
    projectId?: string;
    terms: Map<string, ChainAtlasEntityMatch[]>;
    error?: boolean;
  }>({ projectId, terms: new Map() });

  useEffect(() => {
    if (cache.current.projectId !== projectId) cache.current = { projectId, terms: new Map() };
    const found = cache.current.terms;
    const pending = terms.filter(term => !found.has(term));
    if (!pending.length) {
      setLookup(previous => previous.projectId === projectId && !previous.error && previous.terms.size === found.size
        ? previous : { projectId, terms: new Map(found) });
      return;
    }
    const controller = new AbortController();
    async function resolveMatches() {
      // Keep first paint small. Warm the rest in bounded batches.
      for (let offset = 0; offset < pending.length;) {
        const requested = pending.slice(offset, offset + (offset ? MATCH_BATCH_SIZE : FIRST_BATCH_SIZE));
        const result = await api.matchChainAtlasEntities(requested, projectId, controller.signal);
        if (controller.signal.aborted) return;
        for (const term of requested) found.set(term, []);
        for (const match of result.matches) found.get(match.term)?.push(match);
        // Update the first rows promptly and batch subsequent updates when the whole tree is open.
        offset += requested.length;
        if (offset < pending.length && (offset - FIRST_BATCH_SIZE) % (4 * MATCH_BATCH_SIZE) === 0) {
          setLookup({ projectId, terms: new Map(found) });
        }
      }
      if (!controller.signal.aborted) setLookup({ projectId, terms: new Map(found) });
    }
    resolveMatches().catch(() => {
      if (!controller.signal.aborted) setLookup({ projectId, terms: new Map(found), error: true });
    });
    return () => controller.abort();
  }, [projectId, retry, terms]);

  const failed = lookup.projectId === projectId && lookup.error;

  function updateSelection(updater: (current: TreeSelection) => TreeSelection) {
    setSelections(current => ({ ...current, [track]: updater(current[track]) }));
  }

  function chooseTrack(value: ChainTrack) {
    setTrack(value);
    setQuery("");
    content.current?.scrollTo(0, 0);
  }

  function chooseRoot(item: ChainNode) {
    setQuery("");
    updateSelection(() => collapsedSelection(item.id));
    content.current?.scrollTo(0, 0);
  }

  function toggleNode(item: ChainNode) {
    updateSelection(current => {
      const expanded = new Set(current.expanded);
      if (expanded.has(item.id)) expanded.delete(item.id);
      else expanded.add(item.id);
      return { ...current, expanded, focusedId: item.id };
    });
  }

  function locate(item: ChainNode) {
    const parents = item.parents;
    const targetRoot = parents[0] ?? item;
    updateSelection(() => ({
      rootId: targetRoot.id,
      expanded: new Set(parents.map(parent => parent.id)),
      focusedId: item.id === targetRoot.id ? undefined : item.id,
    }));
    setQuery("");
  }

  useEffect(() => {
    if (query || searchTerm || !selection.focusedId) return;
    content.current?.querySelector(`[data-chain-node="${selection.focusedId}"] > .chain-atlas-row`)
      ?.scrollIntoView({ block: "nearest" });
  }, [query, searchTerm, selection.focusedId, track, selection.expanded]);

  function setAllExpanded(open: boolean) {
    updateSelection(() => open
      ? { expanded: new Set(branches.map(item => item.id)) }
      : collapsedSelection());
    content.current?.scrollTo(0, 0);
  }

  const index = useMemo(() => atlasTargetIndex(atlas.entries,
    lookup.projectId === projectId ? lookup.terms : new Map()), [atlas, lookup, projectId]);
  const [browse, setBrowse] = useState<{ item: ChainNode; tab: ReferenceTab } | null>(null);
  const [pathsFor, setPathsFor] = useState<string | null>(null);
  const directHits = useMemo(() => browse ? index.direct.get(browse.item.id) ?? [] : [], [index, browse]);
  const lowerHits = useMemo(() => browse ? [...(index.below.get(browse.item.id)?.values() ?? [])] : [], [index, browse]);
  const complete = lookup.projectId === projectId && terms.every(key => lookup.terms.has(key));
  useEffect(() => { setBrowse(null); }, [projectId, track]);

  function jump({ track: destination, node }: AtlasLocation) {
    setBrowse(null);
    setPathsFor(null);
    chooseTrack(destination);
    setSelections(current => ({ ...current, [destination]: {
      rootId: (node.parents[0] ?? node).id,
      expanded: new Set([...node.parents, node].map(n => n.id)),
      focusedId: node.parents.length ? node.id : undefined,
    } }));
  }

  function openTarget(target: AtlasTarget, document?: EvidenceDocument) {
    setBrowse(null);
    onOpenKnowledge({ names: target.names, chemical: target.chemical, title: target.title, projectId, document,
      confirmedIds: target.literal ? [...target.entityIds] : undefined });
  }

  function renderMatchAction(item: ChainNode, showPaths = false) {
    const matches = index.direct.get(item.id) ?? [];
    const children = index.below.get(item.id)?.size ?? 0;
    const single = matches.length === 1 && (item.chemical ||
      normalizeAtlasSearch(item.label) === normalizeAtlasSearch(matches[0].title));
    const ready = lookup.projectId === projectId && atlasKeys(item).every(term => lookup.terms.has(term));
    if (!ready && !failed) return <span className="atlas-secondary">{t("查询中…", "Checking…")}</span>;
    const locations = showPaths && single ? topicPaths(matches[0].title).length : 0;
    return (
      <div className="atlas-actions">
        {locations > 1 && <button type="button" className="atlas-path-link" aria-haspopup="dialog"
          onClick={() => setPathsFor(matches[0].title)}>
          <Waypoints size={13} /> {t(locations + " 条路径", locations + " paths")}
        </button>}
        {single ? <button type="button" className="atlas-pill chain-atlas-match"
          title={t(`已匹配实体「${matches[0].matched}」`, `Matched entity: ${matches[0].matched}`)}
          onClick={() => openTarget(matches[0])}
          aria-label={`${t("查看知识", "View knowledge")} ${item.label}`}>
          <Database size={13} /><span>{t("查看知识", "View knowledge")}</span><ArrowUpRight size={15} />
        </button> : null}
        {!single && matches.length > 0 ? (
          <button type="button" className="atlas-pill chain-atlas-topics" aria-haspopup="dialog"
            aria-label={t(`${item.label}，分项知识 ${matches.length} 项`, `${item.label}, ${matches.length} topics`)}
            title={t(`查看「${item.label}」的分项知识`, `Browse topics of ${item.label}`)} onClick={() => setBrowse({ item, tab: "topics" })}>
            <Layers size={14} aria-hidden="true" />
            <span>{t("分项知识", "Topics")}</span>
            <span className="atlas-topic-count">{matches.length}</span>
            <ArrowUpRight size={15} aria-hidden="true" />
          </button>
        ) : null}
        {children > 0 ? (
          <button type="button" className="atlas-pill chain-atlas-subtopics" aria-haspopup="dialog"
            aria-label={t(`${item.label}，下级知识 ${children} 项`, `${item.label}, ${children} subtopics`)}
            title={t(`查看「${item.label}」的下级知识`, `Browse subtopics of ${item.label}`)}
            onClick={() => setBrowse({ item, tab: "subtopics" })}>
            <ListTree size={14} aria-hidden="true" />
            <span>{t("下级知识", "Subtopics")}</span>
            <span className="atlas-topic-count">{children}</span>
            <ArrowUpRight size={15} aria-hidden="true" />
          </button>
        ) : !matches.length && !complete && item.children.length > 0 && !failed ? (
          <span className="atlas-secondary">{t("查询中…", "Checking…")}</span>
        ) : null}
        <button type="button" className="atlas-pill chain-atlas-mentions" aria-haspopup="dialog"
          aria-label={t("查看原文 " + item.label, "Source text for " + item.label)}
          onClick={() => onSearchText({ term: single ? matches[0].title : mentionTerm(item),
            names: single ? matches[0].names : item.terms, projectId })}>
          <FileSearch size={14} aria-hidden="true" />{t("查看原文", "Source text")}
        </button>
      </div>
    );
  }

  function renderNode(item: ChainNode, searchResult: boolean) {

    const branch = item.children.length > 0;
    const open = selection.expanded.has(item.id);
    const relation = item.relation ? chainRelations[item.relation] : undefined;
    const rowContent = (
      <>
        <span className="chain-atlas-disclosure" aria-hidden="true">
          {searchResult ? <ArrowDownRight size={16} /> : branch
            ? open ? <ChevronDown size={16} /> : <ChevronRight size={16} />
            : <Circle size={7} className="chain-atlas-leaf-icon" />}
        </span>
        <span className="chain-atlas-node-body">
          {searchResult && item.parents.length > 0 ? (
            <span className="chain-atlas-breadcrumb">{item.parents.map(parent => parent.label).join(" / ")}</span>
          ) : null}
          <span className="chain-atlas-node-title">
            {item.code ? <code>{item.code}</code> : null}
            <span className="chain-atlas-node-label">{item.label}</span>
            {relation ? <span className="chain-atlas-relation" data-relation={item.relation}>{t(...relation)}</span> : null}
          </span>
          {item.chemical ? (
            <span className="chain-atlas-chemical">
              <span>{item.chemical.english}</span>
              {item.chemical.cas ? <code title="CAS">CAS {item.chemical.cas}</code> : null}
            </span>
          ) : null}
        </span>
        {branch && !searchResult ? (
          <span className="chain-atlas-branch-count">{item.children.length} {t("分支", "branches")}</span>
        ) : null}
      </>
    );
    return (
      <li key={item.id} data-chain-node={item.id} className="chain-atlas-node">
        <div className="chain-atlas-row" data-focused={selection.focusedId === item.id} data-branch={branch} data-root={item.parents.length === 0}>
          {searchResult || branch ? (
            <button className="chain-atlas-row-main" type="button"
              aria-expanded={searchResult ? undefined : open}
              aria-label={searchResult ? `${t("定位", "Locate")} ${item.label}` : undefined}
              onClick={() => searchResult ? locate(item) : toggleNode(item)}>
              {rowContent}
            </button>
          ) : <span className="chain-atlas-row-main">{rowContent}</span>}
          {renderMatchAction(item, searchResult)}
        </div>
        {!searchResult && open && branch ? (
          <ul className="chain-atlas-children">{item.children.map(child => renderNode(child, false))}</ul>
        ) : null}
      </li>
    );
  }

  return (
    <section className="chain-atlas" aria-labelledby="chain-atlas-title">
      {pathsFor !== null && <DirectoryPaths title={pathsFor} jump={jump} close={() => setPathsFor(null)} />}
      {browse ? <AtlasReferences key={browse.item.id} item={browse.item} projectId={projectId}
        initial={browse.tab} jump={jump} matches={directHits} childrenHits={lowerHits}
        failed={Boolean(failed)} complete={complete}
        onClose={() => setBrowse(null)} onOpen={openTarget} onSearchText={onSearchText} /> : null}
      <header className="chain-atlas-header">
        <div>
          <h1 id="chain-atlas-title">{t("产业链图谱", "Supply chain atlas")}</h1>
          <p>{track === "source" ? t("从一次原料追踪生产路径", "Trace production from primary materials") :
            t("沿行业分类查看化学品应用", "Explore chemical uses by industry")}</p>
        </div>
        <div className="chain-atlas-tabs" aria-label={t("图谱路线", "Atlas tracks")}>
          <button type="button" aria-pressed={track === "source"} onClick={() => chooseTrack("source")}>
            <ListTree size={17} /> {t("来源路径", "Source pathways")}
          </button>
          <button type="button" aria-pressed={track === "applications"} onClick={() => chooseTrack("applications")}>
            <Factory size={17} /> {t("应用去向", "Industry applications")}
          </button>
        </div>
      </header>

      <div className="chain-atlas-layout">
        <nav className="chain-atlas-index" aria-label={t("图谱目录", "Atlas index")}>
          <div className="chain-atlas-index-heading">
            <span>{track === "source" ? t("一次原料", "Primary materials") : t("行业门类", "Industry sectors")}</span>
          </div>
          <ul>
            {atlas.roots.map(item => (
              <li key={item.id}>
                <button type="button" aria-current={!searchTerm && root?.id === item.id ? "true" : undefined}
                  onClick={() => chooseRoot(item)}>
                  <code>{item.code}</code>
                  <span>{item.label}</span>
                  <ChevronRight size={14} />
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="chain-atlas-content">
          <div className="chain-atlas-toolbar">
            <div className="chain-atlas-search">
              <Search size={16} aria-hidden="true" />
              <input value={query} type="search" aria-label={t("搜索图谱节点", "Search atlas nodes")}
                placeholder={t("搜名称、CAS、编码，或按回车查原文", "Names, CAS, codes or Enter for text")}
                maxLength={120}
                onKeyDown={e => {
                  if (!e.nativeEvent.isComposing && e.key === "Enter" && query.trim()) {
                    e.preventDefault();
                    onSearchText({ term: query.trim(), projectId });
                  }
                }}
                onChange={event => { setQuery(event.target.value); setResultPage(0); content.current?.scrollTo(0, 0); }} />
              {query ? <button type="button" onClick={() => { setQuery(""); }}
                aria-label={t("清空搜索", "Clear search")}><X size={15} /></button> : null}
            </div>
            <button type="button" className="atlas-pill chain-atlas-mentions" aria-haspopup="dialog"
              disabled={!query.trim()} onClick={() => onSearchText({ term: query.trim(), projectId })}>
              <FileSearch size={15} />{t("查原文", "Search text")}
            </button>
            <label className="chain-atlas-scope">
              <Database size={15} aria-hidden="true" />
              <select aria-label={t("实体查询范围", "Entity lookup scope")}
                value={projectId ? "project" : "library"}
                onChange={event => { const next = event.target.value === "project" ? "project" : "library";
                  setScope(next);
                  localStorage.setItem("sag:atlas:scope", next); }}>
                <option value="library">{t("全部知识库", "Entire library")}</option>
                {project && !project.archivedAt ? <option value="project">{t("当前项目", "Current project")} · {project.name}</option> : null}
              </select>
            </label>
          </div>

          <div className="chain-atlas-scroll" ref={content} aria-busy={updatingResults} inert={updatingResults}>
            <div className="atlas-coverage" role="status">
              {failed ? t("部分匹配未完成", "Lookup incomplete") : complete ?
                t(`共 ${atlas.entries.length} 个节点 · ${index.direct.size} 个命中名称或分项 · ${[...index.below.keys()].filter(k => !index.direct.has(k)).length} 个仅下级有知识`,
                  `${atlas.entries.length} nodes · ${index.direct.size} named matches · ${[...index.below.keys()].filter(k => !index.direct.has(k)).length} with subtopics only`)
                : t("正在核对实体与下级分类…", "Checking entities and subtopics…")}
            </div>
            <div className="chain-atlas-section-heading">
              <div>
                {root && !searchTerm ? <code>{root.code}</code> : null}
                <h2>{searchTerm ? t("搜索结果", "Search results") : root?.label
                  ?? (track === "source" ? t("全部来源", "All sources") : t("全部行业", "All industries"))}</h2>
                <span>{searchTerm
                  ? t(`${results.length} 个节点`, `${results.length} nodes`)
                  : t(`${root ? root.size - 1 : atlas.entries.length} 个节点`,
                    `${root ? root.size - 1 : atlas.entries.length} nodes`)}</span>
              </div>
              <div className="chain-atlas-section-actions">
                {searchTerm && results.length > RESULT_LIMIT && <>
                  <button disabled={!resultPage} onClick={() => { setResultPage(n => n - 1); content.current?.scrollTo(0, 0); }}>
                    {t("上一批", "Previous")}</button>
                  <span>{resultPage + 1} / {Math.ceil(results.length / RESULT_LIMIT)}</span>
                  <button disabled={(resultPage + 1) * RESULT_LIMIT >= results.length}
                    onClick={() => { setResultPage(n => n + 1); content.current?.scrollTo(0, 0); }}>{t("下一批", "Next")}</button>
                </>}
                {root && !searchTerm ? renderMatchAction(root) : null}
                {!searchTerm ? (
                  <>
                    <button type="button" onClick={() => setAllExpanded(true)}
                      disabled={!root && selection.expanded.size === branches.length}>
                      {t("全部展开", "Expand all")}
                    </button>
                    <button type="button" onClick={() => setAllExpanded(false)}
                      disabled={!root && selection.expanded.size === 0}>
                      {t("全部收起", "Collapse all")}
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            {failed ? (
              <p className="chain-atlas-status" role="status">
                {t("知识库查询失败", "Library lookup failed")}
                <button type="button" onClick={() => { setLookup(current => ({ ...current, error: false })); setRetry(value => value + 1); }}>{t("重试", "Retry")}</button>
              </p>
            ) : null}

            {searchTerm && !results.length ? (
              <div className="chain-atlas-empty">
                <BookOpen size={25} />
                <p>{t("当前路线未找到匹配节点。按回车可直接搜索事件和切片。", "No matching nodes. Press Enter to search events and chunks.")}</p>
              </div>
            ) : (
              <ul className={searchTerm ? "chain-atlas-results" : "chain-atlas-tree"}>
                {(searchTerm ? nodes : root?.children ?? atlas.roots).map(item => renderNode(item, Boolean(searchTerm)))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function AtlasReferences(props: {
  item: ChainNode; projectId?: string; matches: AtlasTarget[]; childrenHits: AtlasTarget[];
  initial: ReferenceTab; jump: (loc: AtlasLocation) => void; failed: boolean;
  complete: boolean; onClose: () => void; onOpen: (hit: AtlasTarget, document?: EvidenceDocument) => void;
  onSearchText: (scope: MentionScope) => void;
}) {
  const { item, projectId, matches, childrenHits } = props;
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState(props.initial);
  const close = props.onClose;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={dialog} className="atlas-references" aria-labelledby="atlas-reference-title"
    onCancel={close} onClick={e => { if (e.target === dialog.current) close(); }}>
    <div className="flex max-h-[78vh] flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-base font-semibold" id="atlas-reference-title">{item.label}</h2>
        <button type="button" aria-label={t("关闭", "Close")} onClick={close}><X size={18} /></button>
      </div>
      <div className="atlas-explorer-tabs">
        {matches.length > 0 && <button aria-pressed={tab === "topics"} onClick={() => setTab("topics")}>
          {t("分项知识", "Topics")} · {matches.length}
        </button>}
        {childrenHits.length > 0 && <button aria-pressed={tab === "subtopics"} onClick={() => setTab("subtopics")}>
          {t("下级知识", "Subtopics")} · {childrenHits.length}
        </button>}
        <button className="inline-flex items-center gap-1" aria-haspopup="dialog"
          onClick={() => props.onSearchText({ term: mentionTerm(item), names: item.terms, projectId })}>
          <FileSearch size={14} />{t("查看原文", "Source text")}
        </button>
      </div>
      <div className="min-h-0 overflow-y-auto pr-1" key={tab}>
        <AtlasTopics targets={tab === "topics" ? matches : childrenHits} projectId={projectId}
          complete={props.complete} failed={props.failed} jump={props.jump} onOpen={props.onOpen}
          onSearchText={props.onSearchText} />
      </div>
    </div>
  </dialog>;
}
