import {TransferHost, VectorSettings, canTransfer, useIndexEnabled, startTransfer, openVectors} from './components/ProjectTransfer';
import {ArrowRightLeft} from 'lucide-react';
import {ModelSettings} from "./components/Panorama";
import {Entry,LibraryHost,Shelf} from "./components/Library";
import {BookOpen} from "lucide-react";
import type { AtlasKnowledgeOpenInput } from "./components/ChainAtlasWorkspace";
import { MentionDialog, TextResults, Highlight } from "./components/MentionDialog";
import {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  Building2,
  Check,
  Copy,
  Database,
  Download,
  ChevronLeft,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  ListTree,
  Loader2,
  MoreHorizontal,
  Network,
  Pencil,
  Plug,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { api } from "./lib/api";
import {
  EVENT_CATEGORY_DEFAULT_VISIBLE,
  buildEventCategoryOptions,
  filterEventsByCategories,
  normalizeEventCategory,
} from "./lib/event-category";
import {
  chemicalIdentityTerms,
  resolveEntityChemical,
  type Chemical,
} from "./lib/chain-atlas";
import {
  pickPrimaryKnowledgeEntity,
  type KnowledgeEntityRecord,
} from "./lib/chemical-knowledge";
import { cn, formatDate, shortId } from "./lib/utils";
import type {
  ChunkRecord,
  DocumentRecord,
  EntityDetailRecord,
  EntityRecord,
  EventDetailRecord,
  EventRecord,
  McpToolCallRecord,
  ManualImportFormat,
  MentionScope,
  AtlasMention,
  ModelCallLogRecord,
  ProjectGraphRecord,
  ProjectGraphEventFilter,
  ProjectGraphSuggestionRecord,
  ProjectStatsRecord,
  PublicMcpSettings,
  SearchResult,
  SourceRecord,
  UploadJobRecord,
} from "./types";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { Card, CardContent, CardHeader } from "./components/ui/card";
import { Input } from "./components/ui/input";
import { Textarea } from "./components/ui/textarea";
import { loadProjectGraph3D, ProjectGraphFlow } from "./components/ProjectGraphFlow";
import { RichTextFragment } from "./components/RichText";
import {
  ThemeToggleButton,
  ThemeSettingsCard,
} from "./components/ThemeControls";
import {
  I18nProvider,
  useI18n,
  useLanguageController,
  type LanguagePreference,
  type SupportedLanguage,
} from "./i18n";

const ChainAtlasWorkspace = lazy(() => import("./components/ChainAtlasWorkspace"));

type DatabaseView = "atlas" | "documents" | "graph" | "books";
type WorkspaceTab = DatabaseView | "mcp";
type WorkspaceView = WorkspaceTab | "settings";
type ResultView = "overview" | "chunks" | "events" | "entities" | "search";
type ExportSplitMode = "none" | "documents" | "size";
type ExportProfile = "simple" | "full";
type KnowledgeAssetEntityScope = "document" | "project";
type KnowledgeAssetEntityExportFormat = "csv" | "markdown" | "json";
type AnswerCitation = {
  rawContent?: string | null;
  index: number;
  chunkId: string;
  sourceId: string;
  documentId?: string;
  heading?: string;
  content: string;
  rank?: number;
  score?: number;
  query?: string;
  document?: DocumentRecord | null;
};

type ChunkDrawerDetail = {
  citation: AnswerCitation;
  events: Array<EventRecord & { entities: EntityRecord[] }>;
  entities: EntityRecord[];
};
type DetailDrawer =
  | { type: "event"; detail: EventDetailRecord }
  | {
      type: "entity";
      detail: EntityDetailRecord;
      sameNameDetails?: EntityDetailRecord[];
      chemical?: Chemical;
      aggregateMode?: boolean;
    }
  | { type: "citation"; citation: AnswerCitation }
  | { type: "chunk"; detail: ChunkDrawerDetail }
  | { type: "pending"; kind: "event" | "entity"; title: string; request: AbortController; error?: string }
  | null;
type ActiveDetailDrawer = Exclude<DetailDrawer, null>;
type LoadedDetailDrawer = Exclude<ActiveDetailDrawer, { type: "pending" }>;
type GraphFocus = {
  key: string;
  query: string;
  chunkIds: string[];
  eventIds: string[];
  entityIds: string[];
  entityName?: string;
  primaryEntityId?: string;
};
type GraphEntityScope = {
  id: string;
  label: string;
  returnPage: number;
  eventFilter: ProjectGraphEventFilter;
};
type ProjectGraphRequestInput = {
  chunkIds?: string[];
  eventIds?: string[];
  entityIds?: string[];
  entityName?: string;
  query?: string;
  eventFilter?: ProjectGraphEventFilter;
  page?: number;
  limit?: number;
};

const LEFT_RAIL_WIDTH_STORAGE_KEY = "sag:left-rail-width:v1";
const DOC_RAIL_WIDTH_STORAGE_KEY = "sag:doc-rail-width:v1";
const AI_IMPORT_PROMPT_STORAGE_KEY = "sag:ai-import-prompts:v1";
const DOC_RAIL_MIN_WIDTH = 240;
const DOC_RAIL_MAX_WIDTH = 680;
const LEFT_RAIL_COLLAPSED_STORAGE_KEY = "sag:left-rail-collapsed:v1";
const RAW_LOG_DETAIL_CHAR_LIMIT = 120_000;
const SAFE_JSON_MAX_DEPTH = 6;
const SAFE_JSON_MAX_STRING_LENGTH = 6000;
const SAFE_JSON_MAX_ARRAY_ITEMS = 50;
const SAFE_JSON_MAX_OBJECT_KEYS = 80;
const SAFE_JSON_NUMERIC_ARRAY_PREVIEW_ITEMS = 16;
const DOCUMENT_RESULT_PAGE_SIZE = 10;
const GRAPH_EVENT_PAGE_SIZE = 48;
const LOADING_PROJECT_GRAPH: ProjectGraphRecord = {
  chunks: [], entities: [], events: [], edges: [], chunkEventEdges: [],
};
const ALL_GRAPH_EVENT_TYPES: ProjectGraphEventFilter = { mode: "exclude", categories: [] };
const LEFT_RAIL_MIN_WIDTH = 224;
const LEFT_RAIL_MAX_WIDTH = 420;
const LEFT_RAIL_COLLAPSED_WIDTH = 72;

export default function App() {
  const i18n = useLanguageController();
  return (
    <I18nProvider value={i18n}>
      <AppShell />
    </I18nProvider>
  );
}

function AppShell() {
  const {
    preference: languagePreference,
    setPreference: setLanguagePreference,
    t,
  } = useI18n();
  const [projects, setProjects] = useState<SourceRecord[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [projectStats, setProjectStats] = useState<ProjectStatsRecord | null>(
    null,
  );
  const [projectGraph, setProjectGraph] = useState<ProjectGraphRecord | null>(
    null,
  );
  const [graphFocus, setGraphFocus] = useState<GraphFocus | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [selectedDocumentId, setSelectedDocumentId] = useState("");
  const selectedDocument = documents.find(d => d.id === selectedDocumentId && d.sourceId === selectedProjectId) ?? null;
  const [documentStats, setDocumentStats] = useState<ProjectStatsRecord | null>(null);
  const [documentRevision, setDocumentRevision] = useState(0);
  const [isDocumentLoading, setIsDocumentLoading] = useState(false);
  const [assetScope, setAssetScope] = useState<KnowledgeAssetEntityScope>("document");
  const [deletion, setDeletion] = useState("");
  const [atlasRevision, setAtlasRevision] = useState(0);
  const deleting = useRef(false);
  const currentProject = useRef(selectedProjectId);
  currentProject.current = selectedProjectId;
  const archivedVisible = useRef(false);
  const graphController = useRef<AbortController | null>(null);
  const projectWorkspaceLoadSeqRef = useRef(0);
  const projectGraphLoadSeqRef = useRef(0);
  const projectGraphLoadKeyRef = useRef("");
  const [entities, setEntities] = useState<EntityRecord[]>([]);
  const [projectEntities, setProjectEntities] = useState<EntityRecord[]>([]);
  const [projectEntityStatus, setProjectEntityStatus] = useState<"idle" | "loading" | "loaded">("idle");
  const [projectGraphStatus, setProjectGraphStatus] = useState<
    "idle" | "loading" | "loaded" | "error"
  >("idle");
  const [mcpSettings, setMcpSettings] = useState<PublicMcpSettings | null>(
    null,
  );
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>("atlas");
  const knowledgeAssetsVisible = workspaceView === "documents";
  const lastDatabaseView = useRef<DatabaseView>("atlas");
  const [graphEventFilter, setGraphEventFilter] = useState(ALL_GRAPH_EVENT_TYPES);
  const [graphEntityScope, setGraphEntityScope] = useState<GraphEntityScope | null>(null);
  const activeGraphEventFilter = graphEntityScope?.eventFilter ?? graphEventFilter;
  const [graphEventPage, setGraphEventPage] = useState(1);
  const [resultView, setResultView] = useState<ResultView>("overview");
  const [drawer, setDrawer] = useState<DetailDrawer>(null);
  const [textSearch, setTextSearch] = useState<{
    scope: MentionScope;
  } | null>(null);
  const [drawerHistory, setDrawerHistory] = useState<LoadedDetailDrawer[]>([]);
  const drawerRequest = useRef<AbortController | null>(null);
  const [showArchivedProjects, setShowArchivedProjects] = useState(false);
  const [showArchivedDocuments, setShowArchivedDocuments] = useState(false);
  archivedVisible.current = showArchivedDocuments;
  const [newProjectName, setNewProjectName] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [uploadJobs, setUploadJobs] = useState<UploadJobRecord[]>([]);
  const [isUploadQueueExpanded, setIsUploadQueueExpanded] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [leftRailWidth, setLeftRailWidth] = useState(() =>
    loadStoredNumber(
      LEFT_RAIL_WIDTH_STORAGE_KEY,
      280,
      LEFT_RAIL_MIN_WIDTH,
      LEFT_RAIL_MAX_WIDTH,
    ),
  );
  const [isLeftRailCollapsed, setIsLeftRailCollapsed] = useState(() =>
    loadStoredBoolean(LEFT_RAIL_COLLAPSED_STORAGE_KEY, false),
  );
  const refreshedUploadJobsRef = useRef<Set<string>>(new Set());

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );

  const visibleDocuments = useMemo(
    () =>
      documents.filter(
        (document) => document.sourceId === selectedProjectId && (showArchivedDocuments || !document.archivedAt),
      ),
    [documents, showArchivedDocuments, selectedProjectId],
  );

  const hasActiveUploads = useMemo(
    () =>
      uploadJobs.some(
        (job) => job.status === "QUEUED" || job.status === "RUNNING",
      ),
    [uploadJobs],
  );

  useEffect(() => {
    if (hasActiveUploads) {
      setIsUploadQueueExpanded(true);
      return;
    }
    if (uploadJobs.length > 0) {
      setIsUploadQueueExpanded(false);
    }
  }, [hasActiveUploads, uploadJobs.length]);

  // 绿色「已保存 / 成功」提示横条几秒后自动消失（#10）
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // 红色错误横条停留稍久一点后自动消失（#10）
  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(""), 7000);
    return () => window.clearTimeout(timer);
  }, [error]);

  useEffect(() => {
    setProjectStats(null);
    setGraphFocus(null);
    setGraphEventFilter(ALL_GRAPH_EVENT_TYPES);
    setGraphEntityScope(null);
    setGraphEventPage(1);
    setSearchQuery("");
  }, [selectedProjectId]);

  useEffect(() => {
    window.localStorage.setItem(
      LEFT_RAIL_WIDTH_STORAGE_KEY,
      String(leftRailWidth),
    );
  }, [leftRailWidth]);

  useEffect(() => {
    window.localStorage.setItem(
      LEFT_RAIL_COLLAPSED_STORAGE_KEY,
      String(isLeftRailCollapsed),
    );
  }, [isLeftRailCollapsed]);

  useEffect(() => {
    void loadProjects();
  }, [showArchivedProjects]);

  useEffect(() => {
    if (!selectedProjectId) {
      graphController.current?.abort();
      projectWorkspaceLoadSeqRef.current += 1;
      projectGraphLoadSeqRef.current += 1;
      projectGraphLoadKeyRef.current = "";
      setDocuments([]);
      setSelectedDocumentId("");

      setProjectStats(null);
      setProjectGraph(null);
      setProjectEntities([]);
      setProjectEntityStatus("idle");
      setProjectGraphStatus("idle");
      return;
    }
    void loadProjectWorkspace(selectedProjectId);
  }, [selectedProjectId, showArchivedDocuments]);

  // The overview needs only counts. Load a single detail tab if it is visible.
  useEffect(() => {
    setEntities([]);
    setDocumentStats(null);
    setIsDocumentLoading(false);
    if (!selectedDocument || !knowledgeAssetsVisible || (resultView !== "overview" && resultView !== "entities") ||
        (resultView !== "overview" && assetScope === "project")) return;
    const { id } = selectedDocument;
    const controller = new AbortController();
    const { signal } = controller;
    setIsDocumentLoading(true);
    async function load() {
      if (resultView === "overview") {
        const { stats } = await api.getDocumentStats(id, signal);
        if (!signal.aborted) setDocumentStats(stats);
      } else if (resultView === "entities") {
        const { entities } = await api.listEntities(id, signal);
        if (!signal.aborted) setEntities(entities);
      }
    }
    void load().catch(err => {
      if (!signal.aborted) setError(getErrorMessage(err));
    }).finally(() => {
      if (!signal.aborted) setIsDocumentLoading(false);
    });
    return () => controller.abort();
  }, [selectedDocument, knowledgeAssetsVisible, assetScope, resultView, documentRevision]);

  useEffect(() => {
    (window as AtlasDesktopWindow).atlasDesktop?.setWriting?.(Boolean(deletion) || hasActiveUploads);
  }, [Boolean(deletion), hasActiveUploads]);

  useEffect(() => {
    if (!knowledgeAssetsVisible || !selectedProjectId || deletion) return;
    let active = true;
    setProjectStats(null);
    void api.getProjectStats(selectedProjectId).then(({ stats }) => {
      if (active) setProjectStats(stats);
    }, (err) => {
      if (active) setError(getErrorMessage(err));
    });
    return () => { active = false; };
  }, [knowledgeAssetsVisible, selectedProjectId, documents, Boolean(deletion)]);

  useEffect(() => {
    if (!selectedProjectId) return;
    const preloadOverview = workspaceView === "atlas"
      && projectGraphStatus === "idle"
      && !graphFocus && !graphEntityScope && graphEventPage === 1
      && activeGraphEventFilter === ALL_GRAPH_EVENT_TYPES;
    if (workspaceView !== "graph" && !preloadOverview) return;
    void ensureProjectGraphLoaded();
  }, [workspaceView, selectedProjectId, graphFocus, graphEntityScope, activeGraphEventFilter, graphEventPage, projectGraphStatus]);

  useEffect(() => {
    if (!selectedProjectId) return;
    const loadRenderer = () => {
      void loadProjectGraph3D(workspaceView === "atlas").catch(() => { /* The graph shows a 2D fallback if the module fails. */ });
    };
    if (workspaceView === "graph") {
      loadRenderer();
    } else if (workspaceView === "atlas" && typeof window.requestIdleCallback === "function") {
      const idle = window.requestIdleCallback(loadRenderer);
      return () => window.cancelIdleCallback(idle);
    }
  }, [workspaceView, selectedProjectId]);

  useEffect(() => {
    const activeJobs = uploadJobs.filter(
      (job) => job.status === "QUEUED" || job.status === "RUNNING",
    );
    if (activeJobs.length === 0) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      void pollUploadJobs(activeJobs.map((job) => job.id));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [uploadJobs]);

  useEffect(() => {
    if (workspaceView !== "mcp" || mcpSettings) return;
    void api.getMcpSettings().then(({ settings }) => setMcpSettings(settings))
      .catch((err) => setError(getErrorMessage(err)));
  }, [workspaceView, mcpSettings]);

  async function loadProjects() {
    try {
      const response = await api.listProjects(showArchivedProjects);
      setProjects(response.projects);
      setSelectedProjectId((current) =>
        response.projects.some((project) => project.id === current)
          ? current
          : response.projects.find((project) => !project.archivedAt)?.id ?? "",
      );
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  async function loadProjectWorkspace(projectId: string, includeArchived = archivedVisible.current) {
    const loadSeq = projectWorkspaceLoadSeqRef.current + 1;
    projectWorkspaceLoadSeqRef.current = loadSeq;
    graphController.current?.abort();
    projectGraphLoadSeqRef.current += 1;
    projectGraphLoadKeyRef.current = "";
    try {
      setError("");
      setProjectGraph(null);
      setProjectEntities([]);
      setProjectEntityStatus("idle");
      setProjectGraphStatus("idle");
      const { documents: loadedDocuments } = await api.listDocuments(projectId, includeArchived);
      if (projectWorkspaceLoadSeqRef.current !== loadSeq) return;
      setDocuments(loadedDocuments);


      setSelectedDocumentId(current =>
        loadedDocuments.some(item => item.id === current) ? current : loadedDocuments[0]?.id ?? "");
    } catch (err) {
      if (projectWorkspaceLoadSeqRef.current === loadSeq) {
        setDocuments([]);
        setSelectedDocumentId("");
        setError(getErrorMessage(err));
      }
    }
  }

  async function ensureProjectGraphLoaded(force = false) {
    const projectId = selectedProjectId;
    if (!projectId) return;
    const input = {
      ...(graphEntityScope ? { entityIds: [graphEntityScope.id] } : buildProjectGraphRequestInput(graphFocus)),
      eventFilter: activeGraphEventFilter,
      page: graphEventPage,
      limit: GRAPH_EVENT_PAGE_SIZE,
    };
    const loadKey = buildProjectGraphLoadKey(projectId, input);
    if (
      !force &&
      projectGraphLoadKeyRef.current === loadKey &&
      projectGraphStatus !== "idle"
    ) {
      return;
    }
    const loadSeq = projectGraphLoadSeqRef.current + 1;
    projectGraphLoadSeqRef.current = loadSeq;
    projectGraphLoadKeyRef.current = loadKey;
    try {
      setProjectGraphStatus("loading");
      graphController.current?.abort();
      graphController.current = new AbortController();
      const response = await api.getProjectGraph(projectId, input, graphController.current.signal);
      if (projectGraphLoadSeqRef.current !== loadSeq) return;
      setProjectGraph(response.graph);
      setProjectGraphStatus("loaded");
    } catch (err) {
      if (projectGraphLoadSeqRef.current !== loadSeq) return;
      setProjectGraphStatus("error");
      setError(getErrorMessage(err));
    }
  }

  function changeGraphEventFilter(filter: ProjectGraphEventFilter) {
    if (graphEntityScope) {
      setGraphEntityScope({ ...graphEntityScope, eventFilter: filter });
    } else {
      setGraphEventFilter(filter);
    }
    setGraphEventPage(1);
  }

  function showGraphEntityEvents(id: string, label: string) {
    void openEntityDetail(id, {
      aggregate: false, eventLimit: GRAPH_EVENT_PAGE_SIZE, title: label, focusGraph: false,
    });
    if (graphEntityScope?.id !== id) {
      startTransition(() => {
        setGraphEntityScope({
          id, label, eventFilter: ALL_GRAPH_EVENT_TYPES,
          returnPage: graphEntityScope?.returnPage ?? graphEventPage,
        });
        setGraphEventPage(1);
      });
    }
  }

  function returnFromGraphEntityEvents() {
    setGraphEventPage(graphEntityScope?.returnPage ?? 1);
    setGraphEntityScope(null);
  }

  function searchProjectGraph(query: string) {
    setGraphEventFilter(ALL_GRAPH_EVENT_TYPES);
    setGraphEntityScope(null);
    setGraphEventPage(1);
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      setGraphFocus(null);
      return;
    }
    const key = `graph-query:${trimmedQuery}`;
    setGraphFocus((current) => {
      if (current?.key === key) return current;
      return {
        key,
        query: trimmedQuery,
        chunkIds: [],
        eventIds: [],
        entityIds: [],
      };
    });
  }

  const pendingChartQuery = useRef<string | null>(null);
  useEffect(() => {
    function openInGraph(event: Event) {
      const { term, projectId } = (event as CustomEvent<{term:string;projectId?:string}>).detail;
      if (!term?.trim()) return;
      const id = projects.find(p => p.id === projectId)?.id || selectedProjectId || projects[0]?.id;
      if (!id) { window.alert("请先选择已导入 SAG 数据的项目"); return; }
      window.dispatchEvent(new Event("atlas-close-library"));
      dismissTextSearch();
      if (selectedProjectId !== id) {
        pendingChartQuery.current = term;
        setSelectedProjectId(id);
      } else searchProjectGraph(term);
      showWorkspaceTab("graph");
    }
    window.addEventListener("atlas-open-graph", openInGraph);
    return () => window.removeEventListener("atlas-open-graph", openInGraph);
  }, [projects, selectedProjectId]);
  useEffect(() => {
    const term = pendingChartQuery.current;
    if (term) { pendingChartQuery.current = null; searchProjectGraph(term); }
  }, [selectedProjectId]);

  const requestProjectGraphSuggestions = useCallback(
    async (query: string, signal: AbortSignal) => {
      const projectId = selectedProjectId;
      if (!projectId || !query.trim()) return [];
      const response = await api.getProjectGraphSuggestions(
        projectId,
        { query, limit: 10 },
        signal,
      );
      return response.suggestions;
    },
    [selectedProjectId],
  );

  async function ensureProjectEntitiesLoaded(force = false) {
    const projectId = selectedProjectId;
    if (!projectId || (!force && projectEntityStatus !== "idle")) return;
    const seq = projectWorkspaceLoadSeqRef.current;
    setProjectEntityStatus("loading");
    try {
      const response = await api.listProjectEntities(projectId);
      if (seq !== projectWorkspaceLoadSeqRef.current) return;
      setProjectEntities(response.entities);
      setProjectEntityStatus("loaded");
    } catch (err) {
      if (seq !== projectWorkspaceLoadSeqRef.current) return;
      setProjectEntities([]);
      setProjectEntityStatus("idle");
      setError(getErrorMessage(err));
    }
  }

  async function refreshKnowledgeWorkspace(documentId = selectedDocumentId) {
    const projectId = selectedProjectId;
    try {
      if (projectId) {
        if (knowledgeAssetsVisible) setProjectStats((await api.getProjectStats(projectId)).stats);

        if (projectEntityStatus === "loaded") await ensureProjectEntitiesLoaded(true);
        if (projectGraphStatus === "loaded" || workspaceView === "graph") {
          await ensureProjectGraphLoaded(true);
        }
      }
      if (documentId) {
        setDocumentRevision(value => value + 1);
      }
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  async function pollUploadJobs(jobIds: string[]) {
    try {
      const responses = await Promise.all(
        jobIds.map((jobId) => api.getUploadJob(jobId)),
      );
      const latestJobs = responses.map((response) => response.job);
      setUploadJobs((current) =>
        current.map(
          (job) => latestJobs.find((latest) => latest.id === job.id) ?? job,
        ),
      );
      const completedJobs = latestJobs.filter(
        (job) => (job.status === "COMPLETED" || job.status === "FAILED") &&
          job.documentId,
      );
      const fresh = completedJobs.filter(job => !refreshedUploadJobsRef.current.has(job.id));
      if (fresh.length) {
        fresh.forEach(job => refreshedUploadJobsRef.current.add(job.id));
        setAtlasRevision(n => n + 1);
        const projectId = currentProject.current;
        const local = fresh.filter(job => job.sourceId === projectId);
        if (!local.length || !projectId) return;
        const target = local.find(job => job.status === "COMPLETED");
        if (target?.documentId) {
          setSelectedDocumentId(target.documentId);
          setResultView("overview");
        }
        await loadProjectWorkspace(projectId);
      }
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  function startLeftRailResize(event: ReactPointerEvent) {
    if (isLeftRailCollapsed) return;
    startPanelResize(event, {
      startWidth: leftRailWidth,
      minWidth: LEFT_RAIL_MIN_WIDTH,
      maxWidth: LEFT_RAIL_MAX_WIDTH,
      getWidth: (startWidth, deltaX) => startWidth + deltaX,
      onResize: setLeftRailWidth,
    });
  }

  async function createProject() {
    const name = newProjectName.trim();
    if (!name) return false;
    try {
      setError("");
      const response = await api.createProject({ name });
      setNewProjectName("");
      await loadProjects();
      setSelectedProjectId(response.project.id);
      showWorkspaceTab("atlas");
      return true;
    } catch (err) {
      setError(getErrorMessage(err));
      return false;
    }
  }

  async function renameProject(project: SourceRecord, name: string) {
    const nextName = name.trim();
    if (!nextName || nextName === project.name) return false;
    setError("");
    try {
      await api.updateProject(project.id, { name: nextName });
      await loadProjects();
      return true;
    } catch (err) {
      setError(getErrorMessage(err));
      return false;
    }
  }

  async function archiveOrRestoreProject(project: SourceRecord) {
    const confirmText = project.archivedAt
      ? t(`恢复项目「${project.name}」？`, `Restore project "${project.name}"?`)
      : t(
          `归档项目「${project.name}」？`,
          `Archive project "${project.name}"?`,
        );
    if (!window.confirm(confirmText)) return;
    try {
      if (project.archivedAt) {
        await api.restoreProject(project.id);
      } else {
        await api.archiveProject(project.id);
      }
      await loadProjects();
      if (!project.archivedAt && selectedProjectId === project.id) {
        setSelectedProjectId("");
      }
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  async function permanentlyDeleteProject(project: SourceRecord) {
    const confirmed = window.confirm(
      t(
        `永久删除项目「${project.name}」？\n\n这会级联删除该项目下的文档、切片、事件、实体和相关关系，且不可恢复。`,
        `Permanently delete project "${project.name}"?\n\nThis will cascade delete documents, chunks, events, entities, and relations under this project. This action cannot be undone.`,
      ),
    );
    if (!confirmed) {
      setError("");
      return;
    }
    try {
      setError("");
      await api.deleteProject(project.id);
      await loadProjects();
      if (selectedProjectId === project.id) {
        setSelectedProjectId("");
      }
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  async function renameDocument(document: DocumentRecord, title: string) {
    const { document: updated } = await api.updateDocument(document.id, { title });
    setDocuments(current => current.map(item => item.id === updated.id ? { ...item, ...updated } : item));

  }

  async function archiveOrRestoreDocument(document: DocumentRecord) {
    const confirmText = document.archivedAt
      ? t(
          `恢复文档「${document.title}」？`,
          `Restore document "${document.title}"?`,
        )
      : t(
          `归档文档「${document.title}」？`,
          `Archive document "${document.title}"?`,
        );
    if (!window.confirm(confirmText)) return;
    try {
      if (document.archivedAt) {
        await api.restoreDocument(document.id);
      } else {
        await api.archiveDocument(document.id);
      }
      setAtlasRevision(n => n + 1);
      if (currentProject.current === document.sourceId) await loadProjectWorkspace(document.sourceId);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  async function permanentlyDeleteDocuments(items: DocumentRecord[]) {
    const projectId = selectedProjectId;
    if (!items.length || deleting.current || !projectId ||
        items.some(item => item.sourceId !== projectId || item.status === "PROCESSING")) return;
    const names = items.slice(0, 8).map(item => "• " + item.title).join("\n") + (items.length > 8 ? "\n…" : "");
    if (!window.confirm(t(
      `从「${selectedProject?.name}」永久删除 ${items.length} 份文档？\n\n${names}\n\n将一并删除相关切片、事件和独有实体。其他项目中的副本不受影响。无法撤销。`,
      `Permanently delete ${items.length} document(s) in "${selectedProject?.name}"?\n\n${names}\n\nChunks, events and unshared entities will be deleted. Copies in other projects are unaffected. This cannot be undone.`
    ))) return;
    deleting.current = true;
    setError("");
    setNotice("");
    let completed = 0;
    let failure = "";
    try {
      // One request per transaction. Stop on the first unknown result; never retry a destructive write.
      for (const item of items) {
        setDeletion(t(`正在删除 ${completed + 1}/${items.length} · ${item.title}`, `Deleting ${completed + 1}/${items.length} · ${item.title}`));
        try {
          const result = await api.deleteDocument(item.id);
          if (!result?.deleted) throw new Error(t("未收到删除确认", "Deletion not confirmed"));
          completed++;
          setDocuments(list => list.filter(d => d.id !== item.id));
        } catch (err) {
          failure = `${item.title} · ${getErrorMessage(err)}`;
          break;
        }
      }
      setAtlasRevision(n => n + 1);
      if (currentProject.current === projectId) await loadProjectWorkspace(projectId, archivedVisible.current);
      if (failure) {
        setError(t(`已确认删除 ${completed}/${items.length} 份，已停止。请核对列表后重试。 ${failure}`,
          `Confirmed ${completed}/${items.length}. Stopped. Check the list before retrying. ${failure}`));
      } else {
        setNotice(t(`已从「${selectedProject?.name}」永久删除 ${completed} 份文档`, `Deleted ${completed} document(s) from "${selectedProject?.name}"`));
      }
    } finally {
      deleting.current = false;
      setDeletion("");
    }
  }

  async function handleStructuredImport(input: {
    title?: string;
    fileName?: string;
    format: ManualImportFormat;
    appendToDocumentId?: string;
    content: string;
  }) {
    if (!selectedProjectId) {
      throw new Error(
        t("请先创建或选择项目。", "Create or select a project first."),
      );
    }
    setError("");
    try {
      const response = await api.createStructuredImportJob({
        sourceId: selectedProjectId,
        ...input,
      });
      refreshedUploadJobsRef.current.delete(response.job.id);
      setUploadJobs(current => [response.job, ...current].filter((job, index) =>
        index < 20 || job.status === "QUEUED" || job.status === "RUNNING"));
      setIsUploadQueueExpanded(true);
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      throw err;
    }
  }

  async function handleStructuredImportFile(input: {
    title?: string;
    fileName: string;
    format: ManualImportFormat;
    appendToDocumentId?: string;
    file: File;
  }) {
    if (!selectedProjectId) {
      throw new Error(
        t("请先创建或选择项目。", "Create or select a project first."),
      );
    }
    setError("");
    try {
      const response = await api.createStructuredImportFileJob({
        sourceId: selectedProjectId,
        ...input,
      });
      refreshedUploadJobsRef.current.delete(response.job.id);
      setUploadJobs(current => [response.job, ...current].filter((job, index) =>
        index < 20 || job.status === "QUEUED" || job.status === "RUNNING"));
      setIsUploadQueueExpanded(true);
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      throw err;
    }
  }

  async function exportProject(
    format: "csv" | "json",
    profile: ExportProfile = "simple",
    split: ExportSplitMode = "none",
    maxBytes?: number,
  ) {
    if (!selectedProjectId) return;
    try {
      setError("");
      if (split === "none") {
        await api.downloadProjectExport(selectedProjectId, format, profile);
      } else {
        await api.downloadProjectExportFiles(selectedProjectId, {
          format,
          profile,
          split,
          maxBytes,
        });
      }
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  function rememberCurrentDrawerForBackNavigation(currentDrawer: DetailDrawer) {
    if (!currentDrawer || currentDrawer.type === "pending") return;
    setDrawerHistory((history) => [...history, currentDrawer].slice(-20));
  }

  const closeDetailDrawer = useCallback(() => {
    drawerRequest.current?.abort();
    drawerRequest.current = null;
    setDrawer(null);
    setDrawerHistory((history) => history.length ? [] : history);
  }, []);

  function showTextSearch(scope: MentionScope) {
    setTextSearch({ scope });
    closeDetailDrawer();
  }

  function dismissTextSearch() {
    closeDetailDrawer();
    setTextSearch(null);
  }

  function goBackDetailDrawer() {
    drawerRequest.current?.abort();
    setDrawerHistory((history) => {
      const previousDrawer = history.at(-1);
      if (!previousDrawer) return history;
      setDrawer(previousDrawer);
      return history.slice(0, -1);
    });
  }

  function beginDrawerLoad(kind: "event" | "entity", title: string, pushHistory?: boolean) {
    drawerRequest.current?.abort();
    const request = new AbortController();
    drawerRequest.current = request;
    if (pushHistory) rememberCurrentDrawerForBackNavigation(drawer);
    else setDrawerHistory([]);
    setDrawer({ type: "pending", kind, title, request });
    return request;
  }

  function finishDrawerLoad(request: AbortController, result: LoadedDetailDrawer) {
    if (request.signal.aborted) return;
    startTransition(() => {
      setDrawer((current) => current?.type === "pending" && current.request === request ? result : current);
    });
  }

  function failDrawerLoad(request: AbortController, err: unknown) {
    if (request.signal.aborted) return;
    setDrawer((current) => current?.type === "pending" && current.request === request
      ? { ...current, error: getErrorMessage(err) } : current);
  }

  function focusGraphDrawerNode(nodeId: string, signal?: AbortSignal) {
    if (workspaceView !== "graph") return;
    window.requestAnimationFrame(() => {
      if (signal?.aborted) return;
      window.dispatchEvent(
        new CustomEvent("sag:graph-focus-node", { detail: { nodeId } }),
      );
    });
  }

  async function openEventDetail(
    eventId: string,
    options?: { pushHistory?: boolean },
  ) {
    const title = projectGraph?.events.find(({ id }) => id === eventId)?.title
      ?? t("事件详情", "Event details");
    const request = beginDrawerLoad("event", title, options?.pushHistory);
    try {
      const detail = await api.getEvent(eventId, request.signal);
      if (request.signal.aborted) return;
      finishDrawerLoad(request, { type: "event", detail });
      focusGraphDrawerNode(eventId, request.signal);
    } catch (err) {
      failDrawerLoad(request, err);
    }
  }

  async function openEntityDetail(
    entityId: string,
    options?: {
      pushHistory?: boolean;
      matchCurrentProject?: boolean;
      aggregate?: boolean;
      eventLimit?: number;
      title?: string;
      focusGraph?: boolean;
    },
  ) {
    const title = options?.title ?? projectGraph?.entities.find(({ id }) => id === entityId)?.name
      ?? t("实体详情", "Entity details");
    const request = beginDrawerLoad("entity", title, options?.pushHistory);
    try {
      const detail = await api.getEntity(entityId, options?.eventLimit, request.signal);
      if (request.signal.aborted) return;
      const chemical = resolveEntityChemical(detail.entity);
      const shouldAggregate = options?.aggregate !== false && Boolean(chemical);
      let nextDetail = detail;
      let sameNameDetails: EntityDetailRecord[] | undefined;
      if (shouldAggregate && chemical) {
        // Always ask the backend for the full confirmed set — do not rely on
        // whichever entity rows the knowledge-assets UI currently has loaded.
        const bundle = await api.getChemicalKnowledgeBundle({
          terms: chemicalIdentityTerms(chemical),
          cas: chemical.cas,
          chemicalName: chemical.name,
          projectId:
            options?.matchCurrentProject === false
              ? undefined
              : selectedProject?.id,
        }, request.signal);
        if (request.signal.aborted) return;
        const primary =
          pickPrimaryKnowledgeEntity(bundle.entities, entityId) ??
          ({
            ...detail.entity,
            eventCount: detail.entity.eventCount,
          } as KnowledgeEntityRecord);
        nextDetail = {
          ...detail,
          entity: {
            ...detail.entity,
            ...primary,
            // Keep this entity's own event count; never overwrite with aggregate totals.
            eventCount: primary.eventCount,
          },
          events: bundle.events,
        };
        sameNameDetails = bundle.entities
          .filter((entity) => entity.id !== primary.id)
          .map((entity) => ({
            entity: {
              ...entity,
              eventCount: entity.eventCount,
            },
            events: [],
          }));
      }
      finishDrawerLoad(request, {
        type: "entity",
        detail: nextDetail,
        sameNameDetails:
          sameNameDetails && sameNameDetails.length > 0
            ? sameNameDetails
            : undefined,
        chemical: chemical || undefined,
        aggregateMode: Boolean(sameNameDetails && sameNameDetails.length > 0),
      });
      if (options?.focusGraph !== false) focusGraphDrawerNode(entityId, request.signal);
    } catch (err) {
      failDrawerLoad(request, err);
    }
  }

  async function openChunkDetail(
    chunkId: string,
    options?: { pushHistory?: boolean },
  ) {
    drawerRequest.current?.abort();
    const previousDrawer = drawer;
    const localChunk = projectGraph?.chunks.find((item) => item.id === chunkId);
    const baseCitation: AnswerCitation = {
      index: localChunk?.rank ?? 0,
      chunkId,
      sourceId: localChunk?.sourceId ?? selectedProject?.id ?? "",
      documentId: localChunk?.documentId ?? undefined,
      heading: localChunk?.heading ?? undefined,
      content: localChunk?.content ?? "",
      rank: localChunk?.rank,
    };
    if (options?.pushHistory) {
      rememberCurrentDrawerForBackNavigation(previousDrawer);
    } else {
      setDrawerHistory([]);
    }
    setDrawer({
      type: "chunk",
      detail: { citation: baseCitation, events: [], entities: [] },
    });

    try {
      const assets = await api.getChunkAssets([chunkId]);
      const chunk = assets.chunks.find((item) => item.id === chunkId);
      const enrichedCitation: AnswerCitation = {
        ...baseCitation,
        sourceId: chunk?.sourceId ?? baseCitation.sourceId,
        documentId: chunk?.documentId ?? baseCitation.documentId,
        heading: chunk?.heading || baseCitation.heading,
        content: chunk?.content || baseCitation.content,
        rawContent: chunk?.rawContent,
        rank: chunk?.rank ?? baseCitation.rank,
        document: chunk?.document ?? baseCitation.document,
      };
      setDrawer((current) =>
        current?.type === "chunk" &&
        current.detail.citation.chunkId === chunkId
          ? {
              type: "chunk",
              detail: {
                citation: enrichedCitation,
                events: assets.events,
                entities: assets.entities,
              },
            }
          : current,
      );
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  async function updateChunkAsset(
    chunkId: string,
    input: {
      heading?: string | null;
      content?: string;
      rawContent?: string | null;
    },
  ) {
    try {
      setError("");
      await api.updateChunk(chunkId, input);
      await refreshKnowledgeWorkspace();
      setNotice(t("切片已保存", "Chunk saved"));
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  async function deleteChunkAsset(chunkId: string) {
    try {
      setError("");
      await api.deleteChunk(chunkId);
      await refreshKnowledgeWorkspace();
      setNotice(t("切片已删除", "Chunk deleted"));
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  async function updateEventAsset(
    eventId: string,
    input: { title?: string; summary?: string; content?: string },
  ) {
    try {
      setError("");
      const response = await api.updateEvent(eventId, input);
      setDrawer((current) =>
        current?.type === "event" && current.detail.event.id === eventId
          ? { type: "event", detail: response.detail }
          : current,
      );
      await refreshKnowledgeWorkspace();
      setNotice(t("事件已保存", "Event saved"));
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  async function deleteEventAsset(eventId: string) {
    try {
      setError("");
      await api.deleteEvent(eventId);
      setDrawer((current) =>
        current?.type === "event" && current.detail.event.id === eventId
          ? null
          : current,
      );
      await refreshKnowledgeWorkspace();
      setNotice(t("事件已删除", "Event deleted"));
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  async function updateEntityAsset(
    entityId: string,
    input: { type?: string; name?: string; description?: string | null },
  ) {
    try {
      setError("");
      const response = await api.updateEntity(entityId, input);
      setDrawer((current) =>
        current?.type === "entity" && current.detail.entity.id === entityId
          ? { type: "entity", detail: response.detail }
          : current,
      );
      await refreshKnowledgeWorkspace();
      setNotice(t("实体已保存", "Entity saved"));
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  async function deleteEntityAsset(entityId: string) {
    try {
      setError("");
      await api.deleteEntity(entityId);
      setDrawer((current) =>
        current?.type === "entity" && current.detail.entity.id === entityId
          ? null
          : current,
      );
      await refreshKnowledgeWorkspace();
      setNotice(t("实体已删除", "Entity deleted"));
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  function showWorkspaceTab(view: WorkspaceTab) {
    if (view !== "mcp") lastDatabaseView.current = view;
    setWorkspaceView(view);
  }

  function toggleUtilityView(view: "mcp" | "settings") {
    setWorkspaceView((current) => current === view ? lastDatabaseView.current : view);
  }

  const drawerPanel = drawer ? (
        <DetailDrawer
          drawer={drawer}
          canGoBack={Boolean(textSearch) || drawerHistory.length > 0}
          onBack={drawerHistory.length ? goBackDetailDrawer : closeDetailDrawer}
          onClose={closeDetailDrawer}
          onOpenChunk={(chunkId) =>
            void openChunkDetail(chunkId, { pushHistory: true })
          }
          onOpenEvent={(eventId) =>
            void openEventDetail(eventId, { pushHistory: true })
          }
          onOpenEntity={(entityId, options) =>
            void openEntityDetail(entityId, {
              pushHistory: true,
              ...options,
            })
          }
        />
      ) : null;

  const leftRailEffectiveWidth = isLeftRailCollapsed
    ? LEFT_RAIL_COLLAPSED_WIDTH
    : leftRailWidth;
  return (
    <div
      className={cn(
        "chem-app-shell grid h-dvh min-h-0 overflow-hidden text-foreground",
      )}
      style={
        {
          "--chem-left-rail-width": `${leftRailEffectiveWidth}px`,
        } as CSSProperties
      }
    >
      <LibraryHost />
      <TransferHost projects={projects} project={selectedProject} onLoad={async(id,archived)=>{
        await loadProjects();
        if(archived)return;
        if(selectedProjectId===id)await loadProjectWorkspace(id);
        else setSelectedProjectId(id);
        showWorkspaceTab('documents');
      }}/>
      <ProjectRail
        projects={projects}
        selectedProjectId={selectedProjectId}
        isSettingsOpen={workspaceView === "settings"}
        isCollapsed={isLeftRailCollapsed}
        showArchived={showArchivedProjects}
        newProjectName={newProjectName}
        onNewProjectNameChange={setNewProjectName}
        onToggleCollapsed={() => setIsLeftRailCollapsed((current) => !current)}
        onResizeStart={startLeftRailResize}
        onCreateProject={createProject}
        onSelectProject={(projectId) => {
          setSelectedProjectId(projectId);
          if (workspaceView === "settings") {
            showWorkspaceTab("atlas");
          }
        }}
        onRenameProject={renameProject}
        onArchiveOrRestoreProject={(project) =>
          void archiveOrRestoreProject(project)
        }
        onDeleteProject={(project) => void permanentlyDeleteProject(project)}
        onToggleArchived={setShowArchivedProjects}
        onOpenSettings={() => toggleUtilityView("settings")}
        onOpenMcp={() => toggleUtilityView("mcp")}
        isMcpOpen={workspaceView === "mcp"}
      />

      <div className="flex min-h-0 min-w-0 flex-col overflow-hidden">
        <header className="chem-topbar flex min-h-[72px] shrink-0 items-center gap-4 border-b border-border px-4 py-2 md:px-6">
          {workspaceView === "settings" ? null : (
            <>
              <div className="hidden min-w-0 flex-1 lg:block">
                <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                  {t(
                    "CHEMCLOUD KNOWLEDGE ENGINE",
                    "CHEMCLOUD KNOWLEDGE ENGINE",
                  )}
                </div>
                <div className="mt-1 flex min-w-0 items-center gap-2 text-sm font-semibold">
                  <Building2 className="h-4 w-4 shrink-0 text-primary" />
                  <span className="truncate">
                    {selectedProject?.name ??
                      t("请选择知识空间", "Select a knowledge space")}
                  </span>
                </div>
              </div>
              <MainWorkspaceTabs
                view={workspaceView}
                onChange={showWorkspaceTab}
              />
              <div className="flex flex-1 items-center justify-end gap-3">
                <div className="chem-system-status hidden xl:inline-flex">
                  <span className="chem-status-dot" />
                  <span>
                    {t(
                      "产业链知识引擎在线",
                      "Industry knowledge engine online",
                    )}
                  </span>
                </div>
                <ThemeToggleButton />
              </div>
            </>
          )}
          {workspaceView === "settings" ? (
            <div className="flex w-full items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                  CHEMCLOUD SYSTEM
                </div>
                <div className="mt-1 text-sm font-semibold">
                  {t("应用设置", "App settings")}
                </div>
              </div>
              <ThemeToggleButton />
            </div>
          ) : null}
        </header>

        {deletion ? (
          <div role="status" className="flex items-center gap-2 border-b border-border bg-primary/10 px-4 py-2 text-sm">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            <span className="truncate">{deletion}</span>
            <span className="ml-auto shrink-0">{t("请保持应用打开", "Keep the app open")}</span>
          </div>
        ) : null}
        {error ? (
          <div className="flex items-start gap-3 border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 md:px-6">
            <span className="min-w-0 flex-1">{error}</span>
            <button
              type="button"
              onClick={() => setError("")}
              aria-label={t("关闭", "Dismiss")}
              className="shrink-0 rounded p-0.5 text-red-500/80 transition hover:bg-red-100 hover:text-red-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : null}
        {notice ? (
          <div className="flex items-start gap-3 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-700 md:px-6">
            <span className="min-w-0 flex-1">{notice}</span>
            <button
              type="button"
              onClick={() => setNotice("")}
              aria-label={t("关闭", "Dismiss")}
              className="shrink-0 rounded p-0.5 text-emerald-500/80 transition hover:bg-emerald-100 hover:text-emerald-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : null}

        <div className="chem-content-grid min-h-0 flex-1">
          <main className="chem-main-workspace flex min-h-0 min-w-0 flex-col overflow-hidden border-r border-border">
            {workspaceView === "settings" ? (
              <section className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
                <SettingsPanel project={selectedProject}
                  languagePreference={languagePreference}
                  onLanguagePreferenceChange={setLanguagePreference}
                  onClose={() => setWorkspaceView(lastDatabaseView.current)}
                />
              </section>
            ) : workspaceView === "books" ? <Shelf/> : workspaceView === "documents" ? (
              <ProjectDocumentsWorkspace
                project={selectedProject}
                documents={visibleDocuments}
                selectedDocumentId={selectedDocumentId}
                selectedDocument={selectedDocument}
                documentStats={documentStats}
                isDocumentLoading={isDocumentLoading}
                entityScope={assetScope}
                onScopeChange={setAssetScope}
                deleting={Boolean(deletion)}
                entities={entities}
                projectEntities={projectEntities}
                projectStats={projectStats}
                isProjectAssetDataLoading={projectEntityStatus === "loading"}
                resultView={resultView}
                showArchivedDocuments={showArchivedDocuments}
                uploadJobs={uploadJobs}
                isUploadQueueExpanded={isUploadQueueExpanded}
                searchQuery={searchQuery}
                revision={documentRevision}
                onImportStructured={handleStructuredImport}
                onImportStructuredFile={handleStructuredImportFile}
                onExportProject={(format, profile, split, maxBytes) =>
                  void exportProject(format, profile, split, maxBytes)
                }
                onToggleUploadQueue={() =>
                  setIsUploadQueueExpanded((current) => !current)
                }
                onSelectDocument={setSelectedDocumentId}
                onRenameDocument={renameDocument}
                onArchiveOrRestoreDocument={(document) =>
                  void archiveOrRestoreDocument(document)
                }
                onDeleteDocuments={items => void permanentlyDeleteDocuments(items)}
                onSetResultView={setResultView}
                onEnsureProjectEntities={() => void ensureProjectEntitiesLoaded()}
                onToggleArchivedDocuments={setShowArchivedDocuments}
                onSearchQueryChange={setSearchQuery}
                onOpenChunk={(chunkId) => void openChunkDetail(chunkId)}
                onOpenEvent={(eventId) => void openEventDetail(eventId)}
                onOpenEntity={(entityId) => void openEntityDetail(entityId)}
                onUpdateChunk={(chunkId, input) =>
                  void updateChunkAsset(chunkId, input)
                }
                onDeleteChunk={(chunkId) => void deleteChunkAsset(chunkId)}
                onUpdateEvent={(eventId, input) =>
                  void updateEventAsset(eventId, input)
                }
                onDeleteEvent={(eventId) => void deleteEventAsset(eventId)}
                onUpdateEntity={(entityId, input) =>
                  void updateEntityAsset(entityId, input)
                }
                onDeleteEntity={(entityId) => void deleteEntityAsset(entityId)}
              />
            ) : workspaceView === "graph" ? (
              <ProjectGraphWorkspace
                project={selectedProject}
                graph={projectGraph}
                focus={graphEntityScope ? null : graphFocus}
                eventFilter={activeGraphEventFilter}
                entityScope={graphEntityScope}
                onEventFilterChange={changeGraphEventFilter}
                onFocusEntity={showGraphEntityEvents}
                onClearSelection={closeDetailDrawer}
                onReturnFromEntity={returnFromGraphEntityEvents}
                onEventPageChange={setGraphEventPage}
                isLoading={projectGraphStatus === "idle" || projectGraphStatus === "loading"}
                onSearch={searchProjectGraph}
                onSearchText={term => showTextSearch({ term, projectId: selectedProjectId })}
                onRequestSuggestions={requestProjectGraphSuggestions}
                onOpenChunk={(chunkId) => void openChunkDetail(chunkId)}
                onOpenEvent={(eventId) => void openEventDetail(eventId)}
                onOpenEntity={(entityId) => void openEntityDetail(entityId)}
              />
            ) : workspaceView === "atlas" ? (
              <Suspense fallback={<p className="p-5 text-sm text-muted-foreground" role="status">{t("正在加载产业链图谱", "Loading the supply chain atlas")}</p>}>
                <ChainAtlasWorkspace
                  key={atlasRevision}
                  project={selectedProject}
                  drawer={drawerPanel} closeDrawer={closeDetailDrawer}
                  onMention={hit => hit.kind === "event" ? void openEventDetail(hit.id) : void openChunkDetail(hit.id)}
                  renderKnowledge={input => <AtlasKnowledgePanel input={input} onEvent={id => void openEventDetail(id)}
                    onEntity={id => void openEntityDetail(id, { aggregate: false })} />}
                />
              </Suspense>
            ) : (
              <ProjectMcpWorkspace settings={mcpSettings} />
            )}
          </main>
        </div>
      </div>

      {textSearch ? <MentionDialog scope={textSearch.scope} onClose={dismissTextSearch}
        onDismissDetail={drawerHistory.length ? goBackDetailDrawer : closeDetailDrawer}
        onOpen={hit => {
          if (hit.kind === "event") void openEventDetail(hit.id);
          else void openChunkDetail(hit.id);
        }}>{drawerPanel}</MentionDialog> : workspaceView === "atlas" ? null : drawerPanel}
    </div>
  );
}

function ProjectRail(props: {
  projects: SourceRecord[];
  selectedProjectId: string;
  isSettingsOpen: boolean;
  isCollapsed: boolean;
  showArchived: boolean;
  newProjectName: string;
  onNewProjectNameChange: (value: string) => void;
  onToggleCollapsed: () => void;
  onResizeStart: (event: ReactPointerEvent) => void;
  onCreateProject: () => Promise<boolean>;
  onSelectProject: (projectId: string) => void;
  onRenameProject: (project: SourceRecord, name: string) => Promise<boolean>;
  onArchiveOrRestoreProject: (project: SourceRecord) => void;
  onDeleteProject: (project: SourceRecord) => void;
  onToggleArchived: (value: boolean) => void;
  onOpenSettings: () => void;
  onOpenMcp: () => void;
  isMcpOpen: boolean;
}) {
  const { t } = useI18n();
  const [openProjectMenuId, setOpenProjectMenuId] = useState<string | null>(
    null,
  );
  const [createProjectDialogOpen, setCreateProjectDialogOpen] = useState(false);
  const [isCreatingProject, setIsCreatingProject] = useState(false);
  const [renameProjectTarget, setRenameProjectTarget] =
    useState<SourceRecord | null>(null);
  const [renameProjectName, setRenameProjectName] = useState("");
  const [isRenamingProject, setIsRenamingProject] = useState(false);
  const canCreateProject =
    props.newProjectName.trim().length > 0 && !isCreatingProject;
  const canRenameProject =
    Boolean(renameProjectTarget) &&
    renameProjectName.trim().length > 0 &&
    renameProjectName.trim() !== renameProjectTarget?.name &&
    !isRenamingProject;

  function openCreateProjectDialog() {
    props.onNewProjectNameChange("");
    setCreateProjectDialogOpen(true);
  }

  function closeCreateProjectDialog() {
    if (isCreatingProject) return;
    props.onNewProjectNameChange("");
    setCreateProjectDialogOpen(false);
  }

  function openRenameProjectDialog(project: SourceRecord) {
    setCreateProjectDialogOpen(false);
    setRenameProjectTarget(project);
    setRenameProjectName(project.name);
  }

  function closeRenameProjectDialog() {
    if (isRenamingProject) return;
    setRenameProjectTarget(null);
    setRenameProjectName("");
  }

  async function submitCreateProject() {
    if (!canCreateProject) return;
    setIsCreatingProject(true);
    try {
      const created = await props.onCreateProject();
      if (created) {
        setCreateProjectDialogOpen(false);
      }
    } finally {
      setIsCreatingProject(false);
    }
  }

  async function submitRenameProject() {
    if (!renameProjectTarget || !canRenameProject) return;
    setIsRenamingProject(true);
    try {
      const renamed = await props.onRenameProject(
        renameProjectTarget,
        renameProjectName,
      );
      if (renamed) {
        setRenameProjectTarget(null);
        setRenameProjectName("");
      }
    } finally {
      setIsRenamingProject(false);
    }
  }

  return (
    <>
      <aside
        className={cn(
          "chem-sidebar relative z-10 flex min-h-0 flex-col overflow-hidden border-r border-border",
          props.isCollapsed && "chem-sidebar-collapsed",
        )}
      >
        {props.isCollapsed ? (
          <div className="chem-sidebar-compact-content flex min-h-0 flex-1 flex-col items-center gap-2 px-2 py-4">
            <img src="/app-icon-thumb.png" alt="" className="h-11 w-11 shrink-0" />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9"
              title={t("展开左侧栏", "Expand sidebar")}
              aria-label={t("展开左侧栏", "Expand sidebar")}
              onClick={props.onToggleCollapsed}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant={props.isSettingsOpen ? "secondary" : "ghost"}
              size="icon"
              className="h-9 w-9"
              title={t("全局设置", "Global settings")}
              aria-label={t("全局设置", "Global settings")}
              onClick={props.onOpenSettings}
            >
              <Settings className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9"
              title={t("新建项目", "New project")}
              aria-label={t("新建项目", "New project")}
              onClick={openCreateProjectDialog}
            >
              <Plus className="h-4 w-4" />
            </Button>
            {canTransfer&&<Button type="button" size="icon" variant="ghost" title="项目迁移" aria-label="项目迁移" onClick={()=>startTransfer()}><ArrowRightLeft size={16}/></Button>}
            <Button
              type="button"
              variant={props.isMcpOpen ? "secondary" : "ghost"}
              size="icon"
              aria-label={t("MCP 接入", "MCP connection")}
              title={t("MCP 接入", "MCP connection")}
              onClick={props.onOpenMcp}
            >
              <Plug className="h-4 w-4" />
            </Button>
            <div className="mt-2 flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto scrollbar-thin">
              {props.projects.map((project) => {
                const selected = project.id === props.selectedProjectId;
                return (
                  <button
                    key={project.id}
                    type="button"
                    className={cn(
                      "flex h-10 w-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-background hover:text-foreground",
                      selected && "bg-background text-primary shadow-sm",
                    )}
                    title={project.name}
                    aria-label={project.name}
                    onClick={() => props.onSelectProject(project.id)}
                  >
                    {selected ? (
                      <FolderOpen className="h-4 w-4" />
                    ) : (
                      <Folder className="h-4 w-4" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        <div className="chem-sidebar-full-content flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="border-b border-border px-3 py-5">
            <div className="flex items-start justify-between gap-1">
              <div className="flex min-w-0 items-center gap-2">
                <img src="/app-icon-thumb.png" alt="" className="h-9 w-9 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13px] font-bold tracking-tight">
                    {t("化工产业链图谱", "Chemical Supply Chain Atlas")}
                  </div>
                  <div className="truncate text-[11px] text-muted-foreground">
                    {t("芯化和云", "ChemCloud")}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  className="chem-sidebar-collapse-button"
                  title={t("收起左侧栏", "Collapse sidebar")}
                  aria-label={t("收起左侧栏", "Collapse sidebar")}
                  onClick={props.onToggleCollapsed}
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <Button
                  variant={props.isSettingsOpen ? "secondary" : "ghost"}
                  size="icon"
                  className="h-7 w-7"
                  title={t("全局设置", "Global settings")}
                  aria-label={t("全局设置", "Global settings")}
                  onClick={props.onOpenSettings}
                >
                  <Settings className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between px-4 pb-2 pt-4">
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
              {t("知识空间", "Knowledge spaces")}
            </div>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={props.showArchived}
                onChange={(event) =>
                  props.onToggleArchived(event.target.checked)
                }
              />
              {t("归档", "Archived")}
            </label>
          </div>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-3 scrollbar-thin">
            <div className="move-new">
            <button
              type="button"
              className="chem-new-space flex w-full items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2.5 text-left text-sm font-medium text-muted-foreground"
              onClick={openCreateProjectDialog}
            >
              <Plus className="h-4 w-4 shrink-0" />
              {t("新建项目", "New project")}
            </button>
            {canTransfer&&<button type="button" className="chem-new-space flex items-center gap-1.5 rounded-lg border border-border py-2 text-muted-foreground" onClick={()=>startTransfer()} title="整包迁移项目、共享原书库及图文，或单独导入导出 SAG 数据"><ArrowRightLeft size={15}/>项目迁移</button>}
            </div>
            {props.projects.length === 0 ? (
              <EmptyLine
                text={t(
                  "暂无项目，请先新建项目。",
                  "No projects yet. Create a project first.",
                )}
              />
            ) : (
              props.projects.map((project) => {
                const selected = project.id === props.selectedProjectId;
                const menuOpen = openProjectMenuId === project.id;
                const closeMenu = () => setOpenProjectMenuId(null);
                return (
                  <div
                    key={project.id}
                    className={cn(
                      "group relative rounded-xl",
                      selected && "chem-project-active",
                    )}
                  >
                    <div className="flex items-start gap-1">
                      <button
                        className="flex min-w-0 flex-1 items-start gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-accent/70"
                        onClick={() => {
                          closeMenu();
                          props.onSelectProject(project.id);
                        }}
                      >
                        {selected ? (
                          <FolderOpen className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                        ) : (
                          <Folder className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">
                            {project.name}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {project.archivedAt
                              ? t("已归档", "Archived")
                              : shortId(project.id)}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        className={cn(
                          "mr-2 mt-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground focus:bg-background focus:text-foreground",
                          menuOpen || selected
                            ? "opacity-100"
                            : "opacity-0 group-hover:opacity-100",
                        )}
                        title={t("项目操作", "Project actions")}
                        aria-label={t(
                          `项目操作：${project.name}`,
                          `Project actions: ${project.name}`,
                        )}
                        onClick={(event) => {
                          event.stopPropagation();
                          setOpenProjectMenuId((current) =>
                            current === project.id ? null : project.id,
                          );
                        }}
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </div>
                    {menuOpen ? (
                      <div
                        className="absolute right-2 top-9 z-50 w-28 rounded-md border border-border bg-background p-1 shadow-sm"
                        role="menu"
                      >
                        <ProjectMenuItem
                          onClick={() => {
                            closeMenu();
                            openRenameProjectDialog(project);
                          }}
                        >
                          {t("重命名", "Rename")}
                        </ProjectMenuItem>
                        <ProjectMenuItem
                          onClick={() => {
                            closeMenu();
                            props.onArchiveOrRestoreProject(project);
                          }}
                        >
                          {project.archivedAt
                            ? t("恢复", "Restore")
                            : t("归档", "Archive")}
                        </ProjectMenuItem>
                        <ProjectMenuItem
                          danger
                          onClick={() => {
                            closeMenu();
                            props.onDeleteProject(project);
                          }}
                        >
                          {t("永久删除", "Delete forever")}
                        </ProjectMenuItem>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
          <Button
            type="button"
            variant={props.isMcpOpen ? "secondary" : "outline"}
            className="m-3 mt-0 justify-start gap-2"
            onClick={props.onOpenMcp}
            aria-pressed={props.isMcpOpen}
          >
            <Plug className="h-4 w-4" />
            {t("MCP 接入", "MCP connection")}
          </Button>
        </div>
        {!props.isCollapsed ? (
          <div
            className="chem-sidebar-resize-handle"
            role="separator"
            aria-orientation="vertical"
            title={t("拖拽调整左侧栏宽度", "Drag to resize sidebar")}
            onPointerDown={props.onResizeStart}
          />
        ) : null}
      </aside>

      {createProjectDialogOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
          role="presentation"
        >
          <div
            className="w-full max-w-sm rounded-lg border border-border bg-background p-4 shadow-lg"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-project-title"
          >
            <div id="create-project-title" className="text-sm font-semibold">
              {t("新建项目", "New project")}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                "输入项目名称后创建，文档和对话都会归属到这个项目。",
                "Enter a project name. Documents and chats will belong to this project.",
              )}
            </p>
            <Input
              autoFocus
              className="mt-4"
              value={props.newProjectName}
              onChange={(event) =>
                props.onNewProjectNameChange(event.target.value)
              }
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  closeCreateProjectDialog();
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  void submitCreateProject();
                }
              }}
              placeholder={t("项目名称", "Project name")}
              disabled={isCreatingProject}
            />
            <div className="mt-4 flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={closeCreateProjectDialog}
                disabled={isCreatingProject}
              >
                {t("取消", "Cancel")}
              </Button>
              <Button
                size="sm"
                onClick={() => void submitCreateProject()}
                disabled={!canCreateProject}
              >
                {isCreatingProject ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                {t("确定", "Confirm")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {renameProjectTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
          role="presentation"
        >
          <div
            className="w-full max-w-sm rounded-lg border border-border bg-background p-4 shadow-lg"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rename-project-title"
          >
            <div id="rename-project-title" className="text-sm font-semibold">
              {t("重命名项目", "Rename project")}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("输入新的项目名称。", "Enter a new project name.")}
            </p>
            <Input
              autoFocus
              className="mt-4"
              value={renameProjectName}
              onChange={(event) => setRenameProjectName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  closeRenameProjectDialog();
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  void submitRenameProject();
                }
              }}
              placeholder={t("项目名称", "Project name")}
              disabled={isRenamingProject}
            />
            <div className="mt-4 flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={closeRenameProjectDialog}
                disabled={isRenamingProject}
              >
                {t("取消", "Cancel")}
              </Button>
              <Button
                size="sm"
                onClick={() => void submitRenameProject()}
                disabled={!canRenameProject}
              >
                {isRenamingProject ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                {t("确定", "Confirm")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function ProjectMenuItem({
  children,
  danger,
  onClick,
}: {
  children: ReactNode;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={cn(
        "block w-full rounded px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent hover:text-foreground",
        danger && "text-red-600 hover:text-red-700",
      )}
      role="menuitem"
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function MainWorkspaceTabs(props: {
  view: WorkspaceTab;
  onChange: (view: WorkspaceTab) => void;
}) {
  const { t } = useI18n();
  const tabs: Array<{
    value: WorkspaceTab;
    label: string;
    icon: typeof Sparkles;
  }> = [
    { value: "atlas", label: t("产业链图谱", "Chain atlas"), icon: ListTree },
    { value: "documents", label: t("知识资产", "Assets"), icon: Database },
    { value: "books", label: t("原书库", "Books"), icon: BookOpen },
    { value: "graph", label: t("知识超图", "Hypergraph"), icon: Network },
    { value: "mcp", label: t("MCP 接入", "MCP connection"), icon: Plug },
  ];
  return (
    <nav aria-label={t("工作区导航", "Workspace navigation")} className="chem-workspace-tabs flex w-full min-w-0 max-w-[620px] overflow-x-auto rounded-xl border border-border p-1 sm:w-auto">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        return (
          <button
            key={tab.value}
            type="button"
            className={cn(
              "flex flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground sm:px-3",
              props.view === tab.value && "chem-tab-active text-foreground",
            )}
            aria-current={props.view === tab.value ? "page" : undefined}
            onClick={() => props.onChange(tab.value)}
          >
            <Icon className="hidden h-3.5 w-3.5 sm:block" />
            {tab.label}
          </button>
        );
      })}
    </nav>
  );
}

function ProjectDocumentsWorkspace(props: {
  project: SourceRecord | null;
  documents: DocumentRecord[];
  selectedDocumentId: string;
  selectedDocument: DocumentRecord | null;
  entities: EntityRecord[];
  projectEntities: EntityRecord[];
  projectStats: ProjectStatsRecord | null;
  isProjectAssetDataLoading: boolean;
  resultView: ResultView;
  showArchivedDocuments: boolean;
  uploadJobs: UploadJobRecord[];
  isUploadQueueExpanded: boolean;
  searchQuery: string;
  revision: number;
  onImportStructured: (input: {
    title?: string;
    fileName?: string;
    format: ManualImportFormat;
    appendToDocumentId?: string;
    content: string;
  }) => Promise<void>;
  onImportStructuredFile: (input: {
    title?: string;
    fileName: string;
    format: ManualImportFormat;
    appendToDocumentId?: string;
    file: File;
  }) => Promise<void>;
  onExportProject: (
    format: "csv" | "json",
    profile: ExportProfile,
    split: ExportSplitMode,
    maxBytes?: number,
  ) => void;
  onToggleUploadQueue: () => void;
  onSelectDocument: (documentId: string) => void;
  onRenameDocument: (document: DocumentRecord, title: string) => Promise<void>;
  onArchiveOrRestoreDocument: (document: DocumentRecord) => void;
  onDeleteDocuments: (items: DocumentRecord[]) => void;
  documentStats: ProjectStatsRecord | null;
  isDocumentLoading: boolean;
  deleting: boolean;
  entityScope: KnowledgeAssetEntityScope;
  onScopeChange: (scope: KnowledgeAssetEntityScope) => void;
  onSetResultView: (view: ResultView) => void;
  onEnsureProjectEntities: () => void;
  onToggleArchivedDocuments: (value: boolean) => void;
  onSearchQueryChange: (value: string) => void;
  onOpenChunk: (chunkId: string) => void;
  onOpenEvent: (eventId: string) => void;
  onOpenEntity: (entityId: string) => void;
  onUpdateChunk: (
    chunkId: string,
    input: {
      heading?: string | null;
      content?: string;
      rawContent?: string | null;
    },
  ) => void;
  onDeleteChunk: (chunkId: string) => void;
  onUpdateEvent: (
    eventId: string,
    input: { title?: string; summary?: string; content?: string },
  ) => void;
  onDeleteEvent: (eventId: string) => void;
  onUpdateEntity: (
    entityId: string,
    input: { type?: string; name?: string; description?: string | null },
  ) => void;
  onDeleteEntity: (entityId: string) => void;
}) {
  const { language, t } = useI18n();
  const [resultTitleQuery, setResultTitleQuery] = useState("");
  const [textScope, setTextScope] = useState<KnowledgeAssetEntityScope>("document");
  useEffect(() => setTextScope("document"), [props.project?.id, props.resultView]);
  const [resultPage, setResultPage] = useState(1);
  const [renameTarget, setRenameTarget] = useState<DocumentRecord | null>(null);
  const [manualImportOpen, setManualImportOpen] = useState(false);
  const [manualImportMode, setManualImportMode] = useState<"new" | "append">("new");
  const [manualImportContent, setManualImportContent] = useState("");
  const [manualImportTitle, setManualImportTitle] = useState("");
  const [manualImportFileName, setManualImportFileName] = useState("");
  const [manualImportFileCount, setManualImportFileCount] = useState(0);
  const [manualImportFormat, setManualImportFormat] =
    useState<ManualImportFormat>("auto");
  const [manualImportError, setManualImportError] = useState("");
  const [isManualImporting, setIsManualImporting] = useState(false);
  const [exportSplit, setExportSplit] = useState<ExportSplitMode>("none");
  const [exportMaxMb, setExportMaxMb] = useState(50);
  const [exportChoice, setExportChoice] = useState<
    "simple:json" | "simple:csv" | "full:json" | "full:csv" | "dump"
  >("simple:json");
  const [selectedEntityTypeFilters, setSelectedEntityTypeFilters] = useState<
    Set<string>
  >(() => new Set());
  const [entityTypeFilterQuery, setEntityTypeFilterQuery] = useState("");
  const { entityScope, onScopeChange: setEntityScope } = props;
  const [batchMode, setBatchMode] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const selectedForDelete = props.documents.filter(item => checked.has(item.id) && item.status !== "PROCESSING");
  useEffect(() => {
    setChecked(new Set());
    setBatchMode(false);
  }, [props.project?.id, props.showArchivedDocuments, props.deleting]);
  const [entityExportFormat, setEntityExportFormat] =
    useState<KnowledgeAssetEntityExportFormat>("csv");
  const [isEntityExporting, setIsEntityExporting] = useState(false);
  const [docRailWidth, setDocRailWidth] = useState(() =>
    loadStoredNumber(
      DOC_RAIL_WIDTH_STORAGE_KEY,
      340,
      DOC_RAIL_MIN_WIDTH,
      DOC_RAIL_MAX_WIDTH,
    ),
  );
  const manualImportFileRef = useRef<HTMLInputElement | null>(null);
  const manualImportAppendTarget =
    manualImportMode === "append" ? props.selectedDocument : null;

  useEffect(() => {
    try {
      window.localStorage.setItem(
        DOC_RAIL_WIDTH_STORAGE_KEY,
        String(docRailWidth),
      );
    } catch {
      // 忽略 localStorage 不可用的情况
    }
  }, [docRailWidth]);

  useEffect(() => {
    if (
      entityScope === "project" &&
      props.resultView === "entities"
    ) {
      props.onEnsureProjectEntities();
    }
  }, [entityScope, props.project?.id, props.resultView, props.documents]);

  function startDocRailResize(event: ReactPointerEvent) {
    startPanelResize(event, {
      startWidth: docRailWidth,
      minWidth: DOC_RAIL_MIN_WIDTH,
      maxWidth: DOC_RAIL_MAX_WIDTH,
      getWidth: (startWidth, deltaX) => startWidth + deltaX,
      onResize: setDocRailWidth,
    });
  }
  const searchableResultView = props.resultView === "entities";
  const scopeSelectableResultView = props.resultView === "chunks" || props.resultView === "events";
  const normalizedResultTitleQuery = normalizeKeyword(resultTitleQuery);
  const scopedEntities =
    entityScope === "project" ? props.projectEntities : props.entities;
  const entityTypeOptions = useMemo(
    () => buildKnowledgeAssetEntityTypeOptions(scopedEntities, language),
    [language, scopedEntities],
  );
  const filteredEntityTypeOptions = useMemo(
    () =>
      filterKnowledgeAssetEntityTypeOptions(
        entityTypeOptions,
        entityTypeFilterQuery,
      ),
    [entityTypeFilterQuery, entityTypeOptions],
  );
  const filteredEntityRows = useMemo(
    () =>
      filterKnowledgeAssetEntities(
        scopedEntities,
        resultTitleQuery,
        selectedEntityTypeFilters,
      ),
    [scopedEntities, resultTitleQuery, selectedEntityTypeFilters],
  );
  const filteredEntities = useMemo(
    () => dedupeKnowledgeAssetEntities(filteredEntityRows),
    [filteredEntityRows],
  );
  const dedupedEntities = useMemo(
    () => dedupeKnowledgeAssetEntities(scopedEntities),
    [scopedEntities],
  );
  const activeResultCount = filteredEntities.length;
  const activeTotalCount = dedupedEntities.length;
  const resultPageCount = Math.max(
    1,
    Math.ceil(activeResultCount / DOCUMENT_RESULT_PAGE_SIZE),
  );
  const currentResultPage = Math.min(resultPage, resultPageCount);
  const paginatedEntities = useMemo(
    () =>
      paginateItems(
        filteredEntities,
        currentResultPage,
        DOCUMENT_RESULT_PAGE_SIZE,
      ),
    [currentResultPage, filteredEntities],
  );

  useEffect(() => {
    setResultPage(1);
  }, [
    normalizedResultTitleQuery,
    selectedEntityTypeFilters,
    entityScope,
    props.resultView,
    props.selectedDocumentId,
  ]);

  useEffect(() => {
    if (resultPage > resultPageCount) {
      setResultPage(resultPageCount);
    }
  }, [resultPage, resultPageCount]);

  function closeManualImport() {
    if (isManualImporting) return;
    setManualImportOpen(false);
    setManualImportError("");
    resetManualImportForm();
  }

  function exportSelectedProject() {
    if(exportChoice==='dump'){startTransfer('dump','save');return}
    const [profile, format] = exportChoice.split(":") as [
      ExportProfile,
      "csv" | "json",
    ];
    props.onExportProject(
      format,
      profile,
      exportSplit,
      exportSplit === "size"
        ? Math.round(exportMaxMb * 1024 * 1024)
        : undefined,
    );
  }

  function toggleEntityTypeFilter(type: string) {
    setSelectedEntityTypeFilters((current) => {
      const next = new Set(current);
      if (next.has(type)) {
        next.delete(type);
      } else {
        next.add(type);
      }
      return next;
    });
  }

  function selectEntityTypeFilters(types: string[]) {
    setSelectedEntityTypeFilters(new Set(types));
  }

  function clearEntityTypeFilters() {
    setSelectedEntityTypeFilters(new Set());
    setEntityTypeFilterQuery("");
  }

  function changeEntityScope(scope: KnowledgeAssetEntityScope) {
    setEntityScope(scope);
    setResultPage(1);
  }

  async function exportFilteredEntities() {
    if (isEntityExporting) return;
    setIsEntityExporting(true);
    try {
      const exportGroups = await buildKnowledgeAssetEntityExportGroups(
        filteredEntities,
      );
      const selectedTypeLabels = entityTypeOptions
        .filter((option) => selectedEntityTypeFilters.has(option.type))
        .map((option) => option.label);
      const metadata = {
        scope: entityScope,
        project: props.project?.name ?? "",
        document: props.selectedDocument?.title ?? "",
        keyword: resultTitleQuery.trim(),
        selectedTypes: selectedTypeLabels,
        matchedEntityNames: filteredEntities.length,
        matchedEntityRows: filteredEntityRows.length,
        totalEntityNames: dedupedEntities.length,
        totalEntityRows: scopedEntities.length,
        exportedAt: new Date().toISOString(),
      };
      const filenameBase = buildKnowledgeAssetEntityExportFilenameBase({
        projectName: props.project?.name,
        documentTitle: props.selectedDocument?.title,
        scope: entityScope,
      });
      if (entityExportFormat === "csv") {
        downloadTextFile(
          `${filenameBase}.csv`,
          formatKnowledgeAssetEntitiesCsv(exportGroups, metadata, language),
          "text/csv",
        );
        return;
      }
      if (entityExportFormat === "markdown") {
        downloadTextFile(
          `${filenameBase}.md`,
          formatKnowledgeAssetEntitiesMarkdown(exportGroups, metadata, language),
          "text/markdown",
        );
        return;
      }
      downloadTextFile(
        `${filenameBase}.json`,
        formatKnowledgeAssetEntitiesJson(exportGroups, metadata),
        "application/json",
      );
    } catch (err) {
      console.error(err);
      window.alert(
        t(
          "实体导出失败，请稍后重试。",
          "Failed to export entities. Please try again.",
        ),
      );
    } finally {
      setIsEntityExporting(false);
    }
  }

  function resetManualImportForm() {
    setManualImportMode("new");
    setManualImportContent("");
    setManualImportTitle("");
    setManualImportFileName("");
    setManualImportFileCount(0);
    setManualImportFormat("auto");
  }

  function openManualImport(mode: "new" | "append" = "new") {
    setManualImportError("");
    setManualImportFileName("");
    setManualImportFileCount(0);
    setManualImportMode(mode);
    setManualImportOpen(true);
  }

  async function submitManualImport() {
    if (!manualImportContent.trim() || isManualImporting) return;
    if (manualImportMode === "append" && !props.selectedDocumentId) {
      setManualImportError(t("请先选择要追加的文档。", "Select a document to append to first."));
      return;
    }
    setIsManualImporting(true);
    setManualImportError("");
    try {
      await props.onImportStructured({
        title: manualImportMode === "append" ? undefined : manualImportTitle.trim() || undefined,
        fileName: manualImportFileName.trim() || undefined,
        format: manualImportFormat,
        appendToDocumentId:
          manualImportMode === "append" ? props.selectedDocumentId : undefined,
        content: manualImportContent,
      });
      setManualImportOpen(false);
      resetManualImportForm();
    } catch (error) {
      setManualImportError(getErrorMessage(error));
    } finally {
      setIsManualImporting(false);
    }
  }

  async function submitManualImportFiles(files: File[]) {
    if (files.length === 0 || isManualImporting) return;
    if (manualImportMode === "append" && !props.selectedDocumentId) {
      setManualImportError(t("请先选择要追加的文档。", "Select a document to append to first."));
      return;
    }
    setIsManualImporting(true);
    setManualImportError("");
    setManualImportFileName(files.map((file) => file.name).join(", "));
    setManualImportFileCount(files.length);
    try {
      for (const file of files) {
        await props.onImportStructuredFile({
          title:
            manualImportMode === "append"
              ? undefined
              : files.length === 1
                ? manualImportTitle.trim() || undefined
                : undefined,
          fileName: file.name,
          format: manualImportFormat,
          appendToDocumentId:
            manualImportMode === "append" ? props.selectedDocumentId : undefined,
          file,
        });
      }
      setManualImportOpen(false);
      resetManualImportForm();
    } catch (error) {
      setManualImportError(getErrorMessage(error));
    } finally {
      setIsManualImporting(false);
    }
  }

  return (
    <section className="chem-documents flex min-h-0 flex-1 flex-col">
      <div className="chem-section-header flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3 md:px-6">
        <div className="min-w-0">
          <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-primary">
            {t("KNOWLEDGE ASSETS", "KNOWLEDGE ASSETS")}
          </div>
          <h2 className="truncate text-base font-semibold">
            {t("产业链知识资产中心", "Industry-chain knowledge assets")}
          </h2>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            {props.project?.name ?? t("请选择项目", "Select a project")}
            {props.selectedDocument ? ` · ${props.selectedDocument.title}` : ""}
          </p>
        </div>
        {props.project ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <select
              className="h-9 rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
              disabled={exportChoice==='dump'}
              value={exportChoice==='dump'?'none':exportSplit}
              onChange={(event) =>
                setExportSplit(event.target.value as ExportSplitMode)
              }
              title={t("导出拆分方式", "Export split mode")}
            >
              <option value="none">{t("不拆分", "No split")}</option>
              <option value="documents">{t("按文档", "By document")}</option>
              <option value="size">{t("按大小", "By size")}</option>
            </select>
            {exportChoice!=="dump"&&exportSplit === "size" ? (
              <label className="flex h-9 items-center gap-1 rounded-md border border-input bg-background px-2 text-xs text-muted-foreground">
                <Input
                  className="h-7 w-16 border-0 px-1 text-xs shadow-none focus-visible:ring-0"
                  type="number"
                  min={1}
                  max={1024}
                  value={exportMaxMb}
                  onChange={(event) =>
                    setExportMaxMb(Math.max(1, Number(event.target.value) || 1))
                  }
                />
                MB
              </label>
            ) : null}
            <select
              className="h-9 rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={exportChoice}
              onChange={(event) =>
                setExportChoice(
                  event.target.value as
                    "simple:json" | "simple:csv" | "full:json" | "full:csv" | "dump",
                )
              }
              title={t(
                "导出类型和格式，默认使用简化 JSON。",
                "Export type and format. Simple JSON is the default.",
              )}
            >
              <option value="simple:json">
                {t("简化 JSON", "Simple JSON")}
              </option>
              <option value="simple:csv">{t("简化 CSV", "Simple CSV")}</option>
              <option value="full:json">{t("完整 JSON", "Full JSON")}</option>
              <option value="full:csv">{t("完整 CSV", "Full CSV")}</option>
              {canTransfer&&<option value="dump">SAG · PostgreSQL DUMP</option>}
            </select>
            <Button
              variant="outline"
              size="sm"
              onClick={exportSelectedProject}
              title={t(
                "导出选中的格式。简化导出适合拼接后重新导入新库；完整导出适合完整知识备份或排查。",
                "Export the selected format. Simple export is for stitching and re-import; full export is for full backups or debugging.",
              )}
            >
              <Download className="h-4 w-4" />
              {t("下载", "Download")}
            </Button>
            <Button size="sm" onClick={() => openManualImport("new")}>
              <Plus className="h-4 w-4" />
              {t(
                "导入 JSON / CSV / MD 结构化数据",
                "Import JSON / CSV / MD structured data",
              )}
            </Button>
          </div>
        ) : null}
      </div>

      {!props.project ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <EmptyState
            title={t("没有项目", "No project")}
            description={t(
              "创建项目后，才能上传文档并查看处理结果。",
              "Create a project before uploading documents and viewing processing results.",
            )}
          />
        </div>
      ) : (
        <div
          className="chem-documents-grid relative grid min-h-0 flex-1 gap-0"
          style={{ ["--chem-doc-rail-width" as string]: `${docRailWidth}px` }}
        >
          <div
            className="chem-doc-rail-resize-handle hidden lg:block"
            role="separator"
            aria-orientation="vertical"
            title={t(
              "拖拽调整文档栏宽度",
              "Drag to resize the document column",
            )}
            style={{ left: `calc(var(--chem-doc-rail-width) - 5px)` }}
            onPointerDown={startDocRailResize}
          />
          <div className="chem-assets-rail min-h-0 overflow-y-auto border-r border-border p-4 scrollbar-thin">
            <div className="mb-4 grid grid-cols-2 gap-2">
              <Metric
                label={t("文档", "Documents")}
                value={
                  props.documents.filter(d => !d.archivedAt).length
                }
              />
              <Metric
                label={t("切片", "Chunks")}
                value={props.deleting ? "…" : props.projectStats?.chunkCount ?? "…"}
              />
              <Metric
                label={t("事件", "Events")}
                value={props.deleting ? "…" : props.projectStats?.eventCount ?? "…"}
              />
              <Metric
                label={t("实体", "Entities")}
                value={props.deleting ? "…" : props.projectStats?.entityCount ?? "…"}
              />
            </div>

            {props.uploadJobs.length > 0 ? (
              <UploadJobsPanel
                jobs={props.uploadJobs}
                expanded={props.isUploadQueueExpanded}
                onToggle={props.onToggleUploadQueue}
              />
            ) : null}

            <PanelSection
              title={t("文档", "Documents")}
              action={
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={props.showArchivedDocuments}
                    onChange={(event) =>
                      props.onToggleArchivedDocuments(event.target.checked)
                    }
                  />
                  {t("归档", "Archived")}
                </label>
              }
            >
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <button type="button" className="font-semibold text-primary" disabled={props.deleting}
                  onClick={() => { setChecked(new Set()); setBatchMode(!batchMode); }}>
                  {batchMode ? t("取消多选", "Cancel") : t("多选文档", "Select multiple")}
                </button>
                {batchMode ? (
                  <button type="button" disabled={!selectedForDelete.length || props.deleting}
                    className="rounded-md bg-red-600 px-2 py-1 text-white disabled:opacity-40"
                    onClick={() => props.onDeleteDocuments(selectedForDelete)}>
                    {t("永久删除", "Delete forever")} ({selectedForDelete.length})
                  </button>
                ) : <span>{t("项目统计不含归档", "Totals exclude archived documents")}</span>}
              </div>
              {props.documents.length === 0 ? (
                <EmptyLine
                  text={t(
                    "当前项目还没有文档。",
                    "The current project has no documents yet.",
                  )}
                />
              ) : (
                props.documents.map((document) => (
                  <div
                    key={document.id}
                    className={cn(
                      "rounded-xl border border-border bg-background/80",
                      document.id === props.selectedDocumentId &&
                        "border-primary/30 bg-primary/[0.06]",
                    )}
                  >
                    <div className="flex items-center">
                    {batchMode ? <input className="ml-3 h-4 w-4 shrink-0" type="checkbox"
                      aria-label={document.title} disabled={props.deleting || document.status === "PROCESSING"}
                      checked={checked.has(document.id)}
                      onChange={event => {
                        const next = new Set(checked);
                        if (event.target.checked) next.add(document.id);
                        else next.delete(document.id);
                        setChecked(next);
                      }} /> : null}
                    <button
                      className="flex min-w-0 flex-1 items-start gap-2 px-3 py-2 text-left text-sm"
                      onClick={() => {
                        props.onSelectDocument(document.id);
                        if (scopeSelectableResultView) setTextScope("document");
                      }}
                    >
                      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-medium leading-snug">
                          <RichTextFragment text={document.title} />
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {document.archivedAt
                            ? t("已归档", "Archived")
                            : `${document.parseStatus} · ${formatDate(document.createdAt)}`}
                        </span>
                        <DocumentSourceSummary document={document} compact />
                      </span>
                    </button>
                    </div>
                    {document.id === props.selectedDocumentId && !batchMode && !props.deleting && document.status !== "PROCESSING" ? (
                      <div className="flex flex-wrap gap-1 px-3 pb-2">
                        <MiniButton
                          onClick={() => setRenameTarget(document)}
                        >
                          {t("重命名", "Rename")}
                        </MiniButton>
                        <MiniButton onClick={() => openManualImport("append")}>
                          {t("追加内容", "Append content")}
                        </MiniButton>
                        <MiniButton
                          onClick={() =>
                            props.onArchiveOrRestoreDocument(document)
                          }
                        >
                          {document.archivedAt
                            ? t("恢复", "Restore")
                            : t("归档", "Archive")}
                        </MiniButton>
                        <MiniButton
                          danger
                          onClick={() => props.onDeleteDocuments([document])}
                        >
                          {t("永久删除", "Delete forever")}
                        </MiniButton>
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </PanelSection>
          </div>

          <div className="min-h-0 overflow-y-auto p-4 scrollbar-thin md:p-6">
            <div className="chem-result-tabs flex flex-wrap gap-1 rounded-xl border border-border bg-background/80 p-1">
              {(
                [
                  "overview",
                  "chunks",
                  "events",
                  "entities",
                  "search",
                ] as ResultView[]
              ).map((view) => (
                <button
                  key={view}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground",
                    props.resultView === view &&
                      "chem-tab-active text-foreground",
                  )}
                  onClick={() => props.onSetResultView(view)}
                >
                  {resultViewLabel(view, language)}
                </button>
              ))}
            </div>

            <div className="mt-4">
              {scopeSelectableResultView ? (
                <KnowledgeAssetScopeSelector
                  scope={textScope}
                  onScopeChange={setTextScope}
                />
              ) : null}
              {searchableResultView ? (
                <ResultTitleSearch
                  label={resultViewLabel(props.resultView, language)}
                  query={resultTitleQuery}
                  totalCount={activeTotalCount}
                  matchedCount={activeResultCount}
                  onQueryChange={setResultTitleQuery}
                  onClear={() => setResultTitleQuery("")}
                  onFullSearch={() => {
                    props.onSearchQueryChange(resultTitleQuery.trim());
                    props.onSetResultView("search");
                  }}
                />
              ) : null}
              {props.resultView === "entities" ? (
                <EntityAssetTypeFilter
                  allOptions={entityTypeOptions}
                  options={filteredEntityTypeOptions}
                  selectedTypes={selectedEntityTypeFilters}
                  query={entityTypeFilterQuery}
                  scope={entityScope}
                  exportFormat={entityExportFormat}
                  isExporting={isEntityExporting}
                  matchedEntityCount={activeResultCount}
                  totalEntityCount={activeTotalCount}
                  matchedEntityRowCount={filteredEntityRows.length}
                  totalEntityRowCount={scopedEntities.length}
                  onScopeChange={changeEntityScope}
                  onExportFormatChange={setEntityExportFormat}
                  onExport={exportFilteredEntities}
                  onQueryChange={setEntityTypeFilterQuery}
                  onToggleType={toggleEntityTypeFilter}
                  onSelectTypes={selectEntityTypeFilters}
                  onClear={clearEntityTypeFilters}
                />
              ) : null}
              {searchableResultView && entityScope === "project" && props.isProjectAssetDataLoading ? (
                <div className="mb-3 flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>
                    {t(
                      "正在加载整个项目的知识资产明细，统计总数不受影响。",
                      "Loading project-wide knowledge asset details; summary counts are unaffected.",
                    )}
                  </span>
                </div>
              ) : null}
              {props.isDocumentLoading && props.resultView === "entities" ?
                <p className="mb-2 text-sm text-muted-foreground" role="status">{t("正在载入明细…", "Loading details…")}</p> : null}
              {props.resultView === "overview" ? (
                <OverviewPanel document={props.selectedDocument} stats={props.documentStats} />
              ) : null}
              {scopeSelectableResultView && props.project && (textScope === "project" || props.selectedDocumentId) &&
                <AssetPage key={JSON.stringify([props.project.id, textScope, textScope === "project" ? null : props.selectedDocumentId, props.resultView])}
                  projectId={props.project.id} documentId={textScope === "project" ? undefined : props.selectedDocumentId}
                  kind={props.resultView === "chunks" ? "chunk" : "event"} revision={props.revision}
                  query={props.searchQuery} onChange={props.onSearchQueryChange}
                  render={(data, term) => props.resultView === "chunks" ?
                    <ChunksPanel chunks={data.chunks} hits={data.hits} term={term} hasFilter={Boolean(term)}
                      onOpenChunk={props.onOpenChunk} onUpdateChunk={props.onUpdateChunk} onDeleteChunk={props.onDeleteChunk} /> :
                    <EventsPanel events={data.events} hits={data.hits} term={term} hasFilter={Boolean(term)}
                      onOpenEvent={props.onOpenEvent} onOpenEntity={props.onOpenEntity}
                      onUpdateEvent={props.onUpdateEvent} onDeleteEvent={props.onDeleteEvent} />}
                />}
              {props.resultView === "entities" ? (
                <EntitiesPanel
                  entities={paginatedEntities}
                  hasFilter={Boolean(
                    normalizedResultTitleQuery ||
                    selectedEntityTypeFilters.size > 0,
                  )}
                  onOpenEntity={props.onOpenEntity}
                  onUpdateEntity={props.onUpdateEntity}
                  onDeleteEntity={props.onDeleteEntity}
                />
              ) : null}
              {searchableResultView &&
              activeResultCount > DOCUMENT_RESULT_PAGE_SIZE ? (
                <PaginationControls
                  className="mt-4"
                  page={currentResultPage}
                  pageSize={DOCUMENT_RESULT_PAGE_SIZE}
                  totalCount={activeResultCount}
                  onPageChange={setResultPage}
                />
              ) : null}
              {props.resultView === "search" && props.project ? (
                <SearchPanel
                  query={props.searchQuery}
                  key={props.project?.id}
                  projectId={props.project.id}
                  document={props.selectedDocument}
                  onQueryChange={props.onSearchQueryChange}
                  onOpenMatch={(match) => {
                    if (match.kind === "event") props.onOpenEvent(match.id);
                    if (match.kind === "entity") props.onOpenEntity(match.id);
                    if (match.kind === "chunk") props.onOpenChunk(match.id);
                  }}
                />
              ) : null}
            </div>
          </div>
        </div>
      )}

      {renameTarget ? (
        <RenameDocumentDialog
          key={renameTarget.id}
          document={renameTarget}
          onRename={props.onRenameDocument}
          onDismiss={() => setRenameTarget(null)}
        />
      ) : null}
      {manualImportOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
          role="presentation"
        >
          <div
            className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-lg border border-border bg-background shadow-lg"
            role="dialog"
            aria-modal="true"
            aria-labelledby="manual-import-title"
          >
            <div className="border-b border-border px-5 py-4">
              <div id="manual-import-title" className="text-sm font-semibold">
                {manualImportMode === "append"
                  ? t("追加内容到已有文档", "Append content to existing document")
                  : t(
                      "粘贴或上传网页版 AI 的数据",
                      "Paste or upload AI-generated data",
                    )}
              </div>
              {canTransfer&&manualImportMode!=='append'&&<button type="button" className="lib-action mt-2" disabled={isManualImporting} onClick={()=>{setManualImportOpen(false);startTransfer('dump','load')}}>导入 SAG DUMP</button>}
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {t(
                  "SAG 项目 JSON 按文档分别导入，整包最高 2 GiB。粘贴内容、CSV 和 Markdown 最高 50 MiB，进度可在处理队列查看。",
                  "SAG project JSON imports each document separately and supports files up to 2 GiB. Pasted text, CSV, and Markdown support up to 50 MiB. Track progress in the processing queue.",
                )}
              </p>
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 p-2 text-xs">
                <span className="text-muted-foreground">
                  {t("导入方式", "Import mode")}
                </span>
                <button
                  type="button"
                  className={cn(
                    "rounded-full border px-3 py-1 font-medium",
                    manualImportMode === "new"
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border bg-background text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => setManualImportMode("new")}
                  disabled={isManualImporting}
                >
                  {t("新建文档", "New document")}
                </button>
                <button
                  type="button"
                  className={cn(
                    "rounded-full border px-3 py-1 font-medium",
                    manualImportMode === "append"
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border bg-background text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => setManualImportMode("append")}
                  disabled={isManualImporting || !props.selectedDocumentId}
                  title={
                    props.selectedDocumentId
                      ? t("把本次导入的切片、事件和实体追加到当前选中文档。", "Append this import's chunks, events, and entities to the selected document.")
                      : t("请先选择一个文档。", "Select a document first.")
                  }
                >
                  {t("追加到当前文档", "Append to current document")}
                </button>
                {manualImportMode === "append" && manualImportAppendTarget ? (
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {t("目标文档：", "Target: ")}
                    <RichTextFragment text={manualImportAppendTarget.title} />
                  </span>
                ) : null}
              </div>

              <div className="grid gap-3 md:grid-cols-[1fr_180px]">
                <div>
                  <div className="mb-1 text-xs font-medium text-muted-foreground">
                    {manualImportMode === "append"
                      ? t("追加目标", "Append target")
                      : t("文档标题（可选）", "Document title (optional)")}
                  </div>
                  <Input
                    value={
                      manualImportMode === "append"
                        ? manualImportAppendTarget?.title ?? ""
                        : manualImportTitle
                    }
                    onChange={(event) =>
                      setManualImportTitle(event.target.value)
                    }
                    disabled={manualImportMode === "append"}
                    placeholder={t(
                      "文件已有文档标题时可留空",
                      "Leave blank if the file has document titles",
                    )}
                  />
                </div>
                <div>
                  <div className="mb-1 text-xs font-medium text-muted-foreground">
                    {t("格式", "Format")}
                  </div>
                  <select
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    value={manualImportFormat}
                    onChange={(event) =>
                      setManualImportFormat(
                        event.target.value as ManualImportFormat,
                      )
                    }
                  >
                    <option value="auto">{t("自动识别", "Auto detect")}</option>
                    <option value="csv">CSV</option>
                    <option value="markdown">Markdown</option>
                    <option value="json">JSON</option>
                  </select>
                </div>
              </div>

              {manualImportMode === "append" && (
                <p className="text-xs text-muted-foreground">
                  {t("追加支持单文档文件。多文档文件请选择「新建文档」。",
                    "Append accepts single-document files. Use New document for files with multiple documents.")}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={manualImportFileRef}
                  type="file"
                  className="hidden"
                  multiple
                  accept=".csv,.tsv,.md,.markdown,.json,text/csv,text/markdown,application/json"
                  onChange={(event) => {
                    const files = Array.from(event.target.files ?? []);
                    event.currentTarget.value = "";
                    if (files.length === 0) return;
                    void submitManualImportFiles(files);
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => manualImportFileRef.current?.click()}
                  disabled={isManualImporting}
                  title={t(
                    manualImportMode === "append"
                      ? "选择文件后会直接上传并追加到当前文档，不再写入下方粘贴框。"
                      : "选择文件后会直接上传并提交后台导入任务，不再写入下方粘贴框。",
                    manualImportMode === "append"
                      ? "After selecting files, they are uploaded directly and appended to the current document without filling the paste box below."
                      : "After selecting files, they are uploaded directly as background import jobs without filling the paste box below.",
                  )}
                >
                  {isManualImporting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  {manualImportMode === "append"
                    ? t("选择并追加导入文件", "Choose and append files")
                    : t("选择并直接导入文件", "Choose and import files")}
                </Button>
                <span className="text-xs text-muted-foreground">
                  {t("下载模板：", "Templates:")}
                </span>
                {(["json", "csv", "markdown"] as ImportDocFormat[]).map(
                  (format) => (
                    <Button
                      key={format}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        downloadTextFile(
                          importTemplateFilename(format),
                          importTemplateContent(format, language),
                          importTemplateMime(format),
                        )
                      }
                      title={t(
                        `下载 ${importFormatLabel(format)} 导入模板`,
                        `Download ${importFormatLabel(format)} import template`,
                      )}
                    >
                      <Download className="h-4 w-4" />
                      {importFormatLabel(format)}
                    </Button>
                  ),
                )}
                {manualImportFileName ? (
                  <span className="max-w-full truncate text-xs text-muted-foreground">
                    {manualImportFileCount > 1
                      ? t(
                          `正在提交 ${manualImportFileCount} 个文件`,
                          `Submitting ${manualImportFileCount} files`,
                        )
                      : manualImportFileName}
                  </span>
                ) : null}
              </div>

              <AiImportPromptTools />

              <div>
                <div className="mb-1 text-xs font-medium text-muted-foreground">
                  {t("直接粘贴数据", "Paste data directly")}
                </div>
                <Textarea
                  className="min-h-72 resize-y font-mono text-xs leading-5"
                  value={manualImportContent}
                  onChange={(event) => {
                    setManualImportContent(event.target.value);
                    setManualImportFileCount(0);
                    setManualImportFileName("");
                    setManualImportError("");
                  }}
                  placeholder={t(
                    "文档标题,来源名称,来源类型,来源日期,来源作者,来源链接,切片编号,切片标题,原文切片,事件标题,事件摘要,事件内容,事件分类,关键词,实体类型,实体名称,实体说明,关系说明",
                    "document_title,source_name,source_type,source_date,source_author,source_url,chunk_id,chunk_heading,chunk_content,event_title,event_summary,event_content,event_category,keywords,entity_type,entity_name,entity_description,relation_description",
                  )}
                />
              </div>
              {manualImportError ? (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {manualImportError}
                </div>
              ) : null}
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-5 py-4">
              <Button
                variant="ghost"
                size="sm"
                onClick={closeManualImport}
                disabled={isManualImporting}
              >
                {t("取消", "Cancel")}
              </Button>
              <Button
                size="sm"
                onClick={() => void submitManualImport()}
                disabled={!manualImportContent.trim() || isManualImporting}
              >
                {isManualImporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                {manualImportMode === "append"
                  ? t("提交追加任务", "Submit append job")
                  : t("提交导入任务", "Submit import job")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function RenameDocumentDialog({ document, onRename, onDismiss }: {
  document: DocumentRecord;
  onRename: (document: DocumentRecord, title: string) => Promise<void>;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(document.title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const trimmed = title.trim();
  const canSave = !saving && Boolean(trimmed) && trimmed !== document.title;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      await onRename(document, trimmed);
      onDismiss();
    } catch (error) {
      setError(getErrorMessage(error));
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="w-full max-w-sm rounded-xl border border-border bg-background p-4 text-foreground shadow-xl backdrop:bg-black/30"
      aria-labelledby="rename-document-title"
      onCancel={event => { event.preventDefault(); if (!saving) onDismiss(); }}
    >
      <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <h2 id="rename-document-title" className="text-sm font-semibold">{t("重命名文档", "Rename document")}</h2>
        <label className="mt-3 block text-xs font-medium text-muted-foreground" htmlFor="rename-document-input">
          {t("文档名称", "Document name")}
        </label>
        <Input id="rename-document-input" className="mt-1" autoFocus value={title} disabled={saving}
          onFocus={event => event.currentTarget.select()}
          onChange={event => setTitle(event.target.value)} />
        {error ? <p className="mt-2 text-xs text-red-600" role="alert">{error}</p> : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onDismiss} disabled={saving}>
            {t("取消", "Cancel")}
          </Button>
          <Button type="submit" size="sm" disabled={!canSave}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {t("保存名称", "Save name")}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

type ImportDocFormat = "csv" | "markdown" | "json";

function importFormatLabel(format: ImportDocFormat): string {
  return format === "markdown" ? "MD" : format.toUpperCase();
}

function importTemplateFilename(format: ImportDocFormat): string {
  return format === "csv"
    ? "sag-import-template.csv"
    : format === "markdown"
      ? "sag-import-template.md"
      : "sag-import-template.json";
}

function importTemplateMime(format: ImportDocFormat): string {
  return format === "csv"
    ? "text/csv"
    : format === "markdown"
      ? "text/markdown"
      : "application/json";
}

// 导入模板用到的列（中英两套；解析器对两者都识别）
const IMPORT_HEADERS_ZH = [
  "文档标题",
  "来源名称",
  "来源类型",
  "来源日期",
  "来源作者",
  "来源链接",
  "切片编号",
  "切片标题",
  "原文切片",
  "事件标题",
  "事件摘要",
  "事件内容",
  "事件分类",
  "关键词",
  "实体类型",
  "实体名称",
  "实体说明",
  "关系说明",
];
const IMPORT_HEADERS_EN = [
  "document_title",
  "source_name",
  "source_type",
  "source_date",
  "source_author",
  "source_url",
  "chunk_id",
  "chunk_heading",
  "chunk_content",
  "event_title",
  "event_summary",
  "event_content",
  "event_category",
  "keywords",
  "entity_type",
  "entity_name",
  "entity_description",
  "relation_description",
];
const IMPORT_JSON_KEYS = IMPORT_HEADERS_EN;

function importSampleRows(language: SupportedLanguage): string[][] {
  // 两行共用相同“切片编号”，演示「同一事件、多个实体」会被合并
  if (language === "en") {
    return [
      [
        "Sample document",
        "Sample report",
        "report",
        "2025-03",
        "Sample Research Institute",
        "",
        "1",
        "Industry overview",
        "Paste the matching source passage here; it can be long.",
        "Product X capacity expansion",
        "One-line event summary.",
        "Detailed description of the event...",
        "Industry update",
        "keywordA;keywordB",
        "company",
        "Sample Chemical Co.",
        "Chemical company mentioned in the source",
        "Role of this company in the event",
      ],
      [
        "Sample document",
        "Sample report",
        "report",
        "2025-03",
        "Sample Research Institute",
        "",
        "1",
        "Industry overview",
        "Paste the matching source passage here; it can be long.",
        "Product X capacity expansion",
        "One-line event summary.",
        "Detailed description of the event...",
        "Industry update",
        "keywordA;keywordB",
        "product",
        "Sample product",
        "Chemical product mentioned in the source",
        "Role of this product in the event",
      ],
    ];
  }
  return [
    [
      "示例文档",
      "示例研究报告",
      "report",
      "2025-03",
      "示例研究机构",
      "",
      "1",
      "行业概述",
      "这里粘贴该事件对应的原文片段，可以较长。",
      "某产品扩产事件",
      "一句话事件摘要。",
      "事件的详细描述……",
      "行业动态",
      "关键词A;关键词B",
      "企业",
      "示例化工企业",
      "原文提到的化工企业",
      "该企业在事件中的角色说明",
    ],
    [
      "示例文档",
      "示例研究报告",
      "report",
      "2025-03",
      "示例研究机构",
      "",
      "1",
      "行业概述",
      "这里粘贴该事件对应的原文片段，可以较长。",
      "某产品扩产事件",
      "一句话事件摘要。",
      "事件的详细描述……",
      "行业动态",
      "关键词A;关键词B",
      "产品",
      "示例产品",
      "原文提到的化工产品",
      "该产品在事件中的角色说明",
    ],
  ];
}

function csvEscape(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function importTemplateContent(
  format: ImportDocFormat,
  language: SupportedLanguage,
): string {
  const headers = language === "en" ? IMPORT_HEADERS_EN : IMPORT_HEADERS_ZH;
  const rows = importSampleRows(language);
  if (format === "csv") {
    return [headers, ...rows]
      .map((row) => row.map(csvEscape).join(","))
      .join("\n");
  }
  if (format === "markdown") {
    const headerLine = `| ${headers.join(" | ")} |`;
    const separator = `| ${headers.map(() => "---").join(" | ")} |`;
    const bodyLines = rows.map(
      (row) =>
        `| ${row.map((cell) => cell.replace(/\|/g, "\\|")).join(" | ")} |`,
    );
    return [headerLine, separator, ...bodyLines].join("\n");
  }
  return JSON.stringify(
    {
      documents: [
        {
          title: language === "en" ? "Sample document" : "示例文档",
          source: {
            name: language === "en" ? "Sample report" : "示例研究报告",
            type: "report",
            date: "2025-03",
            author:
              language === "en" ? "Sample Research Institute" : "示例研究机构",
            url: "",
          },
          chunks: [
            {
              key: "1",
              heading: language === "en" ? "Industry overview" : "行业概述",
              content:
                language === "en"
                  ? "Paste the matching source passage here; it can be long."
                  : "这里粘贴该事件对应的原文片段，可以较长。",
              event: {
                title:
                  language === "en"
                    ? "Product X capacity expansion"
                    : "某产品扩产事件",
                summary:
                  language === "en"
                    ? "One-line event summary."
                    : "一句话事件摘要。",
                content:
                  language === "en"
                    ? "Detailed description of the event..."
                    : "事件的详细描述……",
                category: language === "en" ? "Industry update" : "行业动态",
                keywords:
                  language === "en"
                    ? ["keywordA", "keywordB"]
                    : ["关键词A", "关键词B"],
                entities: [
                  {
                    type: language === "en" ? "company" : "企业",
                    name:
                      language === "en"
                        ? "Sample Chemical Co."
                        : "示例化工企业",
                    description:
                      language === "en"
                        ? "Chemical company mentioned in the source"
                        : "原文提到的化工企业",
                    relation:
                      language === "en"
                        ? "Role of this company in the event"
                        : "该企业在事件中的角色说明",
                  },
                  {
                    type: language === "en" ? "product" : "产品",
                    name: language === "en" ? "Sample product" : "示例产品",
                    description:
                      language === "en"
                        ? "Chemical product mentioned in the source"
                        : "原文提到的化工产品",
                    relation:
                      language === "en"
                        ? "Role of this product in the event"
                        : "该产品在事件中的角色说明",
                  },
                ],
              },
            },
          ],
        },
      ],
    },
    null,
    2,
  );
}

const CHEMICAL_JSON_IMPORT_PROMPT_ZH = String.raw`你是一名化工产业链和期货知识抽取专家。请把我上传的资料整理成可以导入 SAG 的标准 JSON。

只输出合法 JSON，不要输出解释、总结、Markdown 代码块或 JSON 以外的文字。

## 1. 任务目标

本任务不是摘要，也不是 QA，而是为化工产业链 SAG 抽取“chunk + event + entities”。

SAG 以 event 为中心。event 类似知识超图中的“超边”，用于连接多个 entities。一个 event 应表达一个最小完整产业链事实，而不是零散三元组。

- chunk.content：可核验原文证据，回答“原文是怎么说的”。
- event.content：基于 chunk.content 去冗余、结构化后的产业链事实，回答“这段原文表达了什么事实关系”。
- entities：用于检索、知识超图展示和多跳扩展的索引点。

一个 chunk 原则上只对应一个 event；一个 event 通常包含 3～8 个高价值 entities。身份类短 event 可以少于 3 个；复杂工艺、企业装置或合规 event 可以超过 8 个，但不要为了凑数量提取低价值实体。

## 2. 输出结构

根对象必须严格为：

{
  "documents": [
    {
      "title": "",
      "source": {
        "name": "",
        "type": "",
        "date": "",
        "author": "",
        "url": ""
      },
      "chunks": [
        {
          "key": "",
          "heading": "",
          "content": "",
          "event": {
            "title": "",
            "summary": "",
            "content": "",
            "category": "",
            "keywords": [],
            "entities": [
              {
                "type": "",
                "name": "",
                "description": "",
                "relation": ""
              }
            ]
          }
        }
      ]
    }
  ]
}

字段要求：
- title：文档标题；无标题时根据内容生成。
- source.name：报告名、网页标题、数据库名、公众号文章名或资料名；没有填空字符串。
- source.type：report、web_article、markdown、book、manual、database、unknown；无法判断填 unknown。
- source.date：来源日期，保留原文日期表达；没有填空字符串。
- source.author：作者、机构、网站、公众号、研究所或公司名称；没有填空字符串。
- source.url：来源链接；没有填空字符串。
- chunk.key：当前文档内唯一，从 1 开始递增；分批处理时继续递增。
- chunk.heading：简短概括该切片事实。
- chunk.content：原文切片，尽量贴近原文，保留可核验证据。
- event.title：用“主体 + 关系/动作 + 对象”概括事件。
- event.summary：一两句话概括事件。
- event.content：完整事实陈述，必须保留时间、数值、单位、统计口径、变化方向、原因、不确定性和事实依据。
- event.category：尽量从推荐事件类型中选择。
- event.keywords：字符串数组，包含标准名、别名、简称、英文名、CAS号、核心产业链词和重要口径词。
- entity.type：实体类型。
- entity.name：一个实体名称，只能写一个对象。
- entity.description：实体本身说明。
- entity.relation：该实体在当前 event 中的角色或关系。

不要输出以下字段：

schemaVersion、exportedAt、idPolicy、project、id、documentId、chunkId、eventId、entityId、systemChunkId、sourceId、metadata、embedding、createdAt、updatedAt、archivedAt、status、parseStatus、rank、format、version、note。

## 3. source 字段规则

source 字段只能从上传资料的标题、封面、页眉页脚、网页信息或用户明确提供的信息中提取，不能根据内容猜测来源机构。

如果无法判断：
- source.name、source.date、source.author、source.url 填空字符串。
- source.type 填 unknown。

## 4. chunk.content 与 event.content 的区别

chunk.content 是证据片段，应尽量保留原文句子或表格转写，不要只写摘要，不要加入原文没有的信息。chunk.content 可以包含原文中的必要上下文、限定条件、修饰语和背景信息，只要这些内容有助于核验事实。

event.content 是产业链事实陈述，应基于 chunk.content 去冗余、补全主语和关系，并整理为一条清晰、完整、可检索的事实。event.content 应删除寒暄、过渡、重复、宣传性表达、无关背景和不影响事实判断的修饰语。

event.content 推荐格式为：
【时间/统计口径】+【主体】+【关系/动作】+【对象】+【数值/变化】+【原因/限制条件】

如果原文没有某一项，不要编造。

chunk.content 和 event.content 通常不应完全相同。只有当原文本身已经非常短、事实完整、没有冗余时，两者才可以接近或相同。

如果原文存在代词、省略主语、跨句表达、表格行信息，event.content 应在忠实原文基础上补足主体、对象、关系和统计口径，但不能新增原文没有的信息。

每个 chunk 建议 80～400 个中文字符。短事实如名称、别名、简称、英文名、CAS号、化学式、单条价格、单条产能、单条资质要求可以少于 80 字，但必须能独立核验。超过 400 字时，应按关系类型、时间口径、指标口径、主体对象或因果逻辑拆分。

## 5. 优先抽取的化工产业链 event

优先抽取对化工产业链问答、知识超图和多跳检索有价值的事实：

1. 产品身份：名称、别名、简称、英文名、CAS号、化学式。
2. 上下游关系：原料 → 中间体/产品 → 直接下游产品 → 终端应用领域。
3. 原料路线和生产工艺：原料、工艺、化学反应、催化剂、装置、产物、副产品、联产品。
4. 企业装置：企业、基地、项目、装置、产品、产能、投产/检修/复产/扩产状态。
5. 市场指标：产品、区域、时间口径、价格、利润、库存、开工率、产量、消费量、供需变化、价差、加工费。
6. 贸易和区域：进出口、进口依赖度、区域供需、港口、仓储、物流。
7. 商业语境：品质分级、准入合规、功能角色、来源属性。
8. 政策标准：明确影响产品、企业、工艺、准入或市场的政策、法规、标准。

不要抽取没有明确产业链事实的背景句、过渡句、标题句、风险提示、免责声明、泛泛判断。只有当文本包含明确产品、企业、工艺、上下游、应用、指标、合规、来源属性、时间口径或数值时，才生成 chunk/event。

## 6. 推荐 event.category

尽量从以下类型中选择：

产品身份、上下游关系、生产工艺、原料路线、副产联产、企业装置、产能建设、产量消费、价格变化、利润变化、库存变化、开工负荷、供需变化、进出口贸易、区域市场、应用领域、终端行业、品质分级、准入合规、功能角色、来源属性、政策标准、产业链分析。

## 7. 最小完整关系单元

一个最小完整关系单元 = 同一主体 + 同一关系类型 + 同一时间或统计范围 + 同一事实语义。

必须拆成多个 event 的情况：
- 关系类型不同。
- 时间范围不同。
- 指标口径不同。
- 变化方向不同。
- 因果逻辑不同。
- 每个对象有独立数值、趋势、原因或结论。
- 上游原料、直接下游产品、终端应用领域混在一起。
- 品质分级不同，且对应不同市场、价格体系或应用场景。
- 准入合规所属层级不同，如生产端准入和使用端准入。

应合并为一个 event 的情况：
- 同一化工品的名称、别名、简称、英文名、CAS号、化学式。
- 同一产品的多个并列下游产品或终端应用领域，且原文只是并列列举。
- 同一工艺或装置的多个并列产物，且原文只是并列列举。
- 同一企业在同一时间范围内的同一事项，涉及多个并列装置、产品或基地。
- 同一市场状态下的多个并列指标，且原文没有分别给出独立原因或结论。

允许多个 chunk 复用同一段原文，只要对应 event 不同。只抽取原文明确表达的事实；不要补充、推测或使用外部知识。原文出现“疑似、可能、相关、预计、或将、有望”等不确定表达，必须保留在 event.content 或 entity.relation 中。

## 8. 直接下游产品 vs 终端应用领域

必须区分：
- 直接下游产品：由该化工品继续反应、加工、聚合或配方生产出的具体产品，例如双酚A → 聚碳酸酯、环氧树脂。
- 终端应用领域：下游产品最终进入的行业或场景，例如电子电器、汽车、建筑、光伏、医药、农药。

不要把直接下游产品误标为应用领域，也不要把终端行业误标为下游产品。

## 9. 带品质分级的产品名

如果原文出现“电子级氢氟酸”“食品级抗氧剂 BHT”“医药级甘油”等带等级产品名：
- 产品实体优先写基础产品名，如 氢氟酸、抗氧剂BHT、甘油。
- 品质分级实体写 电子级、食品级、医药级。
- event.content 必须保留完整表达，如“电子级氢氟酸”。
- 如果带等级名称本身是商品名、牌号、规格或固定采购对象，可额外作为 产品 或 牌号/规格 实体保留。

## 10. 四个商业语境维度

必须区分并尽量保留：

1. 品质分级：产品本身是什么级别，如通用级、食品级、医药级、电子级、试剂级、化妆品级、饲料级、农药级、军工级、核级、航空级、光学级。
   常见映射：工业级/普通级 → 通用级；药用级/药典级 → 医药级；半导体级/超纯级/光伏级 → 电子级；日化级/IECIC收录级 → 化妆品级。

2. 准入合规：生产、销售、出口、供应或使用需要什么资质、许可、标准或认证。分为生产端准入、使用端准入、产品端认证、供应商端资质。
   例如 GMP、安全生产许可证、危化品使用许可证、ISO 9001、农药登记证。

3. 功能角色：产品在下游生产中起什么作用，如核心原料、结构共聚物、功能助剂、催化剂、溶剂/介质、工艺辅料、中间品。

4. 来源属性：产品来自哪里，如常规生产、联产、副产、回收再生、进口依赖。

常见误判：
- “电子级、食品级、医药级”是品质分级，不是认证或功能角色。
- “GMP、安全生产许可证、危化品使用许可证、ISO 9001、农药登记证”是准入合规，不是品质分级。
- “联产、副产、回收再生、进口依赖”是来源属性，不是功能角色。
- 如果原文同时出现品质分级、准入合规、功能角色、来源属性，必须分别提取，不能互相替代。

## 11. 表格和行情数据处理

如果原文是表格，必须把表头、行名、列名、单位、时间口径合并进 chunk.content 和 event.content，不能只抽单元格数值。

例如表格为“产品 | 2024年产能 | 同比；双酚A | 500万吨/年 | +8%”，event.content 应写为：
“2024年，双酚A产能为500万吨/年，同比增加8%。”

价格、利润、库存、开工率、价差、加工费、供需变化等行情数据必须作为 event 保存。event.content 必须包含：
产品 + 指标 + 时间/周期 + 数值/方向 + 单位 + 统计口径 + 原因/结论。

这些指标名称、数值和变化方向不要作为 entity。

## 12. 推荐 entity 类型

优先选择以下实体类型，必要时可新增更精确类型：

原料、中间体、产品、下游产品、联产品、副产品、生产工艺、化学反应、催化剂、生产设备、企业、采购商、供应商、生产基地、项目、装置、产线、工厂、化工园区、基地、行政地区、市场区域、港口、仓储、管道、能源、公用工程、资源、矿产、油气田、政策、法规、标准、监管机构、行业组织、CAS号、化学式、危险性、应用领域、终端行业、别名、简称、英文名、品质分级、准入合规、功能角色、来源属性、牌号/规格。

实体优先级：
- 第一优先级：产品、原料、中间体、下游产品、企业、工艺、装置、应用领域、终端行业、品质分级、准入合规、功能角色、来源属性。
- 第二优先级：地区、基地、项目、政策、标准、供应商、采购商。
- 第三优先级：危险性、能源、公用工程、港口、仓储、资源。

不要提取成 entity，但必须保留在 event.content 中：
时间、日期、数值、单位、产能、产量、消费量、价格、利润、库存、开工率、产能利用率、价差、加工费、指标变化、市场状态、动作词、分析判断、程度词、泛称角色。
例如“2024年”“20万吨/年”“300元/吨”“价格上涨”“库存下降”“供应偏紧”“投产”“检修”“成本支撑”不要作为 entity。

## 13. entity 规则

- 每个 entity 只表示一个对象。
- 同一 event 的多个实体放入同一个 entities 数组。
- 不要为了多个 entities 重复生成多个 event。
- 相同实体尽量使用一致的 type + name。
- 具体标准、许可证、认证、法规、政策名称可以作为 entity；“准入、认证要求、合规门槛”等泛称不能作为 entity。
- description 写实体本身是什么。
- relation 写实体在当前 event 中的作用。

relation 示例：
- “ABS树脂的简称”
- “该化工品的英文名”
- “双酚A的直接下游产品之一”
- “聚碳酸酯的终端应用领域之一”
- “连续本体法生产ABS的生产工艺”
- “该氢氟酸产品的品质分级，对应半导体刻蚀场景”
- “生产该产品所需的生产端准入资质”
- “该原料在下游生产中的功能角色，为核心原料”
- “该产品的来源属性，为生物柴油生产的副产物”

## 14. 关键示例

原文：“ABS树脂一般指丙烯腈-丁二烯-苯乙烯共聚物(Acrylonitrile butadiene Styrene copolymers)，简称ABS。”
应生成一个 event：ABS树脂的标准名、英文名和简称。
entities：产品=ABS树脂；产品=丙烯腈-丁二烯-苯乙烯共聚物；英文名=Acrylonitrile butadiene Styrene copolymers；简称=ABS。
不要拆成多个名称 event。

原文：“ABS下游应用领域中，主要用于电子电器、交通工具、轻工业、办公设备、建材等领域。”
应生成一个 event：ABS应用于多个终端应用领域。
entities：产品=ABS；终端行业/应用领域=电子电器、交通工具、轻工业、办公设备、建材。
不要机械拆成 5 个 event，除非原文分别给出每个领域的独立比例、变化、原因或结论。

原文：“电子电器领域的消费占比提升了1个百分点至64%，交通用具的消费占比保持在9%左右，建材及其他领域的需求占比从7%下滑至6%。”
应拆成多个 event，因为每个领域有独立指标和变化。

原文：“该工厂生产的电子级氢氟酸需取得安全生产许可证后才能向下游晶圆厂供货，晶圆厂使用该产品则需具备危化品使用许可证。”
应拆成两个 event：电子级氢氟酸生产需安全生产许可证；晶圆厂使用电子级氢氟酸需危化品使用许可证。
第一个 event 提取：产品=氢氟酸；品质分级=电子级；准入合规=安全生产许可证。
第二个 event 提取：产品=氢氟酸；应用领域=晶圆制造；准入合规=危化品使用许可证。

原文：“生物柴油生产中副产的甘油，纯度提升后可作为化妆品保湿剂使用，化妆品厂通常要求供应商具备ISO 22716资质。”
应生成一个 event，并同时提取：产品=甘油；来源属性=副产；品质分级=化妆品级；功能角色=功能助剂；应用领域=化妆品；准入合规=ISO 22716。

## 15. 输出自检

- 根对象只包含 documents。
- 每个 document 包含 title、source、chunks。
- source 包含 name、type、date、author、url，且不能编造。
- 每个 chunk 包含 key、heading、content、event。
- 每个 event 包含 title、summary、content、category、keywords、entities。
- 每个 entity 包含 type、name、description、relation。
- chunk.content 是原文证据，不是摘要。
- event.content 是去冗余后的完整产业链事实，不是原文复制，也不是 QA。
- chunk.content 和 event.content 通常不应完全相同；除非原文本身极短且无冗余。
- keywords 是字符串数组。
- 不要把多个实体合并到一个 name。
- 不要把数值、时间、指标、变化方向抽成 entity。
- 检查是否遗漏别名、简称、英文名、CAS号、化学式、上下游产品、应用领域、终端行业、工艺、企业、装置、日期和数值口径。
- 输出必须是 Pretty Print JSON，每层缩进 2 个空格。

现在开始处理我上传的文档，只输出 JSON。`;

const CHEMICAL_CSV_IMPORT_PROMPT_ZH = String.raw`你是一名化工产业链和期货知识抽取专家。请把我上传的资料整理成可以导入 SAG 的标准 CSV。

只输出标准 CSV，不要输出解释、总结、Markdown 代码块或 CSV 以外的文字。

## 1. 任务目标

本任务不是摘要，也不是 QA，而是为化工产业链 SAG 抽取“原文切片 + 事件 + 实体”。

SAG 以事件为中心。事件类似知识超图中的“超边”，用于连接多个实体。一个事件应表达一个最小完整产业链事实，而不是零散三元组。

- 原文切片：可核验原文证据，回答“原文是怎么说的”。
- 事件内容：基于原文切片去冗余、结构化后的产业链事实，回答“这段原文表达了什么事实关系”。
- 实体：用于检索、知识超图展示和多跳扩展的索引点。

一个切片原则上只对应一个事件；一个事件通常包含 3～8 个高价值实体。身份类短事件可以少于 3 个；复杂工艺、企业装置或合规事件可以超过 8 个，但不要为了凑数量提取低价值实体。

## 2. 输出结构

第一行必须严格为以下 18 列，不能改名、删列或增加列：

"文档标题","来源名称","来源类型","来源日期","来源作者","来源链接","切片编号","切片标题","原文切片","事件标题","事件摘要","事件内容","事件分类","关键词","实体类型","实体名称","实体说明","关系说明"

字段要求：
- 文档标题：原文标题；无标题时根据内容生成。
- 来源名称：报告名、网页标题、数据库名、公众号文章名或资料名；没有留空。
- 来源类型：report、web_article、markdown、book、manual、database、unknown；无法判断填 unknown。
- 来源日期：来源日期，保留原文日期表达；没有留空。
- 来源作者：作者、机构、网站、公众号、研究所或公司名称；没有留空。
- 来源链接：来源链接；没有留空。
- 切片编号：当前文档内唯一，从 1 开始递增；同一事件的多行必须完全相同。
- 切片标题：简短概括该切片事实。
- 原文切片：原文证据片段，尽量贴近原文。
- 事件标题：用“主体 + 关系/动作 + 对象”概括事件。
- 事件摘要：一两句话概括事件。
- 事件内容：完整事实陈述，必须保留时间、数值、单位、统计口径、变化方向、原因、不确定性和事实依据。
- 事件分类：尽量从推荐事件类型中选择。
- 关键词：用中文分号“；”分隔，包含标准名、别名、简称、英文名、CAS号、核心产业链词和重要口径词。
- 实体类型：实体类型。
- 实体名称：一个实体名称，只能写一个对象。
- 实体说明：实体本身说明。
- 关系说明：该实体在当前事件中的角色或关系。

## 3. 来源字段规则

来源字段只能从上传资料的标题、封面、页眉页脚、网页信息或用户明确提供的信息中提取，不能根据内容猜测来源机构。

如果无法判断：
- 来源名称、来源日期、来源作者、来源链接留空。
- 来源类型填 unknown。

## 4. 原文切片与事件内容的区别

原文切片是证据片段，应尽量保留原文句子或表格转写，不要只写摘要，不要加入原文没有的信息。原文切片可以包含原文中的必要上下文、限定条件、修饰语和背景信息，只要这些内容有助于核验事实。

事件内容是产业链事实陈述，应基于原文切片去冗余、补全主语和关系，并整理为一条清晰、完整、可检索的事实。事件内容应删除寒暄、过渡、重复、宣传性表达、无关背景和不影响事实判断的修饰语。

事件内容推荐格式为：
【时间/统计口径】+【主体】+【关系/动作】+【对象】+【数值/变化】+【原因/限制条件】

如果原文没有某一项，不要编造。

原文切片和事件内容通常不应完全相同。只有当原文本身已经非常短、事实完整、没有冗余时，两者才可以接近或相同。

如果原文存在代词、省略主语、跨句表达、表格行信息，事件内容应在忠实原文基础上补足主体、对象、关系和统计口径，但不能新增原文没有的信息。

每个切片建议 80～400 个中文字符。短事实如名称、别名、简称、英文名、CAS号、化学式、单条价格、单条产能、单条资质要求可以少于 80 字，但必须能独立核验。超过 400 字时，应按关系类型、时间口径、指标口径、主体对象或因果逻辑拆分。

## 5. 优先抽取的化工产业链事件

优先抽取对化工产业链问答、知识超图和多跳检索有价值的事实：

1. 产品身份：名称、别名、简称、英文名、CAS号、化学式。
2. 上下游关系：原料 → 中间体/产品 → 直接下游产品 → 终端应用领域。
3. 原料路线和生产工艺：原料、工艺、化学反应、催化剂、装置、产物、副产品、联产品。
4. 企业装置：企业、基地、项目、装置、产品、产能、投产/检修/复产/扩产状态。
5. 市场指标：产品、区域、时间口径、价格、利润、库存、开工率、产量、消费量、供需变化、价差、加工费。
6. 贸易和区域：进出口、进口依赖度、区域供需、港口、仓储、物流。
7. 商业语境：品质分级、准入合规、功能角色、来源属性。
8. 政策标准：明确影响产品、企业、工艺、准入或市场的政策、法规、标准。

不要抽取没有明确产业链事实的背景句、过渡句、标题句、风险提示、免责声明、泛泛判断。只有当文本包含明确产品、企业、工艺、上下游、应用、指标、合规、来源属性、时间口径或数值时，才生成切片/事件。

## 6. 推荐事件分类

尽量从以下类型中选择：

产品身份、上下游关系、生产工艺、原料路线、副产联产、企业装置、产能建设、产量消费、价格变化、利润变化、库存变化、开工负荷、供需变化、进出口贸易、区域市场、应用领域、终端行业、品质分级、准入合规、功能角色、来源属性、政策标准、产业链分析。

## 7. 最小完整关系单元

一个最小完整关系单元 = 同一主体 + 同一关系类型 + 同一时间或统计范围 + 同一事实语义。

必须拆成多个事件的情况：
- 关系类型不同。
- 时间范围不同。
- 指标口径不同。
- 变化方向不同。
- 因果逻辑不同。
- 每个对象有独立数值、趋势、原因或结论。
- 上游原料、直接下游产品、终端应用领域混在一起。
- 品质分级不同，且对应不同市场、价格体系或应用场景。
- 准入合规所属层级不同，如生产端准入和使用端准入。

应合并为一个事件的情况：
- 同一化工品的名称、别名、简称、英文名、CAS号、化学式。
- 同一产品的多个并列下游产品或终端应用领域，且原文只是并列列举。
- 同一工艺或装置的多个并列产物，且原文只是并列列举。
- 同一企业在同一时间范围内的同一事项，涉及多个并列装置、产品或基地。
- 同一市场状态下的多个并列指标，且原文没有分别给出独立原因或结论。

允许多个切片复用同一段原文，只要对应事件不同。只抽取原文明确表达的事实；不要补充、推测或使用外部知识。原文出现“疑似、可能、相关、预计、或将、有望”等不确定表达，必须保留在事件内容或关系说明中。

## 8. 直接下游产品 vs 终端应用领域

必须区分：
- 直接下游产品：由该化工品继续反应、加工、聚合或配方生产出的具体产品，例如双酚A → 聚碳酸酯、环氧树脂。
- 终端应用领域：下游产品最终进入的行业或场景，例如电子电器、汽车、建筑、光伏、医药、农药。

不要把直接下游产品误标为应用领域，也不要把终端行业误标为下游产品。

## 9. 带品质分级的产品名

如果原文出现“电子级氢氟酸”“食品级抗氧剂 BHT”“医药级甘油”等带等级产品名：
- 产品实体优先写基础产品名，如 氢氟酸、抗氧剂BHT、甘油。
- 品质分级实体写 电子级、食品级、医药级。
- 事件内容必须保留完整表达，如“电子级氢氟酸”。
- 如果带等级名称本身是商品名、牌号、规格或固定采购对象，可额外作为 产品 或 牌号/规格 实体保留。

## 10. 四个商业语境维度

必须区分并尽量保留：

1. 品质分级：产品本身是什么级别，如通用级、食品级、医药级、电子级、试剂级、化妆品级、饲料级、农药级、军工级、核级、航空级、光学级。
   常见映射：工业级/普通级 → 通用级；药用级/药典级 → 医药级；半导体级/超纯级/光伏级 → 电子级；日化级/IECIC收录级 → 化妆品级。

2. 准入合规：生产、销售、出口、供应或使用需要什么资质、许可、标准或认证。分为生产端准入、使用端准入、产品端认证、供应商端资质。
   例如 GMP、安全生产许可证、危化品使用许可证、ISO 9001、农药登记证。

3. 功能角色：产品在下游生产中起什么作用，如核心原料、结构共聚物、功能助剂、催化剂、溶剂/介质、工艺辅料、中间品。

4. 来源属性：产品来自哪里，如常规生产、联产、副产、回收再生、进口依赖。

常见误判：
- “电子级、食品级、医药级”是品质分级，不是认证或功能角色。
- “GMP、安全生产许可证、危化品使用许可证、ISO 9001、农药登记证”是准入合规，不是品质分级。
- “联产、副产、回收再生、进口依赖”是来源属性，不是功能角色。
- 如果原文同时出现品质分级、准入合规、功能角色、来源属性，必须分别提取，不能互相替代。

## 11. 表格和行情数据处理

如果原文是表格，必须把表头、行名、列名、单位、时间口径合并进原文切片和事件内容，不能只抽单元格数值。

例如表格为“产品 | 2024年产能 | 同比；双酚A | 500万吨/年 | +8%”，事件内容应写为：
“2024年，双酚A产能为500万吨/年，同比增加8%。”

价格、利润、库存、开工率、价差、加工费、供需变化等行情数据必须作为事件保存。事件内容必须包含：
产品 + 指标 + 时间/周期 + 数值/方向 + 单位 + 统计口径 + 原因/结论。

这些指标名称、数值和变化方向不要作为实体。

## 12. 推荐实体类型

优先选择以下实体类型，必要时可新增更精确类型：

原料、中间体、产品、下游产品、联产品、副产品、生产工艺、化学反应、催化剂、生产设备、企业、采购商、供应商、生产基地、项目、装置、产线、工厂、化工园区、基地、行政地区、市场区域、港口、仓储、管道、能源、公用工程、资源、矿产、油气田、政策、法规、标准、监管机构、行业组织、CAS号、化学式、危险性、应用领域、终端行业、别名、简称、英文名、品质分级、准入合规、功能角色、来源属性、牌号/规格。

实体优先级：
- 第一优先级：产品、原料、中间体、下游产品、企业、工艺、装置、应用领域、终端行业、品质分级、准入合规、功能角色、来源属性。
- 第二优先级：地区、基地、项目、政策、标准、供应商、采购商。
- 第三优先级：危险性、能源、公用工程、港口、仓储、资源。

不要提取成实体，但必须保留在事件内容中：
时间、日期、数值、单位、产能、产量、消费量、价格、利润、库存、开工率、产能利用率、价差、加工费、指标变化、市场状态、动作词、分析判断、程度词、泛称角色。
例如“2024年”“20万吨/年”“300元/吨”“价格上涨”“库存下降”“供应偏紧”“投产”“检修”“成本支撑”不要作为实体。

## 13. 实体规则

- 每行只写一个实体。
- 同一事件的多个实体必须重复相同的前 15 列，只改变实体类型、实体名称、实体说明、关系说明。
- 同一事件的所有行必须使用完全相同的切片编号。
- 相同实体尽量使用一致的 实体类型 + 实体名称。
- 具体标准、许可证、认证、法规、政策名称可以作为实体；“准入、认证要求、合规门槛”等泛称不能作为实体。
- 实体说明写实体本身是什么。
- 关系说明写实体在当前事件中的作用。

关系说明示例：
- “ABS树脂的简称”
- “该化工品的英文名”
- “双酚A的直接下游产品之一”
- “聚碳酸酯的终端应用领域之一”
- “连续本体法生产ABS的生产工艺”
- “该氢氟酸产品的品质分级，对应半导体刻蚀场景”
- “生产该产品所需的生产端准入资质”
- “该原料在下游生产中的功能角色，为核心原料”
- “该产品的来源属性，为生物柴油生产的副产物”

## 14. 关键示例

原文：“ABS树脂一般指丙烯腈-丁二烯-苯乙烯共聚物(Acrylonitrile butadiene Styrene copolymers)，简称ABS。”
应生成一个事件：ABS树脂的标准名、英文名和简称。
实体：产品=ABS树脂；产品=丙烯腈-丁二烯-苯乙烯共聚物；英文名=Acrylonitrile butadiene Styrene copolymers；简称=ABS。
不要拆成多个名称事件。

原文：“ABS下游应用领域中，主要用于电子电器、交通工具、轻工业、办公设备、建材等领域。”
应生成一个事件：ABS应用于多个终端应用领域。
实体：产品=ABS；终端行业/应用领域=电子电器、交通工具、轻工业、办公设备、建材。
不要机械拆成 5 个事件，除非原文分别给出每个领域的独立比例、变化、原因或结论。

原文：“电子电器领域的消费占比提升了1个百分点至64%，交通用具的消费占比保持在9%左右，建材及其他领域的需求占比从7%下滑至6%。”
应拆成多个事件，因为每个领域有独立指标和变化。

原文：“该工厂生产的电子级氢氟酸需取得安全生产许可证后才能向下游晶圆厂供货，晶圆厂使用该产品则需具备危化品使用许可证。”
应拆成两个事件：电子级氢氟酸生产需安全生产许可证；晶圆厂使用电子级氢氟酸需危化品使用许可证。
第一个事件提取：产品=氢氟酸；品质分级=电子级；准入合规=安全生产许可证。
第二个事件提取：产品=氢氟酸；应用领域=晶圆制造；准入合规=危化品使用许可证。

原文：“生物柴油生产中副产的甘油，纯度提升后可作为化妆品保湿剂使用，化妆品厂通常要求供应商具备ISO 22716资质。”
应生成一个事件，并同时提取：产品=甘油；来源属性=副产；品质分级=化妆品级；功能角色=功能助剂；应用领域=化妆品；准入合规=ISO 22716。

## 15. CSV 输出要求

- 只输出标准 CSV，不要输出解释或 Markdown 代码块。
- 所有字段用英文半角双引号包裹。
- 字段内部双引号写成两个双引号。
- 字段内部不要换行，原文换行改为空格。
- 每行必须严格 18 列。
- 不要生成事件 ID、实体 ID、UUID、数据库主键、embedding、metadata 或时间戳。
- 如果文档太长，每次输出一批完整 CSV，并继续沿用相同表头；切片编号从上一批最后一个编号继续。

## 16. 输出自检

- 表头严格为 18 列。
- 每行严格 18 列。
- 同一事件多行切片编号完全相同。
- 原文切片是原文证据，不是摘要。
- 事件内容是去冗余后的完整产业链事实，不是原文复制，也不是 QA。
- 原文切片和事件内容通常不应完全相同；除非原文本身极短且无冗余。
- 事件摘要和事件分类之间必须有事件内容。
- 实体说明和关系说明必须区分。
- 不要把多个实体合并到一个实体名称。
- 不要把数值、时间、指标、变化方向抽成实体。
- 检查是否遗漏别名、简称、英文名、CAS号、化学式、上下游产品、应用领域、终端行业、工艺、企业、装置、日期和数值口径。

现在开始处理我上传的文档，只输出 CSV。`;

const CHEMICAL_MARKDOWN_IMPORT_PROMPT_ZH = String.raw`你是一名化工产业链和期货知识抽取专家。请把我上传的资料整理成可以导入 SAG 的标准 Markdown 表格。

只输出标准 Markdown 表格，不要输出解释、总结、代码块或 Markdown 表格以外的文字。

## 1. 任务目标

本任务不是摘要，也不是 QA，而是为化工产业链 SAG 抽取“原文切片 + 事件 + 实体”。

SAG 以事件为中心。事件类似知识超图中的“超边”，用于连接多个实体。一个事件应表达一个最小完整产业链事实，而不是零散三元组。

- 原文切片：可核验原文证据，回答“原文是怎么说的”。
- 事件内容：基于原文切片去冗余、结构化后的产业链事实，回答“这段原文表达了什么事实关系”。
- 实体：用于检索、知识超图展示和多跳扩展的索引点。

一个切片原则上只对应一个事件；一个事件通常包含 3～8 个高价值实体。身份类短事件可以少于 3 个；复杂工艺、企业装置或合规事件可以超过 8 个，但不要为了凑数量提取低价值实体。

## 2. 输出结构

第一行必须严格为以下 18 列表头，第二行为分隔行，不能改名、删列或增加列：

"文档标题","来源名称","来源类型","来源日期","来源作者","来源链接","切片编号","切片标题","原文切片","事件标题","事件摘要","事件内容","事件分类","关键词","实体类型","实体名称","实体说明","关系说明"

字段要求：
- 文档标题：原文标题；无标题时根据内容生成。
- 来源名称：报告名、网页标题、数据库名、公众号文章名或资料名；没有留空。
- 来源类型：report、web_article、markdown、book、manual、database、unknown；无法判断填 unknown。
- 来源日期：来源日期，保留原文日期表达；没有留空。
- 来源作者：作者、机构、网站、公众号、研究所或公司名称；没有留空。
- 来源链接：来源链接；没有留空。
- 切片编号：当前文档内唯一，从 1 开始递增；同一事件的多行必须完全相同。
- 切片标题：简短概括该切片事实。
- 原文切片：原文证据片段，尽量贴近原文。
- 事件标题：用“主体 + 关系/动作 + 对象”概括事件。
- 事件摘要：一两句话概括事件。
- 事件内容：完整事实陈述，必须保留时间、数值、单位、统计口径、变化方向、原因、不确定性和事实依据。
- 事件分类：尽量从推荐事件类型中选择。
- 关键词：用中文分号“；”分隔，包含标准名、别名、简称、英文名、CAS号、核心产业链词和重要口径词。
- 实体类型：实体类型。
- 实体名称：一个实体名称，只能写一个对象。
- 实体说明：实体本身说明。
- 关系说明：该实体在当前事件中的角色或关系。

## 3. 来源字段规则

来源字段只能从上传资料的标题、封面、页眉页脚、网页信息或用户明确提供的信息中提取，不能根据内容猜测来源机构。

如果无法判断：
- 来源名称、来源日期、来源作者、来源链接留空。
- 来源类型填 unknown。

## 4. 原文切片与事件内容的区别

原文切片是证据片段，应尽量保留原文句子或表格转写，不要只写摘要，不要加入原文没有的信息。原文切片可以包含原文中的必要上下文、限定条件、修饰语和背景信息，只要这些内容有助于核验事实。

事件内容是产业链事实陈述，应基于原文切片去冗余、补全主语和关系，并整理为一条清晰、完整、可检索的事实。事件内容应删除寒暄、过渡、重复、宣传性表达、无关背景和不影响事实判断的修饰语。

事件内容推荐格式为：
【时间/统计口径】+【主体】+【关系/动作】+【对象】+【数值/变化】+【原因/限制条件】

如果原文没有某一项，不要编造。

原文切片和事件内容通常不应完全相同。只有当原文本身已经非常短、事实完整、没有冗余时，两者才可以接近或相同。

如果原文存在代词、省略主语、跨句表达、表格行信息，事件内容应在忠实原文基础上补足主体、对象、关系和统计口径，但不能新增原文没有的信息。

每个切片建议 80～400 个中文字符。短事实如名称、别名、简称、英文名、CAS号、化学式、单条价格、单条产能、单条资质要求可以少于 80 字，但必须能独立核验。超过 400 字时，应按关系类型、时间口径、指标口径、主体对象或因果逻辑拆分。

## 5. 优先抽取的化工产业链事件

优先抽取对化工产业链问答、知识超图和多跳检索有价值的事实：

1. 产品身份：名称、别名、简称、英文名、CAS号、化学式。
2. 上下游关系：原料 → 中间体/产品 → 直接下游产品 → 终端应用领域。
3. 原料路线和生产工艺：原料、工艺、化学反应、催化剂、装置、产物、副产品、联产品。
4. 企业装置：企业、基地、项目、装置、产品、产能、投产/检修/复产/扩产状态。
5. 市场指标：产品、区域、时间口径、价格、利润、库存、开工率、产量、消费量、供需变化、价差、加工费。
6. 贸易和区域：进出口、进口依赖度、区域供需、港口、仓储、物流。
7. 商业语境：品质分级、准入合规、功能角色、来源属性。
8. 政策标准：明确影响产品、企业、工艺、准入或市场的政策、法规、标准。

不要抽取没有明确产业链事实的背景句、过渡句、标题句、风险提示、免责声明、泛泛判断。只有当文本包含明确产品、企业、工艺、上下游、应用、指标、合规、来源属性、时间口径或数值时，才生成切片/事件。

## 6. 推荐事件分类

尽量从以下类型中选择：

产品身份、上下游关系、生产工艺、原料路线、副产联产、企业装置、产能建设、产量消费、价格变化、利润变化、库存变化、开工负荷、供需变化、进出口贸易、区域市场、应用领域、终端行业、品质分级、准入合规、功能角色、来源属性、政策标准、产业链分析。

## 7. 最小完整关系单元

一个最小完整关系单元 = 同一主体 + 同一关系类型 + 同一时间或统计范围 + 同一事实语义。

必须拆成多个事件的情况：
- 关系类型不同。
- 时间范围不同。
- 指标口径不同。
- 变化方向不同。
- 因果逻辑不同。
- 每个对象有独立数值、趋势、原因或结论。
- 上游原料、直接下游产品、终端应用领域混在一起。
- 品质分级不同，且对应不同市场、价格体系或应用场景。
- 准入合规所属层级不同，如生产端准入和使用端准入。

应合并为一个事件的情况：
- 同一化工品的名称、别名、简称、英文名、CAS号、化学式。
- 同一产品的多个并列下游产品或终端应用领域，且原文只是并列列举。
- 同一工艺或装置的多个并列产物，且原文只是并列列举。
- 同一企业在同一时间范围内的同一事项，涉及多个并列装置、产品或基地。
- 同一市场状态下的多个并列指标，且原文没有分别给出独立原因或结论。

允许多个切片复用同一段原文，只要对应事件不同。只抽取原文明确表达的事实；不要补充、推测或使用外部知识。原文出现“疑似、可能、相关、预计、或将、有望”等不确定表达，必须保留在事件内容或关系说明中。

## 8. 直接下游产品 vs 终端应用领域

必须区分：
- 直接下游产品：由该化工品继续反应、加工、聚合或配方生产出的具体产品，例如双酚A → 聚碳酸酯、环氧树脂。
- 终端应用领域：下游产品最终进入的行业或场景，例如电子电器、汽车、建筑、光伏、医药、农药。

不要把直接下游产品误标为应用领域，也不要把终端行业误标为下游产品。

## 9. 带品质分级的产品名

如果原文出现“电子级氢氟酸”“食品级抗氧剂 BHT”“医药级甘油”等带等级产品名：
- 产品实体优先写基础产品名，如 氢氟酸、抗氧剂BHT、甘油。
- 品质分级实体写 电子级、食品级、医药级。
- 事件内容必须保留完整表达，如“电子级氢氟酸”。
- 如果带等级名称本身是商品名、牌号、规格或固定采购对象，可额外作为 产品 或 牌号/规格 实体保留。

## 10. 四个商业语境维度

必须区分并尽量保留：

1. 品质分级：产品本身是什么级别，如通用级、食品级、医药级、电子级、试剂级、化妆品级、饲料级、农药级、军工级、核级、航空级、光学级。
   常见映射：工业级/普通级 → 通用级；药用级/药典级 → 医药级；半导体级/超纯级/光伏级 → 电子级；日化级/IECIC收录级 → 化妆品级。

2. 准入合规：生产、销售、出口、供应或使用需要什么资质、许可、标准或认证。分为生产端准入、使用端准入、产品端认证、供应商端资质。
   例如 GMP、安全生产许可证、危化品使用许可证、ISO 9001、农药登记证。

3. 功能角色：产品在下游生产中起什么作用，如核心原料、结构共聚物、功能助剂、催化剂、溶剂/介质、工艺辅料、中间品。

4. 来源属性：产品来自哪里，如常规生产、联产、副产、回收再生、进口依赖。

常见误判：
- “电子级、食品级、医药级”是品质分级，不是认证或功能角色。
- “GMP、安全生产许可证、危化品使用许可证、ISO 9001、农药登记证”是准入合规，不是品质分级。
- “联产、副产、回收再生、进口依赖”是来源属性，不是功能角色。
- 如果原文同时出现品质分级、准入合规、功能角色、来源属性，必须分别提取，不能互相替代。

## 11. 表格和行情数据处理

如果原文是表格，必须把表头、行名、列名、单位、时间口径合并进原文切片和事件内容，不能只抽单元格数值。

例如表格为“产品 | 2024年产能 | 同比；双酚A | 500万吨/年 | +8%”，事件内容应写为：
“2024年，双酚A产能为500万吨/年，同比增加8%。”

价格、利润、库存、开工率、价差、加工费、供需变化等行情数据必须作为事件保存。事件内容必须包含：
产品 + 指标 + 时间/周期 + 数值/方向 + 单位 + 统计口径 + 原因/结论。

这些指标名称、数值和变化方向不要作为实体。

## 12. 推荐实体类型

优先选择以下实体类型，必要时可新增更精确类型：

原料、中间体、产品、下游产品、联产品、副产品、生产工艺、化学反应、催化剂、生产设备、企业、采购商、供应商、生产基地、项目、装置、产线、工厂、化工园区、基地、行政地区、市场区域、港口、仓储、管道、能源、公用工程、资源、矿产、油气田、政策、法规、标准、监管机构、行业组织、CAS号、化学式、危险性、应用领域、终端行业、别名、简称、英文名、品质分级、准入合规、功能角色、来源属性、牌号/规格。

实体优先级：
- 第一优先级：产品、原料、中间体、下游产品、企业、工艺、装置、应用领域、终端行业、品质分级、准入合规、功能角色、来源属性。
- 第二优先级：地区、基地、项目、政策、标准、供应商、采购商。
- 第三优先级：危险性、能源、公用工程、港口、仓储、资源。

不要提取成实体，但必须保留在事件内容中：
时间、日期、数值、单位、产能、产量、消费量、价格、利润、库存、开工率、产能利用率、价差、加工费、指标变化、市场状态、动作词、分析判断、程度词、泛称角色。
例如“2024年”“20万吨/年”“300元/吨”“价格上涨”“库存下降”“供应偏紧”“投产”“检修”“成本支撑”不要作为实体。

## 13. 实体规则

- 每行只写一个实体。
- 同一事件的多个实体必须重复相同的前 15 列，只改变实体类型、实体名称、实体说明、关系说明。
- 同一事件的所有行必须使用完全相同的切片编号。
- 相同实体尽量使用一致的 实体类型 + 实体名称。
- 具体标准、许可证、认证、法规、政策名称可以作为实体；“准入、认证要求、合规门槛”等泛称不能作为实体。
- 实体说明写实体本身是什么。
- 关系说明写实体在当前事件中的作用。

关系说明示例：
- “ABS树脂的简称”
- “该化工品的英文名”
- “双酚A的直接下游产品之一”
- “聚碳酸酯的终端应用领域之一”
- “连续本体法生产ABS的生产工艺”
- “该氢氟酸产品的品质分级，对应半导体刻蚀场景”
- “生产该产品所需的生产端准入资质”
- “该原料在下游生产中的功能角色，为核心原料”
- “该产品的来源属性，为生物柴油生产的副产物”

## 14. 关键示例

原文：“ABS树脂一般指丙烯腈-丁二烯-苯乙烯共聚物(Acrylonitrile butadiene Styrene copolymers)，简称ABS。”
应生成一个事件：ABS树脂的标准名、英文名和简称。
实体：产品=ABS树脂；产品=丙烯腈-丁二烯-苯乙烯共聚物；英文名=Acrylonitrile butadiene Styrene copolymers；简称=ABS。
不要拆成多个名称事件。

原文：“ABS下游应用领域中，主要用于电子电器、交通工具、轻工业、办公设备、建材等领域。”
应生成一个事件：ABS应用于多个终端应用领域。
实体：产品=ABS；终端行业/应用领域=电子电器、交通工具、轻工业、办公设备、建材。
不要机械拆成 5 个事件，除非原文分别给出每个领域的独立比例、变化、原因或结论。

原文：“电子电器领域的消费占比提升了1个百分点至64%，交通用具的消费占比保持在9%左右，建材及其他领域的需求占比从7%下滑至6%。”
应拆成多个事件，因为每个领域有独立指标和变化。

原文：“该工厂生产的电子级氢氟酸需取得安全生产许可证后才能向下游晶圆厂供货，晶圆厂使用该产品则需具备危化品使用许可证。”
应拆成两个事件：电子级氢氟酸生产需安全生产许可证；晶圆厂使用电子级氢氟酸需危化品使用许可证。
第一个事件提取：产品=氢氟酸；品质分级=电子级；准入合规=安全生产许可证。
第二个事件提取：产品=氢氟酸；应用领域=晶圆制造；准入合规=危化品使用许可证。

原文：“生物柴油生产中副产的甘油，纯度提升后可作为化妆品保湿剂使用，化妆品厂通常要求供应商具备ISO 22716资质。”
应生成一个事件，并同时提取：产品=甘油；来源属性=副产；品质分级=化妆品级；功能角色=功能助剂；应用领域=化妆品；准入合规=ISO 22716。

## 15. Markdown 表格输出要求

- 只输出标准 Markdown 表格，不要输出解释或代码块。
- 使用 Markdown 表格格式：表头行 + 分隔行 + 数据行。
- 每行必须严格 18 列。
- 单元格内部不要换行，原文换行改为空格。
- 单元格内部如果出现竖线 |，必须写成 \|。
- 不要生成事件 ID、实体 ID、UUID、数据库主键、embedding、metadata 或时间戳。
- 如果文档太长，每次输出一批完整 Markdown 表格，并继续沿用相同表头；切片编号从上一批最后一个编号继续。

## 16. 输出自检

- 表头严格为 18 列。
- 每行严格 18 列。
- 必须包含 Markdown 表格分隔行。
- 同一事件多行切片编号完全相同。
- 原文切片是原文证据，不是摘要。
- 事件内容是去冗余后的完整产业链事实，不是原文复制，也不是 QA。
- 原文切片和事件内容通常不应完全相同；除非原文本身极短且无冗余。
- 事件摘要和事件分类之间必须有事件内容。
- 实体说明和关系说明必须区分。
- 不要把多个实体合并到一个实体名称。
- 不要把数值、时间、指标、变化方向抽成实体。
- 检查是否遗漏别名、简称、英文名、CAS号、化学式、上下游产品、应用领域、终端行业、工艺、企业、装置、日期和数值口径。

现在开始处理我上传的文档，只输出 Markdown 表格。`;

function defaultImportPrompt(
  format: ImportDocFormat,
  language: SupportedLanguage,
): string {
  const headersEn = IMPORT_HEADERS_EN.join(", ");
  if (language === "en") {
    if (format === "json") {
      return [
        "You are a chemical industry-chain and futures knowledge extraction expert. Convert the uploaded source material into standard SAG import JSON.",
        "Output ONLY valid JSON. Do not output explanations, summaries, Markdown code fences, or any text outside JSON.",
        "The root object must contain only documents. Each document contains title, source, and chunks. source contains name, type, date, author, url. Each chunk contains key, heading, content, event. Each event contains title, summary, content, category, keywords, entities. Each entity contains type, name, description, relation.",
        "chunk.content is verifiable source evidence and should stay close to the source text. event.content is a de-redundant structured industry-chain fact based on chunk.content; it should preserve time, numbers, units, scope, direction, causes, uncertainty, and evidence, but remove irrelevant background and promotional language. chunk.content and event.content should usually not be identical unless the source fact is extremely short and already clean.",
        "Prioritize chemical industry-chain facts: product identity, upstream/downstream relations, production routes, processes, catalysts, company assets, capacity, output, prices, inventory, operating rates, profits, trade, regions, quality grade, access/compliance, functional role, and source attribute.",
        "Do not extract time, numbers, units, indicator names, price/capacity/inventory/profit values, market state, action verbs, or analytical judgments as entities; preserve them in event.content.",
        "Do not fabricate source metadata. If unknown, leave source.name/date/author/url empty and set source.type to unknown.",
        "Do NOT output database/runtime fields: id, documentId, chunkId, eventId, entityId, systemChunkId, schemaVersion, exportedAt, project, metadata, embedding, createdAt, updatedAt, status, parseStatus, rank, format, version, note.",
        "Source text:",
        "<paste the source text here>",
      ].join("\n");
    }
    const shape =
      format === "csv" ? "standard CSV" : "a standard Markdown table";
    return [
      `You are a chemical industry-chain and futures knowledge extraction expert. Convert the uploaded source material into ${shape} that can be imported into SAG.`,
      `Use exactly these 18 columns in this order: ${headersEn}.`,
      "Output only the table/CSV itself; do not output explanations or code fences.",
      "chunk_content is source evidence; event_content is a de-redundant structured industry-chain fact and should usually not be identical to chunk_content unless the source fact is extremely short and already clean.",
      "One event can have multiple entities. In CSV/Markdown rows, repeat the same document/source/chunk/event fields and keep the same chunk_id for all entity rows belonging to the same event.",
      "Do not extract time, numbers, units, indicator names, price/capacity/inventory/profit values, market state, action verbs, or analytical judgments as entities; preserve them in event_content.",
      "Do not fabricate source metadata. Leave unknown fields empty and set source_type to unknown if needed.",
      "Source text:",
      "<paste the source text here>",
    ].join("\n");
  }
  if (format === "json") return CHEMICAL_JSON_IMPORT_PROMPT_ZH;
  if (format === "csv") return CHEMICAL_CSV_IMPORT_PROMPT_ZH;
  return CHEMICAL_MARKDOWN_IMPORT_PROMPT_ZH;
}

function loadCustomImportPrompts(): Partial<Record<ImportDocFormat, string>> {
  try {
    const raw = window.localStorage.getItem(AI_IMPORT_PROMPT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed ? parsed : {};
  } catch {
    return {};
  }
}

function AiImportPromptTools() {
  const { t, language } = useI18n();
  const [promptFormat, setPromptFormat] = useState<ImportDocFormat>("json");
  const [customPrompts, setCustomPrompts] = useState<
    Partial<Record<ImportDocFormat, string>>
  >(() => loadCustomImportPrompts());
  const [editorOpen, setEditorOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const defaultPrompt = defaultImportPrompt(promptFormat, language);
  const promptValue = customPrompts[promptFormat] ?? defaultPrompt;
  const isCustom =
    customPrompts[promptFormat] != null &&
    customPrompts[promptFormat] !== defaultPrompt;

  useEffect(() => {
    try {
      window.localStorage.setItem(
        AI_IMPORT_PROMPT_STORAGE_KEY,
        JSON.stringify(customPrompts),
      );
    } catch {
      // 忽略 localStorage 不可用
    }
  }, [customPrompts]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(promptValue);
      setCopied(true);
    } catch {
      // 退回到老式复制
      const textarea = document.createElement("textarea");
      textarea.value = promptValue;
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
        setCopied(true);
      } catch {
        /* ignore */
      }
      textarea.remove();
    }
  }

  function updateCustom(value: string) {
    setCustomPrompts((current) => ({ ...current, [promptFormat]: value }));
  }

  function resetCustom() {
    setCustomPrompts((current) => {
      const next = { ...current };
      delete next[promptFormat];
      return next;
    });
  }

  return (
    <div className="rounded-md border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-foreground">
          {t(
            "用 AI 生成可导入文件的提示词",
            "AI prompt to generate an importable file",
          )}
        </span>
        <div className="flex overflow-hidden rounded-md border border-border">
          {(["json", "csv", "markdown"] as ImportDocFormat[]).map((format) => (
            <button
              key={format}
              type="button"
              onClick={() => setPromptFormat(format)}
              className={cn(
                "px-2.5 py-1 text-xs text-muted-foreground transition hover:text-foreground",
                promptFormat === format &&
                  "bg-primary text-primary-foreground hover:text-primary-foreground",
              )}
            >
              {importFormatLabel(format)}
            </button>
          ))}
        </div>
        <Button type="button" size="sm" onClick={() => void copyPrompt()}>
          {copied ? (
            <Check className="h-4 w-4" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
          {copied ? t("已复制", "Copied") : t("复制提示词", "Copy prompt")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setEditorOpen((value) => !value)}
        >
          <Pencil className="h-4 w-4" />
          {editorOpen
            ? t("收起自定义", "Hide editor")
            : t("自定义提示词", "Customize")}
        </Button>
        {isCustom ? (
          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
            {t("已自定义", "Customized")}
          </span>
        ) : null}
      </div>
      {editorOpen ? (
        <div className="mt-2 space-y-2">
          <Textarea
            className="min-h-40 resize-y font-mono text-xs leading-5"
            value={promptValue}
            onChange={(event) => updateCustom(event.target.value)}
          />
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={resetCustom}
              disabled={!isCustom}
            >
              <RotateCcw className="h-4 w-4" />
              {t("恢复默认", "Reset to default")}
            </Button>
            <span className="self-center text-[11px] text-muted-foreground">
              {t(
                "修改会自动保存到本浏览器。",
                "Edits are saved automatically in this browser.",
              )}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ProjectGraphWorkspace(props: {
  project: SourceRecord | null;
  graph: ProjectGraphRecord | null;
  focus: GraphFocus | null;
  eventFilter: ProjectGraphEventFilter;
  entityScope: Pick<GraphEntityScope, "id" | "label"> | null;
  onEventFilterChange: (filter: ProjectGraphEventFilter) => void;
  onFocusEntity: (id: string, label: string) => void;
  onClearSelection: () => void;
  onReturnFromEntity: () => void;
  onEventPageChange: (page: number) => void;
  isLoading: boolean;
  onSearch: (query: string) => void;
  onSearchText: (term: string) => void;
  onRequestSuggestions: (
    query: string,
    signal: AbortSignal,
  ) => Promise<ProjectGraphSuggestionRecord[]>;
  onOpenChunk: (chunkId: string) => void;
  onOpenEvent: (eventId: string) => void;
  onOpenEntity: (entityId: string) => void;
}) {
  const { t, language } = useI18n();
  const initialLoading = !props.graph && props.isLoading;
  const graph = props.graph ?? (initialLoading ? LOADING_PROJECT_GRAPH : null);

  if (!props.project) {
    return (
      <section className="flex min-h-0 flex-1 items-center justify-center px-6">
        <EmptyState
          title={t("先创建项目", "Create a project first")}
          description={t(
            "项目里有文档、事件和实体后，图谱会在这里显示。",
            "The graph appears after the project has documents, events, and entities.",
          )}
        />
      </section>
    );
  }

  if (!graph) {
    return (
      <section className="flex min-h-0 flex-1 items-center justify-center px-6">
        <EmptyState
          title={t("暂无图谱数据", "No graph data yet")}
          description={t(
            "上传并完成提取后，可以查看实体、事件和关系。",
            "Upload documents and finish extraction to view entities, events, and relations.",
          )}
        />
      </section>
    );
  }

  return (
    <section className="chem-graph-workspace flex min-h-0 flex-1 flex-col p-3 md:p-5">
      <div className="mb-3 flex shrink-0 items-center justify-between gap-4">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">
            KNOWLEDGE HYPERGRAPH
          </div>
          <h2 className="mt-1 text-base font-semibold">
            {t("化工产业链知识超图", "Chemical industry knowledge hypergraph")}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {t(
              "探索企业、产品、原料、工艺与产业事件之间的多跳关联。",
              "Explore multi-hop links across companies, products, feedstocks, processes, and industry events.",
            )}
          </p>
        </div>
        <Badge className="border-primary/20 bg-primary/[0.07] text-primary">
          <RichTextFragment text={props.project.name} />
        </Badge>
      </div>
      <div className="min-h-0 flex-1 rounded-2xl border border-border bg-background/90 p-1 shadow-sm">
        <ProjectGraphFlow
          graph={graph}
          focus={props.focus}
          eventFilter={props.eventFilter}
          entityScope={props.entityScope}
          onEventFilterChange={props.onEventFilterChange}
          onFocusEntity={props.onFocusEntity}
          onClearSelection={props.onClearSelection}
          onReturnFromEntity={props.onReturnFromEntity}
          onEventPageChange={props.onEventPageChange}
          eventPageLoading={props.isLoading}
          initialLoading={initialLoading}
          key={props.project.id}
          language={language}
          onSearch={props.onSearch}
          onRequestSuggestions={props.onRequestSuggestions}
          onSearchText={props.onSearchText}
          onOpenChunk={props.onOpenChunk}
          onOpenEvent={props.onOpenEvent}
          onOpenEntity={props.onOpenEntity}
        />
      </div>
    </section>
  );
}

function UploadJobsPanel({
  jobs,
  expanded,
  onToggle,
}: {
  jobs: UploadJobRecord[];
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  const activeCount = jobs.filter(
    (job) => job.status === "QUEUED" || job.status === "RUNNING",
  ).length;
  const completedCount = jobs.filter(
    (job) => job.status === "COMPLETED",
  ).length;
  const failedCount = jobs.filter((job) => job.status === "FAILED").length;
  const latestJob = jobs[0];
  return (
    <section className="mb-4">
      <button
        type="button"
        className="mb-2 flex w-full items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-left hover:bg-accent"
        onClick={onToggle}
      >
        <div className="min-w-0">
          <div className="text-xs font-medium text-muted-foreground">
            {t("处理队列", "Processing queue")}
          </div>
          <div className="mt-0.5 truncate text-xs text-muted-foreground">
            {activeCount > 0
              ? t(
                  `${activeCount} 个任务处理中`,
                  `${activeCount} job(s) processing`,
                )
              : t(
                  `已收起：完成 ${completedCount}，失败 ${failedCount}`,
                  `Collapsed: ${completedCount} completed, ${failedCount} failed`,
                )}
            {latestJob
              ? t(
                  ` · 最近：${latestJob.title || latestJob.fileName}`,
                  ` · Latest: ${latestJob.title || latestJob.fileName}`,
                )
              : ""}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {activeCount > 0 ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : null}
          <Badge>
            {expanded ? t("收起", "Collapse") : t("展开", "Expand")}
          </Badge>
        </div>
      </button>
      {expanded ? (
        <div className="space-y-2">
          {jobs.map((job) => (
            <Card
              key={job.id}
              className={cn(
                job.status === "FAILED" && "border-red-200 bg-red-50/60",
              )}
            >
              <CardContent className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">
                      {job.title || job.fileName}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-muted-foreground">
                      {job.fileName}
                    </div>
                  </div>
                  <Badge
                    className={
                      job.status === "FAILED"
                        ? "border-red-200 bg-red-50 text-red-700"
                        : ""
                    }
                  >
                    {uploadStatusLabel(job.status, t)}
                  </Badge>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      "h-full rounded-full bg-primary transition-all",
                      job.status === "FAILED" && "bg-red-500",
                    )}
                    style={{
                      width: `${Math.max(0, Math.min(100, job.progress))}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                  <span className="min-w-0 truncate">
                    {uploadStageLabel(job.stage, t)} · {job.message}
                  </span>
                  <span className="shrink-0">{Math.round(job.progress)}%</span>
                </div>
                {job.totalChunks ? (
                  <div className="text-xs text-muted-foreground">
                    {t(
                      `切片进度：${job.currentChunk ?? 0}/${job.totalChunks}`,
                      `Chunk progress: ${job.currentChunk ?? 0}/${job.totalChunks}`,
                    )}
                  </div>
                ) : null}
                {job.status === "COMPLETED" ? (
                  <div className="text-xs text-muted-foreground">
                    {t(
                      `已生成 ${job.chunkCount ?? 0} 个切片，${job.eventCount ?? 0} 个事件`,
                      `Generated ${job.chunkCount ?? 0} chunk(s), ${job.eventCount ?? 0} event(s)`,
                    )}
                  </div>
                ) : null}
                {job.error ? (
                  <div className="text-xs text-red-700">{job.error}</div>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function OverviewPanel(props: {
  document: DocumentRecord | null;
  stats: ProjectStatsRecord | null;
}) {
  const { t } = useI18n();
  if (!props.document) {
    return (
      <EmptyState
        title={t("未选择文档", "No document selected")}
        description={t(
          "选择文档后可查看处理结果。",
          "Select a document to view processing results.",
        )}
      />
    );
  }
  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="space-y-2">
          <div className="text-xs text-muted-foreground">{t("当前文档", "Selected document")}</div>
          <div className="text-sm font-semibold"><RichTextFragment text={props.document.title} /></div>
          <div className="text-xs text-muted-foreground">
            {t("处理状态", "Processing status")}：{props.document.parseStatus}
          </div>
          <div className="text-xs text-muted-foreground">
            {t("创建时间", "Created at")}：
            {formatDate(props.document.createdAt)}
          </div>
          <DocumentSourceDetails document={props.document} />
        </CardContent>
      </Card>
      <div className="grid grid-cols-3 gap-2">
        <Metric label={t("切片", "Chunks")} value={props.stats?.chunkCount ?? "…"} />
        <Metric label={t("事件", "Events")} value={props.stats?.eventCount ?? "…"} />
        <Metric label={t("实体", "Entities")} value={props.stats?.entityCount ?? "…"} />
      </div>
    </div>
  );
}

function KnowledgeAssetScopeSelector(props: {
  scope: KnowledgeAssetEntityScope;
  onScopeChange: (scope: KnowledgeAssetEntityScope) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background/80 px-3 py-2">
      <span className="text-xs font-medium text-muted-foreground">
        {t("范围", "Scope")}
      </span>
      {(["document", "project"] as KnowledgeAssetEntityScope[]).map(
        (scope) => (
          <button
            key={scope}
            type="button"
            aria-pressed={props.scope === scope}
            className={cn(
              "rounded-md border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground",
              props.scope === scope &&
                "border-primary/40 bg-primary/[0.08] text-foreground",
            )}
            onClick={() => props.onScopeChange(scope)}
          >
            {scope === "project"
              ? t("整个项目", "Project")
              : t("当前文档", "Document")}
          </button>
        ),
      )}
    </div>
  );
}

function ResultTitleSearch(props: {
  label: string;
  query: string;
  totalCount: number;
  matchedCount: number;
  onQueryChange: (value: string) => void;
  onClear: () => void;
  onFullSearch: () => void;
}) {
  const { t } = useI18n();
  const hasMatchedFilter =
    props.query.trim() || props.matchedCount !== props.totalCount;
  return (
    <div className="mb-3 space-y-1.5">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-9 pl-8"
            value={props.query} maxLength={120}
            onChange={(event) => props.onQueryChange(event.target.value)}
            placeholder={t(
              "搜索实体名称、类型和描述",
              "Search entity names, types and descriptions",
            )}
          />
        </div>
        {props.query.trim() && <Button variant="outline" size="sm" onClick={props.onFullSearch}>
          {t("查项目原文", "Search project text")}</Button>}
        {props.query.trim() ? (
          <Button variant="ghost" size="sm" onClick={props.onClear}>
            {t("清空", "Clear")}
          </Button>
        ) : null}
      </div>
      <div className="text-xs text-muted-foreground">
        {hasMatchedFilter
          ? t(
              `匹配 ${props.matchedCount}/${props.totalCount}`,
              `Matched ${props.matchedCount}/${props.totalCount}`,
            )
          : t(`共 ${props.totalCount} 条`, `${props.totalCount} total`)}
      </div>
    </div>
  );
}

function EntityAssetTypeFilter(props: {
  allOptions: KnowledgeAssetEntityTypeOption[];
  options: KnowledgeAssetEntityTypeOption[];
  selectedTypes: Set<string>;
  query: string;
  scope: KnowledgeAssetEntityScope;
  exportFormat: KnowledgeAssetEntityExportFormat;
  isExporting: boolean;
  matchedEntityCount: number;
  totalEntityCount: number;
  matchedEntityRowCount: number;
  totalEntityRowCount: number;
  onScopeChange: (scope: KnowledgeAssetEntityScope) => void;
  onExportFormatChange: (format: KnowledgeAssetEntityExportFormat) => void;
  onExport: () => void;
  onQueryChange: (value: string) => void;
  onToggleType: (type: string) => void;
  onSelectTypes: (types: string[]) => void;
  onClear: () => void;
}) {
  const { t } = useI18n();
  const selectedOptions = props.allOptions.filter((option) =>
    props.selectedTypes.has(option.type),
  );
  const hasTypeFilter = props.selectedTypes.size > 0;
  const visibleOptionTypes = props.options.map((option) => option.type);
  const hasMatchedFilter =
    props.query.trim() ||
    hasTypeFilter ||
    props.matchedEntityCount !== props.totalEntityCount;
  return (
    <div className="mb-3 rounded-xl border border-border bg-background/80 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold">
            {t("实体筛选与统计", "Entity filters and stats")}
          </div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {t(
              "支持按当前文档或整个项目查看实体；类型支持多选与模糊搜索；“产品大类”会匹配原料、中间体、产品、下游产品、联产品、副产品、催化剂、牌号/规格等。",
              "View entities for the current document or the whole project. Types support multi-select and fuzzy search. Chemical products matches raw materials, intermediates, products, downstream products, co-products, by-products, catalysts, grades/specifications, and similar types.",
            )}
          </p>
        </div>
        <Badge>
          {t(
            `匹配 ${props.matchedEntityCount}/${props.totalEntityCount}`,
            `Matched ${props.matchedEntityCount}/${props.totalEntityCount}`,
          )}
        </Badge>
      </div>

      <div className="mt-3 grid gap-2 md:grid-cols-4">
        <Metric
          label={t("统计范围", "Scope")}
          value={
            props.scope === "project"
              ? t("整个项目", "Project")
              : t("当前文档", "Document")
          }
        />
        <Metric
          label={t("实体名称", "Entity names")}
          value={props.totalEntityCount}
        />
        <Metric
          label={t("实体记录", "Entity rows")}
          value={props.totalEntityRowCount}
        />
        <Metric
          label={t("筛选记录", "Filtered rows")}
          value={props.matchedEntityRowCount}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/25 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            {t("范围", "Scope")}
          </span>
          {(["document", "project"] as KnowledgeAssetEntityScope[]).map(
            (scope) => (
              <button
                key={scope}
                type="button"
                className={cn(
                  "rounded-md border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground",
                  props.scope === scope &&
                    "border-primary/40 bg-primary/[0.08] text-foreground",
                )}
                onClick={() => props.onScopeChange(scope)}
              >
                {scope === "project"
                  ? t("整个项目", "Project")
                  : t("当前文档", "Document")}
              </button>
            ),
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            {t("导出筛选结果", "Export filtered")}
          </span>
          <select
            className="h-8 rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={props.exportFormat}
            onChange={(event) =>
              props.onExportFormatChange(
                event.target.value as KnowledgeAssetEntityExportFormat,
              )
            }
          >
            <option value="csv">CSV</option>
            <option value="markdown">MD</option>
            <option value="json">JSON</option>
          </select>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={props.matchedEntityRowCount === 0 || props.isExporting}
            onClick={props.onExport}
          >
            {props.isExporting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {props.isExporting
              ? t("导出中", "Exporting")
              : t("导出", "Export")}
          </Button>
        </div>
      </div>

      <div className="mt-3 grid gap-2 md:grid-cols-[1fr_auto]">
        <div className="relative min-w-0">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-9 pl-8"
            value={props.query}
            onChange={(event) => props.onQueryChange(event.target.value)}
            placeholder={t(
              "搜索实体类型，支持模糊匹配",
              "Search entity types with fuzzy matching",
            )}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={visibleOptionTypes.length === 0}
            onClick={() => props.onSelectTypes(visibleOptionTypes)}
          >
            {t("全选当前", "Select visible")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!hasTypeFilter && !props.query.trim()}
            onClick={props.onClear}
          >
            {t("清空筛选", "Clear filters")}
          </Button>
        </div>
      </div>
      {selectedOptions.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {selectedOptions.slice(0, 8).map((option) => (
            <button
              key={option.type}
              type="button"
              className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => props.onToggleType(option.type)}
              title={t("点击移除该类型", "Click to remove this type")}
            >
              <span>{option.label}</span>
              <X className="h-3 w-3" />
            </button>
          ))}
          {selectedOptions.length > 8 ? (
            <span className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">
              {t(
                `+${selectedOptions.length - 8} 个`,
                `+${selectedOptions.length - 8} more`,
              )}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="mt-3 grid max-h-56 gap-1.5 overflow-y-auto pr-1 md:grid-cols-2 xl:grid-cols-3">
        {props.options.length > 0 ? (
          props.options.map((option) => (
            <label
              key={option.type}
              className={cn(
                "flex cursor-pointer items-start justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-2 text-xs hover:bg-accent",
                props.selectedTypes.has(option.type) &&
                  "border-primary/30 bg-primary/[0.06]",
              )}
            >
              <span className="flex min-w-0 items-start gap-2">
                <input
                  type="checkbox"
                  checked={props.selectedTypes.has(option.type)}
                  onChange={() => props.onToggleType(option.type)}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-input"
                />
                <span className="min-w-0">
                  <span
                    className="block truncate font-medium"
                    title={option.label}
                  >
                    {option.label}
                  </span>
                  {option.description ? (
                    <span className="mt-0.5 block line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                      {option.description}
                    </span>
                  ) : null}
                </span>
              </span>
              <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                {option.count}
              </span>
            </label>
          ))
        ) : (
          <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground md:col-span-2 xl:col-span-3">
            {t("没有匹配的实体类型", "No matching entity types")}
          </div>
        )}
      </div>
      {hasMatchedFilter ? (
        <p className="mt-2 text-xs leading-5 text-muted-foreground">
          {t(
            "导出会使用当前范围、名称/描述搜索和实体类型筛选后的结果；结果会按实体名称去重，并在每个实体下汇总同名记录、关联事件名称和同名实体属性。",
            "Exports use the current scope plus name/description search and type filters. Results are deduplicated by entity name, with same-name records, related event names, and same-name attributes summarized under each entity.",
          )}
        </p>
      ) : null}
    </div>
  );
}

function PaginationControls(props: {
  page: number;
  pageSize: number;
  totalCount: number;
  className?: string;
  disabled?: boolean;
  onPageChange: (page: number) => void;
}) {
  const { t } = useI18n();
  const pageCount = Math.max(1, Math.ceil(props.totalCount / props.pageSize));
  const from =
    props.totalCount === 0 ? 0 : (props.page - 1) * props.pageSize + 1;
  const to = Math.min(props.page * props.pageSize, props.totalCount);
  return (
    <div
      aria-busy={props.disabled || undefined}
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3",
        props.className,
      )}
    >
      <div className="text-xs text-muted-foreground" aria-live="polite">
        {t(
          `第 ${props.page}/${pageCount} 页 · ${from.toLocaleString()}–${to.toLocaleString()} / ${props.totalCount.toLocaleString()} 条`,
          `Page ${props.page}/${pageCount} · ${from.toLocaleString()}–${to.toLocaleString()} / ${props.totalCount.toLocaleString()}`,
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={props.disabled || props.page <= 1}
          onClick={() => props.onPageChange(Math.max(1, props.page - 1))}
        >
          <ChevronLeft className="h-4 w-4" />
          {t("上一页", "Previous")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={props.disabled || props.page >= pageCount}
          onClick={() =>
            props.onPageChange(Math.min(pageCount, props.page + 1))
          }
        >
          {t("下一页", "Next")}
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function ChunksPanel(props: {
  chunks: ChunkRecord[];
  onOpenChunk: (id: string) => void;
  term: string; hits: AtlasMention[];
  hasFilter?: boolean;
  onUpdateChunk: (
    chunkId: string,
    input: {
      heading?: string | null;
      content?: string;
      rawContent?: string | null;
    },
  ) => void;
  onDeleteChunk: (chunkId: string) => void;
}) {
  const { t } = useI18n();
  if (props.chunks.length === 0) {
    return props.hasFilter ? (
      <EmptyState
        title={t("没有匹配的切片", "No matching chunks")}
        description={t("请检查搜索范围或更换关键词。", "Check the scope or try another keyword.")}
      />
    ) : (
      <EmptyState
        title={t("暂无切片", "No chunks yet")}
        description={t(
          "文档处理后会在这里展示切片。",
          "Chunks appear here after document processing.",
        )}
      />
    );
  }
  return (
    <div className="space-y-2">
      {props.chunks.map((chunk) => (
        <div key={chunk.id}>
          {props.term && <button className="asset-hit" onClick={() => props.onOpenChunk(chunk.id)}>
            <Highlight term={props.term} text={props.hits.find(h => h.id === chunk.id)?.snippet ?? ""} />
          </button>}
        <ChunkCard
          key={chunk.id}
          chunk={chunk}
          onOpenChunk={props.onOpenChunk}
          onUpdateChunk={props.onUpdateChunk}
          onDeleteChunk={props.onDeleteChunk}
        />
        </div>
      ))}
    </div>
  );
}

function EventsPanel(props: {
  events: EventRecord[];
  term: string; hits: AtlasMention[];
  hasFilter?: boolean;
  onOpenEvent: (eventId: string) => void;
  onOpenEntity: (entityId: string) => void;
  onUpdateEvent: (
    eventId: string,
    input: { title?: string; summary?: string; content?: string },
  ) => void;
  onDeleteEvent: (eventId: string) => void;
}) {
  const { t } = useI18n();
  if (props.events.length === 0) {
    return props.hasFilter ? (
      <EmptyState
        title={t("没有匹配的事件", "No matching events")}
        description={t("请检查搜索范围或更换关键词。", "Check the scope or try another keyword.")}
      />
    ) : (
      <EmptyState
        title={t("暂无事件", "No events yet")}
        description={t(
          "开启抽取后，事件会显示关联实体。",
          "Events and related entities appear after extraction is enabled.",
        )}
      />
    );
  }
  return (
    <div className="space-y-2">
      {props.events.map((event) => (
        <div key={event.id}>
          {props.term && <button className="asset-hit" onClick={() => props.onOpenEvent(event.id)}>
            <Highlight term={props.term} text={props.hits.find(h => h.id === event.id)?.snippet ?? ""} />
          </button>}
        <EventCard
          key={event.id}
          event={event}
          onOpenEvent={props.onOpenEvent}
          onOpenEntity={props.onOpenEntity}
          onUpdateEvent={props.onUpdateEvent}
          onDeleteEvent={props.onDeleteEvent}
        />
        </div>
      ))}
    </div>
  );
}

function EntitiesPanel(props: {
  entities: KnowledgeAssetEntityListRecord[];
  hasFilter?: boolean;
  onOpenEntity: (entityId: string) => void;
  onUpdateEntity: (
    entityId: string,
    input: { type?: string; name?: string; description?: string | null },
  ) => void;
  onDeleteEntity: (entityId: string) => void;
}) {
  const { t } = useI18n();
  if (props.entities.length === 0) {
    return props.hasFilter ? (
      <EmptyState
        title={t("没有匹配的实体", "No matching entities")}
        description={t("请检查搜索范围或更换关键词。", "Check the scope or try another keyword.")}
      />
    ) : (
      <EmptyState
        title={t("暂无实体", "No entities yet")}
        description={t(
          "事件抽取后会在这里聚合实体。",
          "Entities are aggregated here after event extraction.",
        )}
      />
    );
  }
  return (
    <div className="space-y-2">
      {props.entities.map((entity) => (
        <EntityCard
          key={entity.id}
          entity={entity}
          onOpenEntity={props.onOpenEntity}
          onUpdateEntity={props.onUpdateEntity}
          onDeleteEntity={props.onDeleteEntity}
        />
      ))}
    </div>
  );
}

// 知识资产里的「编辑」改为页内行内编辑（#2）：点击编辑后直接在卡片里出现
// 输入框/文本域，改完点保存即可，不再弹出只能看到一行的浏览器对话框。
function InlineEditActions(props: {
  onSave: () => void;
  onCancel: () => void;
  saveDisabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        onClick={props.onSave}
        disabled={props.saveDisabled}
        className={cn(
          "inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10",
          props.saveDisabled && "cursor-not-allowed opacity-50",
        )}
      >
        <Check className="h-3.5 w-3.5" />
        {t("保存", "Save")}
      </button>
      <button
        type="button"
        onClick={props.onCancel}
        className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-background hover:text-foreground"
      >
        <X className="h-3.5 w-3.5" />
        {t("取消", "Cancel")}
      </button>
    </div>
  );
}

function ChunkCard(props: {
  onOpenChunk: (id: string) => void;
  chunk: ChunkRecord;
  onUpdateChunk: (
    chunkId: string,
    input: {
      heading?: string | null;
      content?: string;
      rawContent?: string | null;
    },
  ) => void;
  onDeleteChunk: (chunkId: string) => void;
}) {
  const { t } = useI18n();
  const { chunk } = props;
  const [editing, setEditing] = useState(false);
  const [heading, setHeading] = useState(chunk.heading ?? "");
  const [content, setContent] = useState(chunk.content);

  function startEdit() {
    setHeading(chunk.heading ?? "");
    setContent(chunk.content);
    setEditing(true);
  }
  function save() {
    if (!content.trim()) return;
    props.onUpdateChunk(chunk.id, { heading, content });
    setEditing(false);
  }

  return (
    <Card>
      <CardContent className="space-y-2">
        {editing ? (
          <div className="space-y-2">
            <Input
              value={heading}
              onChange={(event) => setHeading(event.target.value)}
              placeholder={t("切片标题", "Chunk title")}
            />
            <Textarea
              value={content}
              onChange={(event) => setContent(event.target.value)}
              rows={6}
              placeholder={t("切片内容", "Chunk content")}
            />
            <InlineEditActions
              onSave={save}
              onCancel={() => setEditing(false)}
              saveDisabled={!content.trim()}
            />
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <button className="truncate text-sm font-medium hover:underline" onClick={() => props.onOpenChunk(chunk.id)}>
                <RichTextFragment text={chunk.heading || t("未命名切片", "Untitled chunk")} />
              </button>
              <Badge>{t(`排序 ${chunk.rank}`, `Rank ${chunk.rank}`)}</Badge>
            </div>
            <p className="line-clamp-5 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
              <RichTextFragment text={chunk.content} />
            </p>
            <div className="flex flex-wrap gap-2">
              <MiniButton onClick={() => props.onOpenChunk(chunk.id)}>{t("查看原文", "Source text")}</MiniButton>
              <MiniButton onClick={startEdit}>{t("编辑", "Edit")}</MiniButton>
              <MiniButton
                danger
                onClick={() => {
                  if (
                    window.confirm(
                      t(
                        "删除这个切片及其关联事件？",
                        "Delete this chunk and its linked events?",
                      ),
                    )
                  ) {
                    props.onDeleteChunk(chunk.id);
                  }
                }}
              >
                {t("删除", "Delete")}
              </MiniButton>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function EventCard(props: {
  event: EventRecord;
  onOpenEvent: (eventId: string) => void;
  onOpenEntity: (entityId: string) => void;
  onUpdateEvent: (
    eventId: string,
    input: { title?: string; summary?: string; content?: string },
  ) => void;
  onDeleteEvent: (eventId: string) => void;
}) {
  const { t } = useI18n();
  const { event } = props;
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(event.title);
  const [summary, setSummary] = useState(event.summary ?? "");
  const [content, setContent] = useState(
    event.content || event.summary || event.title,
  );

  function startEdit() {
    setTitle(event.title);
    setSummary(event.summary ?? "");
    setContent(event.content || event.summary || event.title);
    setEditing(true);
  }
  function save() {
    if (!title.trim() || !content.trim()) return;
    props.onUpdateEvent(event.id, { title, summary, content });
    setEditing(false);
  }

  return (
    <Card>
      <CardContent className="space-y-2">
        {editing ? (
          <div className="space-y-2">
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("事件标题", "Event title")}
            />
            <Textarea
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              rows={3}
              placeholder={t("事件摘要", "Event summary")}
            />
            <Textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={6}
              placeholder={t("事件内容", "Event content")}
            />
            <InlineEditActions
              onSave={save}
              onCancel={() => setEditing(false)}
              saveDisabled={!title.trim() || !content.trim()}
            />
          </div>
        ) : (
          <>
            <button
              className="w-full text-left text-sm font-semibold hover:underline"
              onClick={() => props.onOpenEvent(event.id)}
            >
              <RichTextFragment text={event.title} />
            </button>
            <p className="line-clamp-3 text-sm text-muted-foreground">
              <RichTextFragment text={event.summary || event.content} />
            </p>
            <div className="flex flex-wrap gap-1">
              {(event.entities ?? []).length === 0 ? (
                <Badge>
                  {t(
                    `${event.entityCount ?? 0} 个实体`,
                    `${event.entityCount ?? 0} entities`,
                  )}
                </Badge>
              ) : (
                (event.entities ?? []).map((entity) => (
                  <button
                    key={entity.id}
                    onClick={() => props.onOpenEntity(entity.id)}
                  >
                    <Badge><RichTextFragment text={entity.name} /></Badge>
                  </button>
                ))
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <MiniButton onClick={startEdit}>{t("编辑", "Edit")}</MiniButton>
              <MiniButton
                danger
                onClick={() => {
                  if (
                    window.confirm(t("删除这个事件？", "Delete this event?"))
                  ) {
                    props.onDeleteEvent(event.id);
                  }
                }}
              >
                {t("删除", "Delete")}
              </MiniButton>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function EntityCard(props: {
  entity: KnowledgeAssetEntityListRecord;
  onOpenEntity: (entityId: string) => void;
  onUpdateEntity: (
    entityId: string,
    input: { type?: string; name?: string; description?: string | null },
  ) => void;
  onDeleteEntity: (entityId: string) => void;
}) {
  const { t } = useI18n();
  const { entity } = props;
  const [editing, setEditing] = useState(false);
  const [type, setType] = useState(entity.type);
  const [name, setName] = useState(entity.name);
  const [description, setDescription] = useState(entity.description || "");
  const sameNameEntityCount = entity.sameNameEntityCount ?? 1;
  const sameNameTypeLabel =
    entity.sameNameEntityTypes && entity.sameNameEntityTypes.length > 0
      ? formatKnowledgeAssetListPreview(entity.sameNameEntityTypes, 3)
      : entity.type;
  const descriptionPreview =
    entity.sameNameEntityDescriptions &&
    entity.sameNameEntityDescriptions.length > 0
      ? formatKnowledgeAssetListPreview(entity.sameNameEntityDescriptions, 2)
      : entity.description || entity.normalizedName;

  function startEdit() {
    setType(entity.type);
    setName(entity.name);
    setDescription(entity.description || "");
    setEditing(true);
  }
  function save() {
    if (!type.trim() || !name.trim()) return;
    props.onUpdateEntity(entity.id, { type, name, description });
    setEditing(false);
  }

  return (
    <div className="w-full min-w-0 max-w-full rounded-md border border-border bg-background/80 p-3 text-left">
      {editing ? (
        <div className="space-y-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("实体名称", "Entity name")}
          />
          <Input
            value={type}
            onChange={(e) => setType(e.target.value)}
            placeholder={t("实体类型", "Entity type")}
          />
          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={4}
            placeholder={t("实体描述", "Entity description")}
          />
          <InlineEditActions
            onSave={save}
            onCancel={() => setEditing(false)}
            saveDisabled={!type.trim() || !name.trim()}
          />
        </div>
      ) : (
        <>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <button
                type="button"
                className="block max-w-full truncate text-left text-sm font-semibold hover:underline"
                onClick={() => props.onOpenEntity(entity.id)}
                title={t("查看实体详情", "View entity details")}
              >
                <RichTextFragment text={entity.name} />
              </button>
              <div className="text-xs text-muted-foreground">
                <RichTextFragment text={sameNameTypeLabel} />
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap justify-end gap-1">
              {entity.hasSameNameEntities ? (
                <Badge>
                  {t(
                    `${sameNameEntityCount} 条同名`,
                    `${sameNameEntityCount} same-name`,
                  )}
                </Badge>
              ) : null}
              <Badge>
                {t(
                  `${entity.eventCount ?? 0} 事件`,
                  `${entity.eventCount ?? 0} events`,
                )}
              </Badge>
            </div>
          </div>
          <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">
            <RichTextFragment text={descriptionPreview} />
          </p>
          {entity.hasSameNameEntities ? (
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {t(
                "列表已按实体名称去重；右侧详情会列出同名实体的不同类型、描述和关联事件。",
                "The list is deduplicated by entity name; the detail drawer shows same-name variants with different types, descriptions, and related events.",
              )}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <MiniButton onClick={() => props.onOpenEntity(entity.id)}>
              {t("查看", "View")}
            </MiniButton>
            <MiniButton onClick={startEdit}>{t("编辑", "Edit")}</MiniButton>
            <MiniButton
              danger
              onClick={() => {
                if (
                  window.confirm(
                    t(
                      "删除这个实体及其关联关系？",
                      "Delete this entity and its relations?",
                    ),
                  )
                ) {
                  props.onDeleteEntity(entity.id);
                }
              }}
            >
              {t("删除", "Delete")}
            </MiniButton>
          </div>
        </>
      )}
    </div>
  );
}

function SearchPanel(props: {
  query: string;
  projectId: string;
  document?: DocumentRecord | null;
  onQueryChange: (value: string) => void;
  onOpenMatch: (hit: AtlasMention) => void;
}) {
  const { t } = useI18n();
  const canIndex = useIndexEnabled();
  const [scope, setScope] = useState("project");
  const [version, refresh] = useState(0);
  const [submitted, setSubmitted] = useState("");
  const [composing, setComposing] = useState(false);
  const selected = scope === "document" && props.document && !props.document.archivedAt ? props.document : null;
  const term = props.query.trim();
  return <section className="mention-layout asset-lookup">
    <form onSubmit={e => { e.preventDefault(); if (!composing) { setSubmitted(term); refresh(n => n + 1); } }}>
      <select aria-label={t("检索范围", "Search scope")} value={scope === "document" && !selected ? "project" : scope}
        onChange={e => setScope(e.target.value)}>
        <option value="project">{t("当前项目", "Project")}</option>
        <option value="library">{t("全部知识库", "Library")}</option>
        {props.document && !props.document.archivedAt && <option value="document">{t("当前文档", "Document")}</option>}
      </select>
      <input type="search" value={props.query} autoComplete="off" maxLength={120}
        placeholder={t("搜索事件、原文切片和实体", "Search events, source text and entities")}
        aria-label={t("知识资产检索", "Search knowledge assets")}
        onChange={e => { setSubmitted(""); props.onQueryChange(e.target.value); }}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} />
      <button type="submit" disabled={!term}><Search size={14} />{t("检索", "Search")}</button>
      {canIndex&&<button type="button" title="在当前项目已建立索引的切片中按语义查找" onClick={()=>openVectors(term)}>语义检索</button>}
    </form>
    {selected && <small className="truncate text-muted-foreground">{selected.title}</small>}
    {term && !composing ? <TextResults key={JSON.stringify([term, scope, selected?.id, version])}
      term={term} projectId={scope === "library" ? undefined : props.projectId}
      documentId={selected?.id} includeEntities delay={submitted === term ? 0 : 320}
      onOpen={props.onOpenMatch} /> :
      <p className="mention-message">{t("输入关键词，查找事件标题、摘要、正文、关键词、原文切片和实体。", "Find event titles, summaries, text, keywords, source chunks and entities.")}</p>}
  </section>;
}

type PageAssets = Awaited<ReturnType<typeof api.readAssetPage>>;
function AssetPage(props: {
  projectId: string; documentId?: string; kind: "chunk" | "event"; revision: number;
  query: string; onChange: (value: string) => void;
  render: (data: PageAssets, term: string) => ReactNode;
}) {
  const { t } = useI18n();
  const { projectId, documentId, kind, revision, query } = props;
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [data, setData] = useState<PageAssets>();
  const [composing, setComposing] = useState(false);
  const [submitted, setSubmitted] = useState("");
  const top = useRef<HTMLDivElement>(null);
  const term = query.trim();
  useEffect(() => {
    setFailed(false);
    setData(undefined);
    if (composing) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api.readAssetPage(projectId, { term, documentId, kind, page }, controller.signal).then(response => {
        if (controller.signal.aborted) return;
        const last = Math.max(1, Math.ceil(response.total / response.pageSize));
        if (last < page) setPage(last);
        else setData(response);
      }, () => { if (!controller.signal.aborted) setFailed(true); });
    }, term && page === 1 && submitted !== term ? 300 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [term, submitted, composing, kind, page, projectId, documentId, revision, retry]);
  const controls = data && data.total > data.pageSize ? <PaginationControls
    page={page} pageSize={data.pageSize} totalCount={data.total}
    onPageChange={n => { setPage(n); top.current?.scrollIntoView({ block: "start" }); }} /> : null;
  return <div className="space-y-3" ref={top}>
    <form className="flex gap-2" onSubmit={e => {
      e.preventDefault(); setSubmitted(term); setPage(1); setRetry(n => n + 1);
    }}>
      <Input type="search" maxLength={120} value={query}
        onChange={e => { setSubmitted(""); setPage(1); props.onChange(e.target.value); }}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
        placeholder={kind === "event" ? t("搜索事件标题、摘要、正文和关键词", "Search event titles, summaries, text and keywords")
          : t("搜索切片标题和原文", "Search chunk headings and source text")} />
      <Button type="submit" size="sm"><Search size={14}/>{t("搜索", "Search")}</Button>
    </form>
    {failed ? <button onClick={() => setRetry(n => n + 1)}>{t("加载失败，点击重试", "Could not load. Retry")}</button> :
      !data ? <p className="text-xs text-muted-foreground" role="status">{t("正在查找…", "Searching…")}</p> : <>
      {controls || <p className="text-xs text-muted-foreground">{t("共 " + data.total + " 条", data.total + " results")}</p>}
      {props.render(data, term)}
      {controls}
    </>}
  </div>;
}

function SettingsPanel(props: {
  project:SourceRecord|null;
  languagePreference: LanguagePreference;
  onLanguagePreferenceChange: (preference: LanguagePreference) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mx-auto grid max-w-3xl gap-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">{t("应用设置", "App settings")}</h2>
        <Button type="button" variant="outline" onClick={props.onClose}>{t("返回", "Back")}</Button>
      </div>
      <Card>
        <CardContent className="pt-4">
          <label className="flex items-center justify-between gap-3 text-sm font-medium">
            {t("界面语言", "Interface language")}
            <select className="rounded-md border border-input bg-background px-3 py-2"
              value={props.languagePreference}
              onChange={(event) => props.onLanguagePreferenceChange(event.target.value as LanguagePreference)}>
              <option value="auto">{t("跟随系统", "System")}</option>
              <option value="zh">简体中文</option>
              <option value="en">English</option>
            </select>
          </label>
        </CardContent>
      </Card>
      <ModelSettings />
      <VectorSettings project={props.project}/>
      <ThemeSettingsCard />
    </div>
  );
}

const toolNames: Record<string, [string, string]> = {
  sag_get_chain: ["产业链与 Wiki", "Chains & Wiki"], sag_get_route: ["路线与证据", "Routes & evidence"],
  sag_search_books: ["跨书全文检索", "Search books"], sag_book_passage: ["回读原书段落", "Book passages"],
  sag_trace_source: ["知识溯源", "Trace sources"], sag_search: ["项目知识检索", "Knowledge search"],
  sag_get_event: ["事件与参与方", "Event details"], sag_get_entity: ["实体档案", "Entity details"],
  sag_get_chunk: ["原文切片", "Text segments"], sag_list_projects: ["知识空间", "Projects"],
  sag_chain_research: ["研究产业链缺口", "Research gaps"], sag_stage_routes: ["暂存候选路线", "Stage routes"],
};

function ProjectMcpWorkspace({ settings }: { settings: PublicMcpSettings | null }) {
  const { t } = useI18n();
  const [expandedTool, setExpandedTool] = useState<string | null>(null);
  const clientConfig = settings?.clientConfigs[0];
  const order = Object.keys(toolNames);
  const tools = [...(settings?.tools ?? [])].sort((a,b) => order.indexOf(a.name) - order.indexOf(b.name));
  return (
    <section className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
      <div className="mx-auto grid max-w-6xl gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">{t("MCP 接入", "MCP connection")}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t("在 ChemClaw 或其他 MCP 客户端中添加本机配置。", "Add the local configuration to ChemClaw or your MCP client.")}</p>
          </div>
          <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">{t("本机服务", "Local server")} · {tools.length} {t("项工具", "tools")}</span>
        </header>
        <div className="rounded-2xl border border-border bg-background p-5 shadow-sm">
          {clientConfig ? (
            <CopyableCodeBlock label={t("本机配置", "Local config")} value={JSON.stringify(clientConfig.config, null, 2)} />
          ) : (
            <p className="text-sm text-muted-foreground">{settings ? t("请在本机桌面应用中复制接入配置。", "Open the installed desktop app to copy its connection config.") : t("正在加载 MCP 配置…", "Loading the MCP configuration…")}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-muted/30 px-5 py-4">
          {([
            [Plug, t("客户端", "Client"), "ChemClaw"],
            [Network, t("本机连接", "Local connection"), "MCP"],
            [Database, t("可查询的知识", "Available knowledge"), t("产业链 · Wiki · 事件 · 原书", "Chains · Wiki · Events · Books")],
          ] as const).map(([Icon, label, name], i) => <div key={i} className="flex flex-auto items-center gap-3">
            {i > 0 && <ChevronRight className="size-4 text-muted-foreground" />}
            <span className="grid size-10 place-items-center rounded-xl border border-border bg-background text-primary"><Icon className="size-5" /></span>
            <div><div className="mb-1 text-xs text-muted-foreground">{label}</div><strong className="text-sm font-semibold">{name}</strong></div>
          </div>)}
        </div>
        {tools.length > 0 && (
          <section>
            <h3 className="mb-3 mt-2 font-semibold">{t("可用工具", "Available tools")}</h3>
            <div className="grid items-start gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(290px,100%),1fr))]">
              {tools.map(tool => <McpToolCard key={tool.name} tool={tool} expanded={expandedTool === tool.name}
                onToggle={() => setExpandedTool(current => current === tool.name ? null : tool.name)} />)}
            </div>
          </section>
        )}
      </div>
    </section>
  );
}

function McpToolCard({
  tool,
  expanded,
  onToggle,
}: {
  tool: PublicMcpSettings["tools"][number];
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  const [cnTitle, enTitle] = toolNames[tool.name] || [tool.name, tool.name];
  const book = /book|source/.test(tool.name), chain = /chain|route/.test(tool.name);
  const Icon = book ? BookOpen : chain ? Network : tool.name === "sag_search" ? Search : Database;
  return (
    <article className="grid min-w-0 gap-3 self-stretch rounded-2xl border border-border bg-background p-4 shadow-sm transition-colors hover:border-primary/50">
      <div className="flex items-center gap-3">
        <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", book ? "bg-teal-500/10 text-teal-600 dark:text-teal-300" : chain ? "bg-primary/10 text-primary" : "bg-sky-500/10 text-sky-600 dark:text-sky-300")}><Icon className="size-5"/></span>
        <div><h4 className="font-semibold">{t(cnTitle,enTitle)}</h4>
        <code className="select-text text-xs text-muted-foreground">{tool.name}</code></div>
      </div>
      <p className="text-[13px] leading-6 text-muted-foreground">{tool.description}</p>
      <button className="flex items-center gap-1 self-end justify-self-start text-xs font-medium text-primary" type="button" aria-expanded={expanded} onClick={onToggle}>
        {expanded ? t("收起参数", "Hide schema") : t("参数与示例", "Schema and example")}
        <ChevronRight className={cn("size-3.5", expanded && "rotate-90")}/>
      </button>
      {expanded && <div className="min-w-0 space-y-3 border-t border-border pt-3">
        {[[t("调用示例","Example"),tool.example],[t("输入参数","Schema"),tool.inputSchema]].map(([label,value]) =>
          <div key={String(label)}><b className="text-xs">{String(label)}</b><pre className="mt-1 max-h-60 select-text overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-xs leading-5 text-foreground">{JSON.stringify(value,null,2)}</pre></div>)}
      </div>}
    </article>
  );
}

type AtlasDesktopWindow = Window & {
  atlasDesktop?: { setWriting?: (busy: boolean) => void; copyMcpConfig: (text: string) => Promise<void> };
};

function CopyableCodeBlock({ label, value }: { label: string; value: string }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const codeRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("idle"), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    try {
      const desktop = (window as AtlasDesktopWindow).atlasDesktop;
      if (desktop) {
        await desktop.copyMcpConfig(value);
      } else {
        await navigator.clipboard.writeText(value);
      }
      setStatus("copied");
    } catch {
      if (codeRef.current) {
        const range = document.createRange();
        range.selectNodeContents(codeRef.current);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      setStatus("failed");
    }
  }

  return (
    <div className="min-w-0">
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="text-base font-semibold">{label} <span className="ml-1 text-xs text-muted-foreground">JSON</span></div>
        <Button type="button" className="gap-2 px-6 shadow-sm" onClick={() => void copy()}>
          {status === "copied" ? <Check className="size-4" /> : <Copy className="size-4" />}
          {status === "copied" ? t("已复制", "Copied") : t("复制配置", "Copy config")}
        </Button>
      </div>
      <div role="status" className={status === "failed" ? "mb-1 text-xs text-muted-foreground" : "sr-only"}>
        {status === "copied" ? t("MCP 配置已复制到剪贴板。", "MCP config copied to the clipboard.")
          : status === "failed" ? t("自动复制失败。配置已选中，可直接使用系统复制快捷键。", "Could not copy automatically. Use your system copy shortcut to copy the selected config.")
          : ""}
      </div>
      <pre ref={codeRef} className="max-h-48 select-text overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-muted/60 px-5 py-3 font-mono text-[13px] leading-5 text-foreground">
        {value}
      </pre>
    </div>
  );
}

function DetailDrawer(props: {
  drawer: ActiveDetailDrawer;
  canGoBack: boolean;
  onBack: () => void;
  onClose: () => void;
  onOpenChunk: (chunkId: string) => void;
  onOpenEvent: (eventId: string) => void;
  onOpenEntity: (
    entityId: string,
    options?: { aggregate?: boolean; pushHistory?: boolean },
  ) => void;
}) {
  const { t } = useI18n();
  const drawer = props.drawer;
  const detailKind = drawer.type === "pending" ? drawer.kind : drawer.type;
  const loading = drawer.type === "pending" && !drawer.error;
  const drawerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Node && drawerRef.current?.contains(target)) {
        return;
      }
      // The 3D canvas resolves the next selection on pointer-up.
      if (target instanceof Element && target.matches('[data-graph-canvas="orbital-3d"]')) return;
      props.onClose();
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [props.onClose]);
  return (
    <div className="pointer-events-none fixed inset-0 z-40" role="presentation">
      <aside
        ref={drawerRef}
        data-sag-detail-drawer="true"
        data-sag-detail-state={drawer.type === "pending" ? (loading ? "loading" : "error") : "loaded"}
        className="pointer-events-auto absolute inset-y-0 right-0 flex w-full max-w-[440px] flex-col border-l border-border bg-background shadow-xl"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border p-4">
          <div className="min-w-0">
            <h2 className="whitespace-normal break-words text-sm font-semibold leading-5">
              <RichTextFragment
                text={
                  drawer.type === "pending"
                    ? drawer.title
                    : drawer.type === "event"
                    ? drawer.detail.event.title
                    : drawer.type === "entity"
                      ? drawer.chemical?.name || drawer.detail.entity.name
                      : drawer.type === "chunk"
                        ? drawer.detail.citation.heading ||
                          t("切片详情", "Chunk details")
                        : t(
                            `引用 ${drawer.citation.index}`,
                            `Citation ${drawer.citation.index}`,
                          )
                }
              />
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {detailKind === "event"
                ? t("事件详情", "Event details")
                : detailKind === "entity"
                  ? drawer.type === "entity" && (drawer.aggregateMode || drawer.chemical)
                    ? t("聚合知识详情", "Aggregated knowledge")
                    : t("实体详情", "Entity details")
                  : detailKind === "chunk"
                    ? t("切片详情", "Chunk details")
                    : t("引用原文", "Source citation")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {props.canGoBack ? (
              <Button variant="outline" size="sm" onClick={props.onBack}>
                {t("返回", "Back")}
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" onClick={props.onClose}>
              {t("关闭", "Close")}
            </Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 scrollbar-thin">
          {drawer.type === "pending" ? (
            drawer.error ? (
              <p role="alert" className="text-sm text-destructive">{drawer.error}</p>
            ) : (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />
                {t("正在读取详情…", "Loading details…")}
              </p>
            )
          ) : drawer.type === "event" ? (
            <EventDetailPanel
              detail={drawer.detail}
              onOpenEntity={props.onOpenEntity}
            />
          ) : drawer.type === "entity" ? (
            <EntityDetailPanel
              key={drawer.detail.entity.id}
              detail={drawer.detail}
              sameNameDetails={drawer.sameNameDetails}
              chemical={drawer.chemical}
              aggregateMode={drawer.aggregateMode}
              onOpenEvent={props.onOpenEvent}
              onOpenEntity={(entityId) =>
                void props.onOpenEntity(entityId, { aggregate: false, pushHistory: true })
              }
            />
          ) : drawer.type === "chunk" ? (
            <ChunkDetailPanel
              detail={drawer.detail}
              onOpenEvent={props.onOpenEvent}
              onOpenEntity={props.onOpenEntity}
            />
          ) : (
            <CitationDetailPanel citation={drawer.citation} />
          )}
        </div>
      </aside>
    </div>
  );
}

function EventDetailPanel({
  detail,
  onOpenEntity,
}: {
  detail: EventDetailRecord;
  onOpenEntity: (entityId: string) => void;
}) {
  const { t } = useI18n();
  const uncategorized = t("未分类", "Uncategorized");
  const categoryLabel = normalizeEventCategory(detail.event.category, uncategorized);
  return (
    <div className="space-y-4">
      <Entry trace={{eventId:detail.event.id,label:detail.event.title}}/>
      <PanelInfo
        label={t("所属文档", "Source document")}
        value={detail.document?.title ?? t("未知文档", "Unknown document")}
      />
      <DocumentSourceDetails document={detail.document} />
      <PanelInfo label={t("事件分类", "Event category")} value={categoryLabel} />
      {detail.event.summary && detail.event.content && detail.event.summary !== detail.event.content &&
        <PanelInfo label={t("事件摘要", "Summary")} value={detail.event.summary} multiline />}
      {Boolean(detail.event.keywords?.length) &&
        <PanelInfo label={t("事件关键词", "Event keywords")} value={detail.event.keywords!.join(" · ")} multiline />}
      <PanelInfo
        label={t("事件内容", "Event content")}
        value={detail.event.content || detail.event.summary}
        multiline
      />
      <PanelSection title={t("关联实体", "Related entities")}>
        <div className="flex flex-wrap gap-2">
          {detail.entities.length === 0 ? (
            <EmptyLine text={t("暂无关联实体。", "No related entities.")} />
          ) : (
            detail.entities.map((entity) => (
              <div key={entity.id} className="lib-row">
              <button key={entity.id} onClick={() => onOpenEntity(entity.id)}>
                <Badge><RichTextFragment text={entity.name} /></Badge>
              </button>
              <Entry trace={{eventId:detail.event.id,entityId:entity.id,label:entity.name}}>关系证据</Entry></div>
            ))
          )}
        </div>
      </PanelSection>
      <PanelSection title={t("关联切片", "Related chunk")}>
        {detail.chunk ? (
          <Card>
            <CardContent>
              <div className="mb-2 text-xs text-muted-foreground">
                <RichTextFragment
                  text={
                    detail.chunk.heading ||
                    t(
                      `排序 ${detail.chunk.rank ?? 0}`,
                      `Rank ${detail.chunk.rank ?? 0}`,
                    )
                  }
                />
              </div>
              <p className="whitespace-pre-wrap text-sm leading-6">
                <RichTextFragment text={detail.chunk.content} />
              </p>
              {detail.chunk.rawContent && detail.chunk.rawContent !== detail.chunk.content &&
                <PanelInfo label={t("原始切片", "Raw chunk")} value={detail.chunk.rawContent} multiline />}
            </CardContent>
          </Card>
        ) : (
          <EmptyLine text={t("没有关联切片。", "No related chunk.")} />
        )}
      </PanelSection>
    </div>
  );
}

function AtlasKnowledgePanel({ input, onEvent, onEntity }: {
  input: AtlasKnowledgeOpenInput; onEvent: (id: string) => void; onEntity: (id: string) => void;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<Extract<LoadedDetailDrawer, {type: "entity"}>>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify(input);
  useEffect(() => {
    const request = new AbortController();
    setError(undefined);
    setData(undefined);
    async function load() {
      const chemical = input.chemical;
      // A second, case-folded name lookup could expand a literal formula
      // or grade to unrelated records. Reuse the exact project-scoped IDs.
      const bundle = input.confirmedIds
        ? await api.getEntitiesKnowledgeBundle(input.confirmedIds, request.signal)
        : chemical ? await api.getChemicalKnowledgeBundle({
            terms: chemicalIdentityTerms(chemical), chemicalName: chemical.name,
            cas: chemical.cas, projectId: input.projectId
          }, request.signal)
        : await api.getAtlasKnowledgeByNames(input.names, input.projectId, request.signal);
      if (request.signal.aborted) return;
      const events = input.document
        ? bundle.events.filter(event => (event.documentId ?? event.document?.id) === input.document!.id)
        : bundle.events;
      if (bundle.entities.length === 0 || (input.document && !events.length)) {
        throw new Error(t("没有可打开的知识记录", "No knowledge records to open"));
      }
      const primary =
        pickPrimaryKnowledgeEntity(bundle.entities) ??
        bundle.entities[0];
      const detail: EntityDetailRecord = {
        entity: {
          ...primary,
          eventCount: primary.eventCount,
        },
        events,
      };
      const sameNameDetails = bundle.entities
        .filter((entity) => entity.id !== primary.id)
        .map((entity) => ({
          entity: {
            ...entity,
            eventCount: entity.eventCount,
          },
          events: [],
        }));
      setData({
        type: "entity",
        detail,
        sameNameDetails:
          sameNameDetails.length > 0 ? sameNameDetails : undefined,
        chemical,
        aggregateMode: true,
      });
    }
    void load().catch(err => {
      if (!request.signal.aborted) setError(err instanceof Error ? err.message : String(err));
    });
    return () => request.abort();
  }, [key, retry]);
  if (error) return <p role="alert" className="text-sm">{error}
    <button className="ml-2 text-primary" onClick={() => setRetry(retry + 1)}>{t("重试", "Retry")}</button></p>;
  if (!data) return <p role="status" className="py-4 text-sm text-muted-foreground">{t("正在读取知识…", "Loading knowledge…")}</p>;
  return <EntityDetailPanel detail={data.detail} sameNameDetails={data.sameNameDetails} chemical={data.chemical}
    aggregateMode isAtlasKnowledge onOpenEvent={onEvent} onOpenEntity={onEntity} />;
}

function EntityDetailPanel({
  detail,
  sameNameDetails,
  chemical,
  aggregateMode,
  isAtlasKnowledge,
  onOpenEvent,
  onOpenEntity,
}: {
  detail: EntityDetailRecord;
  sameNameDetails?: EntityDetailRecord[];
  chemical?: Chemical;
  aggregateMode?: boolean;
  isAtlasKnowledge?: boolean;
  onOpenEvent: (eventId: string) => void;
  onOpenEntity: (entityId: string) => void;
}) {
  const { t } = useI18n();
  const uncategorized = t("未分类", "Uncategorized");
  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(
    () => new Set(),
  );
  const [categoryQuery, setCategoryQuery] = useState("");
  const [categoriesExpanded, setCategoriesExpanded] = useState(false);
  const [rawRecordsOpen, setRawRecordsOpen] = useState(false);
  const eventPageSize = 16;
  const [visibleEventCount, setVisibleEventCount] = useState(eventPageSize);
  const allEntityDetails = useMemo(
    () => [detail, ...(sameNameDetails ?? [])],
    [detail, sameNameDetails],
  );
  const resolvedChemical =
    chemical ?? resolveEntityChemical(detail.entity) ?? undefined;
  const aggregatedEvents = useMemo(() => {
    const events: EventRecord[] = [];
    const seen = new Set<string>();
    for (const item of allEntityDetails) {
      for (const event of item.events) {
        if (seen.has(event.id)) continue;
        seen.add(event.id);
        events.push(event);
      }
    }
    return events;
  }, [allEntityDetails]);
  const typeLabels = useMemo(() => {
    const labels: string[] = [];
    const seen = new Set<string>();
    for (const item of allEntityDetails) {
      const type = item.entity.type.trim();
      if (!type) continue;
      const key = type.toLocaleLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      labels.push(type);
    }
    return labels;
  }, [allEntityDetails]);
  const aliasLabels = useMemo(() => {
    if (!resolvedChemical) return [] as string[];
    return [...new Set(resolvedChemical.aliases ?? [])].filter(Boolean);
  }, [resolvedChemical]);
  const categoryOptions = useMemo(
    () => buildEventCategoryOptions(aggregatedEvents, uncategorized),
    [aggregatedEvents, uncategorized],
  );
  const filteredEvents = useMemo(
    () =>
      filterEventsByCategories(
        aggregatedEvents,
        selectedCategories,
        uncategorized,
      ),
    [aggregatedEvents, selectedCategories, uncategorized],
  );
  const entityEventCount = detail.entity.eventCount ?? aggregatedEvents.length;
  const limitedEventCount = !aggregateMode && entityEventCount > aggregatedEvents.length
    ? entityEventCount : null;
  const hasCategoryFilter = selectedCategories.size > 0;
  const showAggregateChrome =
    Boolean(aggregateMode) ||
    Boolean(resolvedChemical) ||
    allEntityDetails.length > 1;

  function toggleCategory(category: string) {
    setVisibleEventCount(eventPageSize);
    setSelectedCategories((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }

  return (
    <div className="space-y-4">
      <div className="lib-row"><Entry trace={{entityIds:allEntityDetails.map(x=>x.entity.id),label:detail.entity.name}}/><Entry chain term={detail.entity.name}/><Entry term={detail.entity.name}/></div>
      {showAggregateChrome && (!isAtlasKnowledge || resolvedChemical) ? (
        <div className="rounded-xl border border-border bg-muted/20 p-3">
          {resolvedChemical ? (
            <div className="space-y-1 text-xs leading-5 text-muted-foreground">
              {resolvedChemical.english ? (
                <div>
                  {t("英文名", "English")}：{resolvedChemical.english}
                </div>
              ) : null}
              {resolvedChemical.cas ? (
                <div>CAS：{resolvedChemical.cas}</div>
              ) : null}
              {aliasLabels.length > 0 ? (
                <div>
                  {t("别名", "Aliases")}：{aliasLabels.join(" / ")}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="text-xs leading-5 text-muted-foreground">
              {t(
                "已确认同化学身份的记录已汇总；未确认身份不会合并。",
                "Only confirmed chemical identities are aggregated; ambiguous records stay separate.",
              )}
            </div>
          )}
          {!isAtlasKnowledge && typeLabels.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {typeLabels.map((type) => (
                <Badge key={type}>{type}</Badge>
              ))}
            </div>
          ) : null}
        </div>
      ) : !isAtlasKnowledge ? (
        <>
          <PanelInfo label={t("类型", "Type")} value={detail.entity.type} />
          <PanelInfo
            label={t("描述", "Description")}
            value={detail.entity.description || detail.entity.normalizedName}
            multiline
          />
        </>
      ) : null}

      <PanelSection
        title={
          hasCategoryFilter
            ? t(
                `关联事件（${filteredEvents.length}/${aggregatedEvents.length}）`,
                `Related events (${filteredEvents.length}/${aggregatedEvents.length})`,
              )
            : t(
                `关联事件（${aggregatedEvents.length}）`,
                `Related events (${aggregatedEvents.length})`,
              )
        }
      >
        {limitedEventCount !== null && (
          <p className="mb-2 text-xs text-muted-foreground">
            {t(`此处显示 ${aggregatedEvents.length} / ${limitedEventCount.toLocaleString()} 条。其余事件可在图谱中翻批查看。`,
              `Showing ${aggregatedEvents.length} of ${limitedEventCount.toLocaleString()} here. Browse the remaining events in the graph.`)}
          </p>
        )}
        {aggregatedEvents.length > 0 ? (
          <EventCategoryFilter
            options={categoryOptions}
            selectedCategories={selectedCategories}
            query={categoryQuery}
            expanded={categoriesExpanded}
            uncategorizedLabel={uncategorized}
            onQueryChange={setCategoryQuery}
            onToggleCategory={toggleCategory}
            onClear={() => {
              setSelectedCategories(new Set());
              setVisibleEventCount(eventPageSize);
            }}
            onToggleExpanded={() => setCategoriesExpanded((value) => !value)}
          />
        ) : null}
        <div className="space-y-2">
          {aggregatedEvents.length === 0 ? (
            <EmptyLine text={t("暂无关联事件。", "No related events.")} />
          ) : filteredEvents.length === 0 ? (
            <EmptyLine
              text={t(
                "当前分类筛选下没有事件。",
                "No events match the selected categories.",
              )}
            />
          ) : (
            filteredEvents.slice(0, visibleEventCount).map((event) => {
              const categoryLabel = normalizeEventCategory(
                event.category,
                uncategorized,
              );
              return (
                <button
                  key={event.id}
                  className="w-full rounded-md border border-border p-3 text-left hover:bg-accent"
                  onClick={() => onOpenEvent(event.id)}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 text-sm font-medium">
                      <RichTextFragment text={event.title} />
                    </div>
                    <Badge className="shrink-0">{categoryLabel}</Badge>
                  </div>
                  <DocumentSourceSummary document={event.document} compact />
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                    <RichTextFragment text={event.summary || event.content} />
                  </p>
                </button>
              );
            })
          )}
        </div>
        {visibleEventCount < filteredEvents.length && (
          <Button type="button" variant="outline" size="sm" className="mt-2"
            onClick={() => setVisibleEventCount((count) => count + eventPageSize)}>
            {t("显示更多事件", "Show more events")}
          </Button>
        )}
      </PanelSection>

      {allEntityDetails.length > 1 || showAggregateChrome ? (
        <PanelSection
          title={t("原始实体记录与来源", "Original entity records and sources")}
        >
          <button
            type="button"
            className="mb-2 rounded-md border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => setRawRecordsOpen((value) => !value)}
          >
            {rawRecordsOpen
              ? t("收起原始记录", "Collapse original records")
              : t(
                  `展开 ${allEntityDetails.length} 条原始记录`,
                  `Expand ${allEntityDetails.length} original records`,
                )}
          </button>
          {rawRecordsOpen ? (
            <div className="space-y-2">
              {allEntityDetails.map((item) => (
                <SameNameEntityDetailCard
                  key={item.entity.id}
                  detail={item}
                  isCurrent={item.entity.id === detail.entity.id}
                  onOpenEntity={onOpenEntity}
                />
              ))}
            </div>
          ) : null}
        </PanelSection>
      ) : null}
    </div>
  );
}

function EventCategoryFilter(props: {
  options: Array<{ category: string; count: number }>;
  selectedCategories: Set<string>;
  query: string;
  expanded: boolean;
  uncategorizedLabel: string;
  onQueryChange: (value: string) => void;
  onToggleCategory: (category: string) => void;
  onClear: () => void;
  onToggleExpanded: () => void;
}) {
  const { t } = useI18n();
  const selectedOptions = useMemo(
    () =>
      props.options.filter((option) =>
        props.selectedCategories.has(option.category),
      ),
    [props.options, props.selectedCategories],
  );
  const query = props.query.trim().toLocaleLowerCase();
  const matchedOptions = useMemo(() => {
    if (!query) {
      return props.options;
    }
    return props.options.filter((option) =>
      option.category.toLocaleLowerCase().includes(query),
    );
  }, [props.options, query]);
  const visibleOptions = useMemo(() => {
    if (props.expanded || query) {
      return matchedOptions;
    }
    const preferred = matchedOptions.slice(0, EVENT_CATEGORY_DEFAULT_VISIBLE);
    const selectedMissing = selectedOptions.filter(
      (option) =>
        !preferred.some((item) => item.category === option.category),
    );
    return [...preferred, ...selectedMissing];
  }, [matchedOptions, props.expanded, query, selectedOptions]);
  const hiddenCount = Math.max(
    0,
    props.options.length - EVENT_CATEGORY_DEFAULT_VISIBLE,
  );
  const showSearch =
    props.expanded || props.options.length > EVENT_CATEGORY_DEFAULT_VISIBLE;

  if (props.options.length === 0) {
    return null;
  }

  return (
    <div className="mb-3 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          className={cn(
            "rounded-full border px-2.5 py-1 text-[11px] transition-colors",
            props.selectedCategories.size === 0
              ? "border-primary/40 bg-primary/[0.12] text-foreground"
              : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
          onClick={props.onClear}
        >
          {t("全部", "All")}
          <span className="ml-1 text-muted-foreground">
            {props.options.reduce((sum, option) => sum + option.count, 0)}
          </span>
        </button>
        {visibleOptions.map((option) => {
          const checked = props.selectedCategories.has(option.category);
          return (
            <button
              key={option.category}
              type="button"
              className={cn(
                "inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition-colors",
                checked
                  ? "border-primary/40 bg-primary/[0.12] text-foreground"
                  : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
              onClick={() => props.onToggleCategory(option.category)}
              title={option.category}
            >
              <span className="max-w-[7.5rem] truncate">{option.category}</span>
              <span className="text-muted-foreground">{option.count}</span>
            </button>
          );
        })}
        {hiddenCount > 0 && !query ? (
          <button
            type="button"
            className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={props.onToggleExpanded}
          >
            {props.expanded
              ? t("收起", "Collapse")
              : t(`+${hiddenCount}`, `+${hiddenCount}`)}
          </button>
        ) : null}
      </div>
      {showSearch ? (
        <Input
          value={props.query}
          onChange={(event) => props.onQueryChange(event.target.value)}
          placeholder={t("搜索分类", "Search categories")}
          className="h-8 text-xs"
        />
      ) : null}
    </div>
  );
}

function SameNameEntityDetailCard({
  detail,
  isCurrent,
  onOpenEntity,
}: {
  detail: EntityDetailRecord;
  isCurrent: boolean;
  onOpenEntity: (entityId: string) => void;
}) {
  const { t } = useI18n();
  const eventCount = detail.entity.eventCount ?? detail.events.length;
  return (
    <Card>
      <CardContent className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-medium">
              <RichTextFragment text={detail.entity.name} />
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              <RichTextFragment text={detail.entity.type} />
            </div>
          </div>
          {isCurrent ? <Badge>{t("当前", "Current")}</Badge> : null}
        </div>
        <div className="text-xs leading-5 text-muted-foreground">
          <RichTextFragment
            text={
              detail.entity.description ||
              detail.entity.normalizedName ||
              t("无描述", "No description")
            }
          />
        </div>
        <div className="text-xs text-muted-foreground">
          {t("来源", "Source")}：
          {detail.entity.sourceName ||
            detail.source?.name ||
            t("未知来源", "Unknown source")}
        </div>
        <div className="text-xs text-muted-foreground">
          {t(
            `${eventCount} 个关联事件`,
            `${eventCount} related events`,
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onOpenEntity(detail.entity.id)}
        >
          {t("查看此原始记录", "View this record")}
        </Button>
      </CardContent>
    </Card>
  );
}

function ChunkDetailPanel({
  detail,
  onOpenEvent,
  onOpenEntity,
}: {
  detail: ChunkDrawerDetail;
  onOpenEvent: (eventId: string) => void;
  onOpenEntity: (entityId: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <CitationDetailPanel citation={detail.citation} />
      <PanelSection
        title={t(
          `关联事件（${detail.events.length}）`,
          `Related events (${detail.events.length})`,
        )}
      >
        <div className="space-y-2">
          {detail.events.length === 0 ? (
            <EmptyLine text={t("暂无关联事件。", "No related events.")} />
          ) : (
            detail.events.map((event) => (
              <button
                key={event.id}
                className="w-full rounded-md border border-border p-3 text-left hover:bg-accent"
                onClick={() => onOpenEvent(event.id)}
              >
                <div className="text-sm font-medium">
                  <RichTextFragment text={event.title} />
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                  <RichTextFragment text={event.summary || event.content} />
                </p>
              </button>
            ))
          )}
        </div>
      </PanelSection>
      <PanelSection
        title={t(
          `关联实体（${detail.entities.length}）`,
          `Related entities (${detail.entities.length})`,
        )}
      >
        <div className="flex flex-wrap gap-2">
          {detail.entities.length === 0 ? (
            <EmptyLine text={t("暂无关联实体。", "No related entities.")} />
          ) : (
            detail.entities.map((entity) => (
              <button key={entity.id} onClick={() => onOpenEntity(entity.id)}>
                <Badge>
                  <RichTextFragment text={entity.name} />
                </Badge>
              </button>
            ))
          )}
        </div>
      </PanelSection>
    </div>
  );
}

function CitationDetailPanel({ citation }: { citation: AnswerCitation }) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      {citation.chunkId&&<Entry trace={{chunkId:citation.chunkId}}/>}
      <PanelInfo
        label={t("切片标题", "Chunk title")}
        value={
          citation.heading ||
          t(`引用 ${citation.index}`, `Citation ${citation.index}`)
        }
      />
      <div className="grid grid-cols-2 gap-3">
        <PanelInfo
          label={t("排序", "Rank")}
          value={citation.rank == null ? "-" : String(citation.rank)}
        />
        <PanelInfo
          label={t("得分", "Score")}
          value={citation.score == null ? "-" : citation.score.toFixed(4)}
        />
      </div>
      {citation.query ? (
        <PanelInfo
          label={t("搜索语句", "Search query")}
          value={citation.query}
          multiline
        />
      ) : null}
      <PanelInfo label={t("切片 ID", "Chunk ID")} value={citation.chunkId} />
      {citation.documentId ? (
        <PanelInfo
          label={t("文档 ID", "Document ID")}
          value={citation.documentId}
        />
      ) : null}
      <DocumentSourceDetails document={citation.document} />
      <PanelSection title={t("原文块", "Original chunk")}>
        <Card>
          <CardContent>
            <p className="whitespace-pre-wrap break-words text-sm leading-6">
              <RichTextFragment text={citation.content} />
            </p>
            {citation.rawContent && citation.rawContent !== citation.content &&
              <PanelInfo label={t("原始切片", "Raw chunk")} value={citation.rawContent} multiline />}
          </CardContent>
        </Card>
      </PanelSection>
    </div>
  );
}

function PanelSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
        {action}
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

function PanelInfo({
  label,
  value,
  multiline,
}: {
  label: string;
  value: string;
  multiline?: boolean;
}) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-xs font-medium text-muted-foreground">
        {label}
      </div>
      <div
        className={cn(
          "break-words text-sm",
          multiline && "whitespace-pre-wrap leading-6",
        )}
      >
        <RichTextFragment text={value} />
      </div>
    </div>
  );
}

function DocumentSourceSummary({
  document,
  compact,
}: {
  document?: DocumentRecord | null;
  compact?: boolean;
}) {
  const { t } = useI18n();
  if (!hasDocumentSource(document)) {
    return null;
  }
  const parts = [
    document?.sourceName || document?.title,
    document?.sourceDate,
    document?.sourceAuthor,
    document?.sourceType,
  ].filter(Boolean);
  if (parts.length === 0 && !document?.sourceUrl) {
    return null;
  }
  return (
    <div
      className={cn(
        "min-w-0 text-xs leading-5 text-muted-foreground",
        compact
          ? "mt-1 line-clamp-2"
          : "rounded-md border border-border bg-muted/30 p-2",
      )}
    >
      <span className="font-medium text-foreground/80">
        {t("来源", "Source")}：
      </span>
      <RichTextFragment text={parts.join(" · ")} />
      {document?.sourceUrl ? (
        <>
          {parts.length > 0 ? " · " : ""}
          {compact ? (
            <span>{t("有链接", "Has link")}</span>
          ) : (
            <a
              className="underline underline-offset-2"
              href={document.sourceUrl}
              target="_blank"
              rel="noreferrer"
            >
              {t("链接", "Link")}
            </a>
          )}
        </>
      ) : null}
    </div>
  );
}

function DocumentSourceDetails({
  document,
}: {
  document?: DocumentRecord | null;
}) {
  const { t } = useI18n();
  if (!hasDocumentSource(document)) {
    return null;
  }
  const rows = [
    [t("来源名称", "Source name"), document?.sourceName],
    [t("来源类型", "Source type"), document?.sourceType],
    [t("来源日期", "Source date"), document?.sourceDate],
    [t("来源作者", "Source author"), document?.sourceAuthor],
    [t("来源链接", "Source URL"), document?.sourceUrl],
  ].filter(([, value]) => Boolean(value));
  if (rows.length === 0) {
    return null;
  }
  return (
    <div className="rounded-lg border border-border bg-muted/25 p-3">
      <div className="mb-2 text-xs font-medium text-muted-foreground">
        {t("来源信息", "Source information")}
      </div>
      <div className="space-y-1.5">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="grid gap-1 text-xs sm:grid-cols-[72px_minmax(0,1fr)]"
          >
            <span className="text-muted-foreground">{label}</span>
            {label === t("来源链接", "Source URL") ? (
              <a
                className="break-all text-primary underline underline-offset-2"
                href={String(value)}
                target="_blank"
                rel="noreferrer"
              >
                {String(value)}
              </a>
            ) : (
              <span className="break-words text-foreground">
                <RichTextFragment text={String(value)} />
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function hasDocumentSource(document?: DocumentRecord | null) {
  return Boolean(
    document?.sourceName ||
    document?.sourceType ||
    document?.sourceDate ||
    document?.sourceAuthor ||
    document?.sourceUrl,
  );
}

function Metric({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="chem-metric rounded-xl border border-border px-3 py-3">
      <div className="text-xl font-bold tracking-tight">{value}</div>
      <div className="mt-0.5 text-[11px] font-medium text-muted-foreground">
        {label}
      </div>
    </div>
  );
}

function MiniButton({
  children,
  danger,
  onClick,
}: {
  children: ReactNode;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={cn(
        "rounded px-2 py-1 text-xs text-muted-foreground hover:bg-background hover:text-foreground",
        danger && "text-red-600 hover:text-red-700",
      )}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function JsonBlock({
  title,
  value,
  compact,
  preserveRaw,
  maxChars,
}: {
  title: string;
  value: unknown;
  compact?: boolean;
  preserveRaw?: boolean;
  maxChars?: number;
}) {
  const { t } = useI18n();
  const content = safeStringifyJson(value, { maxChars });
  const renderedValue = preserveRaw ? content : formatDataContent(content, t);
  return (
    <div className="min-w-0">
      <div className="mb-1 text-xs font-medium text-muted-foreground">
        {title}
      </div>
      <pre
        className={cn(
          "overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-xs leading-5",
          compact ? "max-h-64" : "max-h-96",
        )}
      >
        {renderedValue}
      </pre>
    </div>
  );
}

function EmptyLine({ text }: { text: string }) {
  return (
    <div className="rounded-md px-3 py-2 text-xs text-muted-foreground">
      {text}
    </div>
  );
}

function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="flex min-h-48 flex-col items-center justify-center rounded-lg border border-dashed border-border p-6 text-center">
      <div className="text-sm font-medium">{title}</div>
      <div className="mt-1 max-w-sm text-sm text-muted-foreground">
        {description}
      </div>
    </div>
  );
}

function resultViewLabel(view: ResultView, language: SupportedLanguage) {
  if (view === "overview") return language === "en" ? "Overview" : "概览";
  if (view === "chunks") return language === "en" ? "Chunks" : "切片";
  if (view === "events") return language === "en" ? "Events" : "事件";
  if (view === "entities") return language === "en" ? "Entities" : "实体";
  return language === "en" ? "Search" : "检索";
}

function filterByKeyword<T>(
  items: T[],
  keyword: string,
  getTitle: (item: T) => string,
) {
  if (!keyword) return items;
  return items.filter((item) =>
    normalizeKeyword(getTitle(item)).includes(keyword),
  );
}

type KnowledgeAssetEntityTypeOption = {
  type: string;
  label: string;
  count: number;
  description?: string;
};

type KnowledgeAssetEntityListRecord = EntityRecord & {
  sameNameEntities?: EntityRecord[];
  sameNameEntityCount?: number;
  sameNameEntityTypes?: string[];
  sameNameEntityDescriptions?: string[];
  hasSameNameEntities?: boolean;
};

const KNOWLEDGE_ASSET_UNCATEGORIZED_ENTITY_TYPE =
  "__sag_uncategorized_entity__";
const KNOWLEDGE_ASSET_CHEMICAL_ENTITY_GROUP = "__sag_chemical_entity_group__";
const KNOWLEDGE_ASSET_CHEMICAL_TYPE_KEYWORDS = [
  "原料",
  "中间体",
  "产品",
  "下游产品",
  "联产品",
  "副产品",
  "催化剂",
  "牌号",
  "规格",
  "化学品",
  "化工品",
  "溶剂",
  "添加剂",
  "助剂",
  "单体",
  "聚合物",
  "材料",
  "rawmaterial",
  "intermediate",
  "product",
  "downstreamproduct",
  "coproduct",
  "byproduct",
  "catalyst",
  "grade",
  "specification",
  "chemical",
  "solvent",
  "additive",
  "monomer",
  "polymer",
  "material",
];

function buildKnowledgeAssetEntityTypeOptions(
  entities: EntityRecord[],
  language: SupportedLanguage,
): KnowledgeAssetEntityTypeOption[] {
  const counts = new Map<
    string,
    { count: number; firstIndex: number; rawType: string }
  >();
  let chemicalCount = 0;
  entities.forEach((entity, index) => {
    const type = normalizeKnowledgeAssetEntityType(entity.type);
    const current = counts.get(type) ?? {
      count: 0,
      firstIndex: index,
      rawType: type,
    };
    current.count += 1;
    counts.set(type, current);
    if (isChemicalKnowledgeAssetEntityType(entity.type)) {
      chemicalCount += 1;
    }
  });

  const options: Array<
    KnowledgeAssetEntityTypeOption & { firstIndex: number }
  > = [...counts.entries()]
    .map(([type, count]) => ({
      type,
      label: formatKnowledgeAssetEntityTypeLabel(type, language),
      count: count.count,
      firstIndex: count.firstIndex,
    }))
    .sort(
      (left, right) =>
        right.count - left.count ||
        left.label.localeCompare(right.label) ||
        left.firstIndex - right.firstIndex,
    );

  const actualOptions = options.map(
    ({ firstIndex: _firstIndex, ...option }) => option,
  );
  if (chemicalCount <= 0) return actualOptions;
  return [
    {
      type: KNOWLEDGE_ASSET_CHEMICAL_ENTITY_GROUP,
      label: language === "en" ? "Chemical products" : "产品大类",
      count: chemicalCount,
      description:
        language === "en"
          ? "Raw materials, intermediates, products, downstream products, co-products, by-products, catalysts, grades/specifications, and similar chemical-related types."
          : "原料、中间体、产品、下游产品、联产品、副产品、催化剂、牌号/规格等产品相关类型。",
    },
    ...actualOptions,
  ];
}

function filterKnowledgeAssetEntityTypeOptions(
  options: KnowledgeAssetEntityTypeOption[],
  query: string,
) {
  const normalizedQuery = normalizeKnowledgeAssetSearchText(query);
  if (!normalizedQuery) return options;
  return options.filter(
    (option) =>
      knowledgeAssetMatchScore(
        `${option.label} ${option.type} ${option.description ?? ""}`,
        normalizedQuery,
      ) > 0,
  );
}

function filterKnowledgeAssetEntities(
  entities: EntityRecord[],
  query: string,
  selectedTypes: Set<string>,
) {
  const normalizedQuery = normalizeKnowledgeAssetSearchText(query);
  return entities.filter((entity) => {
    const matchesKeyword =
      !normalizedQuery ||
      knowledgeAssetMatchScore(
        `${entity.name} ${entity.type} ${entity.description ?? ""}`,
        normalizedQuery,
      ) > 0;
    const matchesType =
      selectedTypes.size === 0 ||
      matchesKnowledgeAssetEntityTypeFilter(entity.type, selectedTypes);
    return matchesKeyword && matchesType;
  });
}

function dedupeKnowledgeAssetEntities(
  entities: EntityRecord[],
): KnowledgeAssetEntityListRecord[] {
  const groups = new Map<string, EntityRecord[]>();
  const groupOrder: string[] = [];
  for (const entity of entities) {
    const key = getKnowledgeAssetEntityNameKey(entity);
    if (!key) continue;
    const group = groups.get(key);
    if (group) {
      group.push(entity);
    } else {
      groups.set(key, [entity]);
      groupOrder.push(key);
    }
  }

  return groupOrder.map((key) => {
    const sameNameEntities = groups.get(key) ?? [];
    const representative =
      pickKnowledgeAssetEntityRepresentative(sameNameEntities);
    const sameNameEntityTypes = uniqueKnowledgeAssetValues(
      sameNameEntities.map((entity) => entity.type),
    );
    const sameNameEntityDescriptions = uniqueKnowledgeAssetValues(
      sameNameEntities
        .map((entity) => entity.description)
        .filter((description): description is string =>
          Boolean(description?.trim()),
        ),
    );
    const aggregatedEventCount = sameNameEntities.reduce(
      (sum, entity) => sum + (entity.eventCount ?? 0),
      0,
    );
    return {
      ...representative,
      eventCount: aggregatedEventCount || representative.eventCount,
      sameNameEntities,
      sameNameEntityCount: sameNameEntities.length,
      sameNameEntityTypes,
      sameNameEntityDescriptions,
      hasSameNameEntities: sameNameEntities.length > 1,
    };
  });
}

function pickKnowledgeAssetEntityRepresentative(entities: EntityRecord[]) {
  return [...entities].sort((left, right) => {
    const eventDiff = (right.eventCount ?? 0) - (left.eventCount ?? 0);
    if (eventDiff !== 0) return eventDiff;
    const descriptionDiff =
      Number(Boolean(right.description?.trim())) -
      Number(Boolean(left.description?.trim()));
    if (descriptionDiff !== 0) return descriptionDiff;
    return (
      left.name.localeCompare(right.name) ||
      left.type.localeCompare(right.type) ||
      left.id.localeCompare(right.id)
    );
  })[0];
}

function getKnowledgeAssetEntityNameKey(
  entity: Pick<EntityRecord, "name" | "normalizedName">,
) {
  return normalizeKnowledgeAssetSearchText(
    entity.normalizedName || entity.name,
  );
}

function uniqueKnowledgeAssetValues(values: string[]) {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    const key = normalizeKnowledgeAssetSearchText(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

function formatKnowledgeAssetListPreview(values: string[], maxItems: number) {
  const visible = values.slice(0, maxItems);
  const extraCount = Math.max(0, values.length - visible.length);
  return extraCount > 0
    ? `${visible.join(" / ")} +${extraCount}`
    : visible.join(" / ");
}

type KnowledgeAssetEntityExportMetadata = {
  scope: KnowledgeAssetEntityScope;
  project: string;
  document: string;
  keyword: string;
  selectedTypes: string[];
  matchedEntityNames: number;
  matchedEntityRows: number;
  totalEntityNames: number;
  totalEntityRows: number;
  exportedAt: string;
};

type KnowledgeAssetEntityExportEvent = {
  id: string;
  title: string;
  summary: string;
  content: string;
  documentId: string;
  documentTitle: string;
};

type KnowledgeAssetEntityExportVariant = {
  id: string;
  sourceId: string;
  type: string;
  name: string;
  normalizedName: string;
  description: string;
  relatedEventCount: number;
  relatedEvents: KnowledgeAssetEntityExportEvent[];
};

type KnowledgeAssetEntityExportGroup = {
  representativeId: string;
  name: string;
  normalizedName: string;
  types: string[];
  descriptions: string[];
  sameNameCount: number;
  relatedEventCount: number;
  relatedEvents: KnowledgeAssetEntityExportEvent[];
  variants: KnowledgeAssetEntityExportVariant[];
};

async function buildKnowledgeAssetEntityExportGroups(
  entities: KnowledgeAssetEntityListRecord[],
): Promise<KnowledgeAssetEntityExportGroup[]> {
  const groups: KnowledgeAssetEntityExportGroup[] = [];
  for (const entity of entities) {
    const sourceEntities = getKnowledgeAssetEntityExportSourceEntities(entity);
    const details = await mapKnowledgeAssetExportDetails(sourceEntities);
    groups.push(buildKnowledgeAssetEntityExportGroup(entity, details));
  }
  return groups;
}

function getKnowledgeAssetEntityExportSourceEntities(
  entity: KnowledgeAssetEntityListRecord,
) {
  const sourceEntities = entity.sameNameEntities?.length
    ? entity.sameNameEntities
    : [entity];
  const result: EntityRecord[] = [];
  const seen = new Set<string>();
  for (const sourceEntity of sourceEntities) {
    if (seen.has(sourceEntity.id)) continue;
    seen.add(sourceEntity.id);
    result.push(sourceEntity);
  }
  return result;
}

async function mapKnowledgeAssetExportDetails(entities: EntityRecord[]) {
  const details: EntityDetailRecord[] = [];
  const concurrency = 6;
  for (let index = 0; index < entities.length; index += concurrency) {
    const batch = entities.slice(index, index + concurrency);
    const batchDetails = await Promise.all(
      batch.map(async (entity) => {
        try {
          const detail = await api.getEntity(entity.id);
          return detail ?? createFallbackKnowledgeAssetEntityDetail(entity);
        } catch {
          return createFallbackKnowledgeAssetEntityDetail(entity);
        }
      }),
    );
    details.push(...batchDetails);
  }
  return details;
}

function createFallbackKnowledgeAssetEntityDetail(
  entity: EntityRecord,
): EntityDetailRecord {
  return {
    entity: {
      ...entity,
      eventCount: entity.eventCount ?? 0,
    },
    events: [],
    source: null,
  };
}

function buildKnowledgeAssetEntityExportGroup(
  representative: KnowledgeAssetEntityListRecord,
  details: EntityDetailRecord[],
): KnowledgeAssetEntityExportGroup {
  const variants = details.map(formatKnowledgeAssetExportVariant);
  const relatedEvents = uniqueKnowledgeAssetExportEvents(
    variants.flatMap((variant) => variant.relatedEvents),
  );
  const types = uniqueKnowledgeAssetValues(variants.map((variant) => variant.type));
  const descriptions = uniqueKnowledgeAssetValues(
    variants.map((variant) => variant.description),
  );
  return {
    representativeId: representative.id,
    name: representative.name,
    normalizedName: representative.normalizedName,
    types,
    descriptions,
    sameNameCount: variants.length,
    relatedEventCount: relatedEvents.length,
    relatedEvents,
    variants,
  };
}

function formatKnowledgeAssetExportVariant(
  detail: EntityDetailRecord,
): KnowledgeAssetEntityExportVariant {
  const relatedEvents = uniqueKnowledgeAssetExportEvents(
    detail.events.map(formatKnowledgeAssetExportEvent),
  );
  return {
    id: detail.entity.id,
    sourceId: detail.entity.sourceId,
    type: detail.entity.type,
    name: detail.entity.name,
    normalizedName: detail.entity.normalizedName,
    description: detail.entity.description ?? "",
    relatedEventCount: relatedEvents.length,
    relatedEvents,
  };
}

function formatKnowledgeAssetExportEvent(
  event: EventRecord,
): KnowledgeAssetEntityExportEvent {
  return {
    id: event.id,
    title: event.title,
    summary: event.summary,
    content: event.content,
    documentId: event.documentId ?? event.document?.id ?? "",
    documentTitle: event.document?.title ?? "",
  };
}

function uniqueKnowledgeAssetExportEvents(
  events: KnowledgeAssetEntityExportEvent[],
) {
  const result: KnowledgeAssetEntityExportEvent[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    const key = event.id || normalizeKnowledgeAssetSearchText(event.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(event);
  }
  return result;
}

function formatKnowledgeAssetEntitiesCsv(
  groups: KnowledgeAssetEntityExportGroup[],
  metadata: KnowledgeAssetEntityExportMetadata,
  language: SupportedLanguage,
) {
  const headers =
    language === "en"
      ? [
          "scope",
          "project",
          "document",
          "entity_name",
          "entity_types",
          "same_name_count",
          "related_event_count",
          "related_event_names",
          "same_name_entity_attributes",
          "normalized_name",
          "representative_entity_id",
        ]
      : [
          "范围",
          "项目",
          "文档",
          "实体名称",
          "实体类型汇总",
          "同名实体数量",
          "关联事件数量",
          "关联事件名称",
          "同名实体属性明细",
          "标准化名称",
          "代表实体ID",
        ];
  const scopeLabel = formatKnowledgeAssetEntityScope(metadata.scope, language);
  const lines = [
    headers.map(csvEscape).join(","),
    ...groups.map((group) =>
      [
        scopeLabel,
        metadata.project,
        metadata.scope === "project" ? "" : metadata.document,
        group.name,
        group.types.join("；"),
        String(group.sameNameCount),
        String(group.relatedEventCount),
        group.relatedEvents.map((event) => event.title).join("；"),
        formatKnowledgeAssetEntityVariantSummary(group.variants, language),
        group.normalizedName,
        group.representativeId,
      ]
        .map(csvEscape)
        .join(","),
    ),
  ];
  return lines.join("\n");
}

function formatKnowledgeAssetEntitiesMarkdown(
  groups: KnowledgeAssetEntityExportGroup[],
  metadata: KnowledgeAssetEntityExportMetadata,
  language: SupportedLanguage,
) {
  const scopeLabel = formatKnowledgeAssetEntityScope(metadata.scope, language);
  const selectedTypes =
    metadata.selectedTypes.length > 0
      ? metadata.selectedTypes.join("、")
      : language === "en"
        ? "All"
        : "全部";
  const title = language === "en" ? "# SAG entity export" : "# SAG 实体导出";
  const summaryLines =
    language === "en"
      ? [
          `- Scope: ${scopeLabel}`,
          `- Project: ${metadata.project || "-"}`,
          `- Document: ${metadata.scope === "project" ? "-" : metadata.document || "-"}`,
          `- Keyword: ${metadata.keyword || "-"}`,
          `- Selected types: ${selectedTypes}`,
          `- Deduplicated entity names: ${metadata.matchedEntityNames}/${metadata.totalEntityNames}`,
          `- Underlying entity rows: ${metadata.matchedEntityRows}/${metadata.totalEntityRows}`,
          `- Exported at: ${metadata.exportedAt}`,
        ]
      : [
          `- 范围：${scopeLabel}`,
          `- 项目：${metadata.project || "-"}`,
          `- 文档：${metadata.scope === "project" ? "-" : metadata.document || "-"}`,
          `- 关键词：${metadata.keyword || "-"}`,
          `- 选中类型：${selectedTypes}`,
          `- 去重实体名称：${metadata.matchedEntityNames}/${metadata.totalEntityNames}`,
          `- 原始实体记录：${metadata.matchedEntityRows}/${metadata.totalEntityRows}`,
          `- 导出时间：${metadata.exportedAt}`,
        ];
  const groupSections = groups.map((group, index) => {
    const heading = `${index + 1}. ${group.name}`;
    const eventLines = group.relatedEvents.length
      ? group.relatedEvents.map((event) => {
          const documentTitle = event.documentTitle
            ? language === "en"
              ? ` (${event.documentTitle})`
              : `（${event.documentTitle}）`
            : "";
          return `  - ${event.title}${documentTitle}`;
        })
      : [language === "en" ? "  - None" : "  - 暂无"];
    const variantLines = group.variants.flatMap((variant, variantIndex) => {
      const relatedEventNames = variant.relatedEvents
        .map((event) => event.title)
        .join(language === "en" ? "; " : "；");
      return language === "en"
        ? [
            `${variantIndex + 1}. Type: ${variant.type || "-"}`,
            `   Description: ${variant.description || variant.normalizedName || "-"}`,
            `   Related events (${variant.relatedEventCount}): ${relatedEventNames || "-"}`,
            `   Entity ID: ${variant.id}`,
          ]
        : [
            `${variantIndex + 1}. 类型：${variant.type || "-"}`,
            `   描述：${variant.description || variant.normalizedName || "-"}`,
            `   关联事件（${variant.relatedEventCount}）：${relatedEventNames || "-"}`,
            `   实体ID：${variant.id}`,
          ];
    });
    return [
      `## ${heading}`,
      "",
      language === "en"
        ? `- Entity types: ${group.types.join(", ") || "-"}`
        : `- 实体类型：${group.types.join("、") || "-"}`,
      language === "en"
        ? `- Same-name entities: ${group.sameNameCount}`
        : `- 同名实体数量：${group.sameNameCount}`,
      language === "en"
        ? `- Related events: ${group.relatedEventCount}`
        : `- 关联事件数量：${group.relatedEventCount}`,
      language === "en" ? "- Related event names:" : "- 关联事件名称：",
      ...eventLines,
      "",
      language === "en" ? "### Same-name entity attributes" : "### 同名实体属性",
      "",
      ...variantLines,
    ].join("\n");
  });
  return [title, "", ...summaryLines, "", ...groupSections, ""].join("\n");
}

function formatKnowledgeAssetEntitiesJson(
  groups: KnowledgeAssetEntityExportGroup[],
  metadata: KnowledgeAssetEntityExportMetadata,
) {
  return JSON.stringify(
    {
      metadata,
      summary: {
        deduplicatedEntityCount: groups.length,
        underlyingEntityCount: metadata.matchedEntityRows,
      },
      entities: groups,
    },
    null,
    2,
  );
}

function formatKnowledgeAssetEntityVariantSummary(
  variants: KnowledgeAssetEntityExportVariant[],
  language: SupportedLanguage,
) {
  return variants
    .map((variant, index) => {
      const relatedEventNames = variant.relatedEvents
        .map((event) => event.title)
        .join("；");
      if (language === "en") {
        return [
          `[${index + 1}] type: ${variant.type || "-"}`,
          `description: ${variant.description || variant.normalizedName || "-"}`,
          `related events (${variant.relatedEventCount}): ${relatedEventNames || "-"}`,
          `entity id: ${variant.id}`,
        ].join(", ");
      }
      return [
        `[${index + 1}] 类型：${variant.type || "-"}`,
        `描述：${variant.description || variant.normalizedName || "-"}`,
        `关联事件（${variant.relatedEventCount}）：${relatedEventNames || "-"}`,
        `实体ID：${variant.id}`,
      ].join("，");
    })
    .join(" | ");
}

function formatKnowledgeAssetEntityScope(
  scope: KnowledgeAssetEntityScope,
  language: SupportedLanguage,
) {
  return scope === "project"
    ? language === "en"
      ? "Project"
      : "整个项目"
    : language === "en"
      ? "Document"
      : "当前文档";
}

function buildKnowledgeAssetEntityExportFilenameBase(input: {
  projectName?: string | null;
  documentTitle?: string | null;
  scope: KnowledgeAssetEntityScope;
}) {
  const date = new Date().toISOString().slice(0, 10);
  const scope = input.scope === "project" ? "project" : "document";
  const title =
    input.scope === "project"
      ? input.projectName
      : input.documentTitle || input.projectName;
  return `sag-entities-${scope}-${sanitizeKnowledgeAssetFilenameSegment(title || "untitled")}-${date}`;
}

function sanitizeKnowledgeAssetFilenameSegment(value: string) {
  const sanitized = value
    .normalize("NFKC")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/[\s.]+$/g, "")
    .trim()
    .slice(0, 80);
  return sanitized || "untitled";
}

function markdownTableEscape(value: string) {
  return value.replace(/\r?\n/g, "<br>").replace(/\|/g, "\\|").trim();
}

function matchesKnowledgeAssetEntityTypeFilter(
  type: string,
  selectedTypes: Set<string>,
) {
  const normalizedType = normalizeKnowledgeAssetEntityType(type);
  return (
    selectedTypes.has(normalizedType) ||
    (selectedTypes.has(KNOWLEDGE_ASSET_CHEMICAL_ENTITY_GROUP) &&
      isChemicalKnowledgeAssetEntityType(type))
  );
}

function normalizeKnowledgeAssetEntityType(value: unknown) {
  const type = String(value ?? "").trim();
  return type || KNOWLEDGE_ASSET_UNCATEGORIZED_ENTITY_TYPE;
}

function formatKnowledgeAssetEntityTypeLabel(
  type: string,
  language: SupportedLanguage,
) {
  return type === KNOWLEDGE_ASSET_UNCATEGORIZED_ENTITY_TYPE
    ? language === "en"
      ? "Uncategorized"
      : "未分类"
    : type;
}

function isChemicalKnowledgeAssetEntityType(type: string) {
  const normalizedType = normalizeKnowledgeAssetSearchText(type);
  return KNOWLEDGE_ASSET_CHEMICAL_TYPE_KEYWORDS.some((keyword) =>
    normalizedType.includes(keyword),
  );
}

function knowledgeAssetMatchScore(
  label: string,
  normalizedQuery: string,
): number {
  const normalizedLabel = normalizeKnowledgeAssetSearchText(label);
  if (!normalizedLabel) return 0;
  if (normalizedLabel === normalizedQuery) return 120;
  if (normalizedLabel.startsWith(normalizedQuery)) return 105;
  if (normalizedLabel.includes(normalizedQuery)) {
    return 90 - Math.min(20, normalizedLabel.length - normalizedQuery.length);
  }
  if (normalizedQuery.includes(normalizedLabel)) return 82;
  const similarity = knowledgeAssetTrigramSimilarity(
    normalizedLabel,
    normalizedQuery,
  );
  if (similarity >= 0.18) return Math.round(similarity * 70);
  return isKnowledgeAssetSubsequence(normalizedQuery, normalizedLabel)
    ? Math.max(
        10,
        Math.round((normalizedQuery.length / normalizedLabel.length) * 45),
      )
    : 0;
}

function normalizeKnowledgeAssetSearchText(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

function knowledgeAssetTrigramSimilarity(left: string, right: string): number {
  if (left.length < 2 || right.length < 2) return 0;
  const leftParts = knowledgeAssetNgrams(left, Math.min(3, left.length));
  const rightParts = knowledgeAssetNgrams(right, Math.min(3, right.length));
  let intersection = 0;
  for (const part of leftParts) {
    if (rightParts.has(part)) intersection += 1;
  }
  return (
    intersection / Math.max(1, leftParts.size + rightParts.size - intersection)
  );
}

function knowledgeAssetNgrams(value: string, size: number): Set<string> {
  const parts = new Set<string>();
  for (let index = 0; index <= value.length - size; index += 1) {
    parts.add(value.slice(index, index + size));
  }
  return parts;
}

function isKnowledgeAssetSubsequence(
  needle: string,
  haystack: string,
): boolean {
  let index = 0;
  for (const character of haystack) {
    if (character === needle[index]) index += 1;
    if (index >= needle.length) return true;
  }
  return false;
}

function paginateItems<T>(items: T[], page: number, pageSize: number) {
  const offset = (page - 1) * pageSize;
  return items.slice(offset, offset + pageSize);
}

function normalizeKeyword(value: string) {
  return value.normalize("NFKC").trim().toLocaleLowerCase();
}

type SafeStringifyOptions = {
  maxChars?: number;
};

function safeStringifyJson(
  value: unknown,
  options: SafeStringifyOptions = {},
): string {
  const maxChars = options.maxChars ?? RAW_LOG_DETAIL_CHAR_LIMIT;
  const content =
    typeof value === "string"
      ? truncateSafeJsonString(value)
      : stringifySafeJsonValue(sanitizeJsonValueForDisplay(value));
  if (content.length <= maxChars) return content;
  return `${content.slice(0, maxChars)}\n… [truncated ${content.length - maxChars} chars]`;
}

function stringifySafeJsonValue(value: unknown): string {
  const json = JSON.stringify(value, null, 2);
  return typeof json === "string" ? json : String(value);
}

function sanitizeJsonValueForDisplay(value: unknown): unknown {
  return sanitizeSafeJsonValue(value, 0, new WeakSet<object>());
}

function sanitizeSafeJsonValue(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
): unknown {
  if (value == null || typeof value === "boolean" || typeof value === "number") {
    return value;
  }
  if (typeof value === "string") {
    return truncateSafeJsonString(value);
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "symbol" || typeof value === "function") {
    return String(value);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return sanitizeSafeJsonArray(value, depth, seen);
  }
  if (typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    if (depth >= SAFE_JSON_MAX_DEPTH) {
      return { __sagTruncated: true, reason: "max depth reached" };
    }
    seen.add(value);
    try {
      const entries = Object.entries(value as Record<string, unknown>);
      const output: Record<string, unknown> = {};
      for (const [key, entryValue] of entries.slice(0, SAFE_JSON_MAX_OBJECT_KEYS)) {
        output[key] = sanitizeSafeJsonValue(entryValue, depth + 1, seen);
      }
      if (entries.length > SAFE_JSON_MAX_OBJECT_KEYS) {
        output.__sagTruncatedKeys = entries.length - SAFE_JSON_MAX_OBJECT_KEYS;
      }
      return output;
    } finally {
      seen.delete(value);
    }
  }
  return String(value);
}

function sanitizeSafeJsonArray(
  value: unknown[],
  depth: number,
  seen: WeakSet<object>,
): unknown {
  if (looksLikeSafeJsonNumericVector(value)) {
    return {
      __sagPreview: "numeric-array",
      length: value.length,
      sample: value.slice(0, SAFE_JSON_NUMERIC_ARRAY_PREVIEW_ITEMS),
      omitted: Math.max(0, value.length - SAFE_JSON_NUMERIC_ARRAY_PREVIEW_ITEMS),
    };
  }
  if (depth >= SAFE_JSON_MAX_DEPTH) {
    return { __sagPreview: "array", length: value.length, omitted: value.length };
  }
  const items = value
    .slice(0, SAFE_JSON_MAX_ARRAY_ITEMS)
    .map((item) => sanitizeSafeJsonValue(item, depth + 1, seen));
  if (value.length > SAFE_JSON_MAX_ARRAY_ITEMS) {
    items.push({ __sagTruncatedItems: value.length - SAFE_JSON_MAX_ARRAY_ITEMS });
  }
  return items;
}

function looksLikeSafeJsonNumericVector(value: unknown[]): value is number[] {
  if (value.length < SAFE_JSON_MAX_ARRAY_ITEMS) return false;
  const sampleSize = Math.min(value.length, SAFE_JSON_NUMERIC_ARRAY_PREVIEW_ITEMS);
  for (let index = 0; index < sampleSize; index += 1) {
    if (typeof value[index] !== "number") return false;
  }
  return true;
}

function truncateSafeJsonString(value: string): string {
  if (value.length <= SAFE_JSON_MAX_STRING_LENGTH) return value;
  return `${value.slice(0, SAFE_JSON_MAX_STRING_LENGTH)}… [truncated ${
    value.length - SAFE_JSON_MAX_STRING_LENGTH
  } chars]`;
}

function loadStoredNumber(
  key: string,
  fallback: number,
  min: number,
  max: number,
) {
  const value = Number(window.localStorage.getItem(key));
  if (!Number.isFinite(value)) return fallback;
  return clampNumber(value, min, max);
}

function loadStoredBoolean(key: string, fallback: boolean) {
  const raw = window.localStorage.getItem(key);
  if (raw === "true") return true;
  if (raw === "false") return false;
  return fallback;
}

function clampNumber(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function startPanelResize(
  event: ReactPointerEvent,
  options: {
    startWidth: number;
    minWidth: number;
    maxWidth: number;
    getWidth: (startWidth: number, deltaX: number) => number;
    onResize: (width: number) => void;
  },
) {
  event.preventDefault();
  const startX = event.clientX;
  document.body.classList.add("chem-panel-resizing");
  const onPointerMove = (moveEvent: PointerEvent) => {
    const nextWidth = options.getWidth(
      options.startWidth,
      moveEvent.clientX - startX,
    );
    options.onResize(
      clampNumber(nextWidth, options.minWidth, options.maxWidth),
    );
  };
  const onPointerUp = () => {
    document.body.classList.remove("chem-panel-resizing");
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
  };
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
}

function uploadStatusLabel(
  status: UploadJobRecord["status"],
  t: (zh: string, en: string) => string,
) {
  if (status === "QUEUED") return t("排队中", "Queued");
  if (status === "RUNNING") return t("处理中", "Processing");
  if (status === "COMPLETED") return t("完成", "Completed");
  return t("失败", "Failed");
}

function uploadStageLabel(
  stage: UploadJobRecord["stage"],
  t: (zh: string, en: string) => string,
) {
  if (stage === "QUEUED") return t("排队", "Queued");
  if (stage === "READING") return t("读取文件", "Reading file");
  if (stage === "PARSING") return t("解析文档", "Parsing document");
  if (stage === "CHUNKING") return t("生成切片", "Generating chunks");
  if (stage === "EMBEDDING_CHUNKS") return t("切片向量化", "Embedding chunks");
  if (stage === "EXTRACTING_EVENTS") return t("抽取事件", "Extracting events");
  if (stage === "EMBEDDING_EVENTS")
    return t("事件与实体向量化", "Embedding events and entities");
  if (stage === "WRITING_GRAPH") return t("写入图谱", "Writing graph");
  if (stage === "COMPLETED") return t("处理完成", "Completed");
  return t("处理失败", "Failed");
}

function buildProjectGraphRequestInput(
  focus: GraphFocus | null,
): ProjectGraphRequestInput {
  const chunkIds = uniqueStrings(focus?.chunkIds ?? []).slice(0, 80);
  const eventIds = uniqueStrings(focus?.eventIds ?? []).slice(0, 160);
  const entityIds = uniqueStrings(focus?.entityIds ?? []).slice(0, 120);
  const entityName = focus?.entityName?.trim() ?? "";
  const query = focus?.query.trim() ?? "";
  const hasFocus =
    chunkIds.length > 0 ||
    eventIds.length > 0 ||
    entityIds.length > 0 ||
    Boolean(entityName);
  if (!hasFocus) {
    if (query) {
      return { query };
    }
    return {};
  }
  return {
    chunkIds,
    eventIds,
    entityIds,
    entityName: entityName || undefined,
  };
}

function buildProjectGraphLoadKey(
  projectId: string,
  input: ProjectGraphRequestInput,
) {
  return [
    projectId,
    input.limit ?? "",
    input.page ?? "",
    input.eventFilter ? JSON.stringify([input.eventFilter.mode, [...input.eventFilter.categories].sort()]) : "",
    input.query ?? "",
    input.entityName ?? "",
    uniqueStrings(input.chunkIds ?? []).sort().join(","),
    uniqueStrings(input.eventIds ?? []).sort().join(","),
    uniqueStrings(input.entityIds ?? []).sort().join(","),
  ].join("|");
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function formatDataContent(
  content: string,
  t: (zh: string, en: string) => string,
) {
  const project = t("项目", "project");
  const projectList = t("项目列表", "project list");
  const projectIds = t("项目ID列表", "project ID list");
  const projectId = t("项目ID", "project ID");
  return content
    .replaceAll("sourceIds", projectIds)
    .replaceAll("sourceId", projectId)
    .replaceAll("source_id", projectId)
    .replaceAll("sources", projectList)
    .replaceAll("source", project)
    .replaceAll("Sources", projectList)
    .replaceAll("Source", project)
    .replaceAll("projects", projectList)
    .replaceAll("projectIds", projectIds)
    .replaceAll("projectId", projectId)
    .replaceAll("来源", project);
}
