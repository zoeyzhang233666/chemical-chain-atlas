import {Entry} from "./Library";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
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
  ListTree,
  Search,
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
import type { AtlasMention, ChainAtlasEntityMatch, SourceRecord } from "../types";
import { AtlasTopics, TopicPaths } from "./AtlasExplorer";
import { TextLookup, TextResults } from "./MentionDialog";
import { type AtlasLocation } from "../lib/atlas-paths";
import type { EvidenceDocument } from "../lib/atlas-evidence";
import "./chain-atlas.css";

type ReferenceTab = "knowledge" | "topics" | "subtopics" | "original";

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

// The overview shows two levels. Only the large S-01 subtree starts collapsed.
function initialDirectory(track: ChainTrack, root?: ChainNode): TreeSelection {
  const { entries, roots } = chainAtlas[track];
  if (root && track === "source" && root === roots[0]) return collapsedSelection(root.id);
  const nodes = !root && track === "source" ? roots : entries;
  const visible = nodes.filter(item => item.children.length && (!root || (item.parents[0] ?? item).id === root.id));
  return { rootId: root?.id, expanded: new Set(visible.map(item => item.id)) };
}

// A fully open directory has thousands of entries. Reserve the measured heights
// of off-screen blocks so the scroll thumb stays stable as rows are recycled.
function DirectoryBlock({items, pinned, render}: {
  items: ChainNode[]; pinned: boolean; render: (node: ChainNode) => ReactNode;
}) {
  const box = useRef<HTMLLIElement>(null);
  const [inView, show] = useState(false);
  const height = useRef(0);
  const [focused, focus] = useState(false);
  useEffect(() => {
    const el = box.current!;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting && el.firstChild) height.current = el.offsetHeight;
      show(entry.isIntersecting);
    }, {root: el.closest(".chain-atlas-scroll"), rootMargin: "750px 0px"});
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const visible = pinned || inView || focused;
  return <li ref={box} role="presentation"
    onFocus={() => focus(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) focus(false); }}
    style={visible ? undefined : {height: height.current || 46 * items.length - 4}}>
    {visible && <ul className="chain-atlas-tree">{items.map(render)}</ul>}
  </li>;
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

interface Actions {
  renderKnowledge: (input: AtlasKnowledgeOpenInput) => ReactNode;
  onMention: (hit: AtlasMention) => void;
  drawer: ReactNode;
  closeDrawer: () => void;
}

export default function ChainAtlasWorkspace({ project, ...actions }: Actions & { project: SourceRecord | null }) {
  const { t } = useI18n();
  const [track, setTrack] = useState<ChainTrack>("source");
  const [selections, setSelections] = useState<Record<ChainTrack, TreeSelection>>(() => ({
    source: initialDirectory("source"),
    applications: initialDirectory("applications"),
  }));
  const [query, setQuery] = useState("");
  const [resultPage, setResultPage] = useState(0);
  const [submitted, setSubmitted] = useState(0);
  const searchTerm = normalizeAtlasSearch(query);
  const [scope, setScope] = useState<"library" | "project">(
    () => localStorage.getItem("sag:atlas:scope") === "library" ? "library" : "project"
  );
  const projectId = scope === "project" && !project?.archivedAt ? project?.id : undefined;
  const [retry, setRetry] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  const atlas = chainAtlas[track];
  const selection = selections[track];
  const root = atlas.roots.find(item => item.id === selection.rootId);
  const branches = useMemo(() => atlas.entries.filter(node => node.children.length &&
    (!root || (node.parents[0] ?? node).id === root.id) && node !== root), [atlas, root]);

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
    updateSelection(() => initialDirectory(track, item));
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
      ? { rootId: root?.id, expanded: new Set([...(root ? [root.id] : []), ...branches.map(item => item.id)]) }
      : collapsedSelection(root?.id));
    content.current?.scrollTo(0, 0);
  }

  const index = useMemo(() => atlasTargetIndex(atlas.entries,
    lookup.projectId === projectId ? lookup.terms : new Map()), [atlas, lookup, projectId]);
  const [browse, setBrowse] = useState<{ item: ChainNode } | null>(null);
  const directHits = useMemo(() => browse ? index.direct.get(browse.item.id) ?? [] : [], [index, browse]);
  const lowerHits = useMemo(() => browse ? [...(index.below.get(browse.item.id)?.values() ?? [])] : [], [index, browse]);
  const complete = lookup.projectId === projectId && terms.every(key => lookup.terms.has(key));
  useEffect(() => { setBrowse(null); }, [projectId, track]);

  function jump({ track: destination, node }: AtlasLocation) {
    setBrowse(null);
    chooseTrack(destination);
    setSelections(current => ({ ...current, [destination]: {
      rootId: (node.parents[0] ?? node).id,
      expanded: new Set([...node.parents, node].map(n => n.id)),
      focusedId: node.parents.length ? node.id : undefined,
    } }));
  }

  function renderMatchAction(item: ChainNode) {
    const matches = index.direct.get(item.id) ?? [];
    const children = index.below.get(item.id)?.size;
    const ready = lookup.projectId === projectId && atlasKeys(item).every(term => lookup.terms.has(term));
    if (!ready && !failed) return <div className="atlas-actions"><Entry chain nodeKey={(track==='source'?'s':'a')+item.id} term={item.chemical?.name||item.label} projectId={projectId}/><span className="atlas-secondary">{t("查询中…", "Checking…")}</span></div>;
    return <div className="atlas-actions">
      <Entry chain nodeKey={(track==='source'?'s':'a')+item.id} term={item.chemical?.name||item.label} projectId={projectId}/>
      <button type="button" className="atlas-pill chain-atlas-match" aria-haspopup="dialog"
        data-direct={matches.length || undefined} data-subtopics={children || undefined}
        aria-label={t("查看知识 ", "View knowledge ") + item.label}
        onClick={() => { actions.closeDrawer(); setBrowse({ item }); }}>
        <BookOpen size={14} aria-hidden />{t("查看知识", "View knowledge")}
      </button>
    </div>;
  }

  const windowed = !searchTerm && nodes.length > 320;
  const rows = root && !searchTerm ? nodes.slice(1) : nodes;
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
      <li key={item.id} data-chain-node={item.id} className="chain-atlas-node"
        style={windowed ? {marginInlineStart: 28 * Math.max(0, item.parents.length - Number(!!root))} : undefined}>
        <div className="chain-atlas-row" data-focused={selection.focusedId === item.id} data-branch={branch} data-root={item.parents.length === 0}>
          {searchResult || branch ? (
            <button className="chain-atlas-row-main" type="button"
              aria-expanded={searchResult ? undefined : open}
              aria-label={searchResult ? `${t("定位", "Locate")} ${item.label}` : undefined}
              onClick={() => searchResult ? locate(item) : toggleNode(item)}>
              {rowContent}
            </button>
          ) : <button type="button" className="chain-atlas-row-main" onClick={() =>
            window.dispatchEvent(new CustomEvent('atlas-library',{detail:{view:'chain',term:item.chemical?.name||item.label,
              nodeKey:(track==='source'?'s':'a')+item.id,projectId}}))}>{rowContent}</button>}
          {renderMatchAction(item)}
        </div>
        {!windowed && !searchResult && open && branch ? (
          <ul className="chain-atlas-children">{item.children.map(child => renderNode(child, false))}</ul>
        ) : null}
      </li>
    );
  }

  const directory = (
          <div className="chain-atlas-scroll" ref={content}>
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
                      disabled={branches.every(item => selection.expanded.has(item.id))}>
                      {t("全部展开", "Expand all")}
                    </button>
                    <button type="button" onClick={() => setAllExpanded(false)}
                      disabled={!branches.some(item => selection.expanded.has(item.id))}>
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
                <p>{t("当前路线未找到匹配节点，可切换至事件或原文切片。", "No matching nodes. Try events or source chunks.")}</p>
              </div>
            ) : (
              <ul className={searchTerm ? "chain-atlas-results" : "chain-atlas-tree"}>
                {windowed ? Array.from({length: Math.ceil(rows.length / 32)}, (_, i) => {
                  const items = rows.slice(i * 32, (i + 1) * 32);
                  return <DirectoryBlock key={items[0].id} items={items} render={item => renderNode(item, false)}
                    pinned={!i || items.some(item => item.id === selection.focusedId)} />;
                }) : (searchTerm ? nodes : root?.children ?? atlas.roots).map(item => renderNode(item, Boolean(searchTerm)))}
              </ul>
            )}
          </div>
  );

  return (
    <section className="chain-atlas" aria-labelledby="chain-atlas-title">
      {browse ? <AtlasReferences track={track} key={browse.item.id} item={browse.item} projectId={projectId}
        jump={jump} matches={directHits} childrenHits={lowerHits} {...actions}
        failed={Boolean(failed)} complete={complete} onClose={() => setBrowse(null)} /> : actions.drawer}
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
                placeholder={t("搜名称、CAS、编码或原文", "Names, CAS, codes or source text")}
                maxLength={120}
                onKeyDown={e => {
                  if (!e.nativeEvent.isComposing && e.key === "Enter" && query.trim()) {
                    e.preventDefault();
                    setSubmitted(n => n + 1);
                  }
                }}
                onChange={event => { setSubmitted(0); setQuery(event.target.value); setResultPage(0); content.current?.scrollTo(0, 0); }} />
              {query ? <button type="button" onClick={() => { setQuery(""); }}
                aria-label={t("清空搜索", "Clear search")}><X size={15} /></button> : null}
            </div>
            <label className="chain-atlas-scope">
              <Database size={15} aria-hidden="true" />
              <select aria-label={t("检索范围", "Search scope")}
                value={projectId ? "project" : "library"}
                onChange={event => { const next = event.target.value === "project" ? "project" : "library";
                  setScope(next);
                  localStorage.setItem("sag:atlas:scope", next); }}>
                <option value="library">{t("全部知识库", "Entire library")}</option>
                {project && !project.archivedAt ? <option value="project">{t("当前项目", "Current project")} · {project.name}</option> : null}
              </select>
            </label>
          </div>

          {query.trim() ? <div className="mention-layout atlas-search-results">
            <TextResults key={JSON.stringify([query.trim(), projectId, submitted, track])} term={query.trim()}
              projectId={projectId} directory={{ count: searchTerm ? results.length : 0, content: directory }}
              delay={submitted ? 0 : 320} textFirst={Boolean(submitted)} onOpen={actions.onMention} />
          </div> : directory}
        </div>
      </div>
    </section>
  );
}

type Selection = { hit: AtlasTarget; document?: EvidenceDocument };

function AtlasReferences(props: Actions & {
  track: ChainTrack;
  item: ChainNode; projectId?: string; matches: AtlasTarget[]; childrenHits: AtlasTarget[];
  jump: (loc: AtlasLocation) => void; failed: boolean; complete: boolean; onClose: () => void;
}) {
  const { item, projectId, matches, childrenHits,track } = props;
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [child, setChild] = useState<Selection>();
  const main = matches.find(hit => item.chemical || normalizeAtlasSearch(item.label) === normalizeAtlasSearch(hit.title));
  const topics = useMemo(() => matches.filter(hit => hit !== main), [matches, main]);
  const [chosen, setChosen] = useState<ReferenceTab>();
  const tab = chosen ?? (main ? "knowledge" : topics.length ? "topics" : childrenHits.length ? "subtopics" : "original");
  const [childTab, setChildTab] = useState<ReferenceTab>("knowledge");
  const [visited, setVisited] = useState<Set<ReferenceTab>>(() => new Set([tab]));
  const [childOriginal, setChildOriginal] = useState(false);
  function close() { props.closeDrawer(); props.onClose(); }
  function back() {
    if (props.drawer) props.closeDrawer();
    else if (child) setChild(undefined);
    else close();
  }
  function open(hit: AtlasTarget, document?: EvidenceDocument) {
    setChild({ hit, document }); setChildTab("knowledge"); setChildOriginal(false);
  }
  function select(next: ReferenceTab) {
    if (child) {
      setChildTab(next);
      if (next === "original") setChildOriginal(true);
    } else {
      setVisited(current => new Set([...current, tab, next]));
      setChosen(next);
    }
  }
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function knowledge(hit: AtlasTarget, document?: EvidenceDocument) {
    return props.renderKnowledge({ names: hit.names, chemical: hit.chemical, title: hit.title, projectId, document,
      confirmedIds: hit.literal ? [...hit.entityIds] : undefined });
  }
  function original(hit?: AtlasTarget, document?: EvidenceDocument) {
    return <div className="mention-layout atlas-original">
      <TextLookup scope={{ term: hit?.title ?? mentionTerm(item), names: hit?.names ?? item.terms, projectId, document }}
        onOpen={props.onMention} />
    </div>;
  }
  const current = child ? childTab : tab;
  function option(id: ReferenceTab, label: string, count?: number) {
    return <button type="button" data-tab={id} aria-pressed={current === id} onClick={() => select(id)}>
      {id === "original" && <FileSearch size={14} />}{label}{count ? " · " + count : ""}
    </button>;
  }
  const listProps = { projectId, complete: props.complete, failed: props.failed, jump: props.jump, onOpen: open };
  const title = child?.hit.title ?? main?.title ?? item.label;
  return <dialog ref={dialog} className="atlas-references" aria-labelledby="atlas-reference-title"
    onCancel={e => { e.preventDefault(); back(); }} onClick={e => { if (e.target === dialog.current) back(); }}>
    <div className="atlas-reference-body">
      <div className="flex items-center justify-between gap-3">
        {child && <button type="button" className="shrink-0 text-xs text-primary" onClick={back}>{t("‹ 返回列表", "‹ Back to list")}</button>}
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold" id="atlas-reference-title" title={title}>{title}</h2>
        <Entry term={title}/><Entry chain nodeKey={(track==='source'?'s':'a')+item.id} term={item.chemical?.name||item.label} projectId={projectId}/>
        <button type="button" aria-label={t("关闭", "Close")} onClick={close}><X size={18} /></button>
      </div>
      {child?.document && <small className="truncate text-muted-foreground">{child.document.title}</small>}
      <div className="atlas-explorer-tabs">
        {(child || main) && option("knowledge", t("本级知识", "Knowledge"))}
        {!child && topics.length > 0 && option("topics", t("分项知识", "Topics"), topics.length)}
        {!child && childrenHits.length > 0 && option("subtopics", t("下级知识", "Subtopics"), childrenHits.length)}
        {option("original", t("查看原文", "Source text"))}
      </div>
      {main && (visited.has("knowledge") || tab === "knowledge") && <div className="atlas-pane" hidden={!!child || tab !== "knowledge"}>
        <TopicPaths title={main.title} jump={props.jump} />
        {knowledge(main)}
      </div>}
      {(visited.has("topics") || tab === "topics") && <div className="atlas-pane" hidden={!!child || tab !== "topics"}>
        <AtlasTopics {...listProps} targets={topics} />
      </div>}
      {(visited.has("subtopics") || tab === "subtopics") && <div className="atlas-pane" hidden={!!child || tab !== "subtopics"}>
        <AtlasTopics {...listProps} targets={childrenHits} />
      </div>}
      {(visited.has("original") || tab === "original") && <div className="atlas-pane" hidden={!!child || tab !== "original"}>{original(main)}</div>}
      {child && <div className="atlas-pane" hidden={childTab !== "knowledge"}>{knowledge(child.hit, child.document)}</div>}
      {child && childOriginal && <div className="atlas-pane" hidden={childTab !== "original"}>{original(child.hit, child.document)}</div>}
    </div>
    {props.drawer}
  </dialog>;
}
