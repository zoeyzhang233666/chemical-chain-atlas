export interface SourceRecord {
  id: string;
  tenantId: string;
  name: string;
  description?: string | null;
  metadata: Record<string, unknown>;
  archivedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface DocumentRecord {
  id: string;
  sourceId: string;
  title: string;
  sourceName?: string | null;
  sourceType?: string | null;
  sourceDate?: string | null;
  sourceAuthor?: string | null;
  sourceUrl?: string | null;
  status: string;
  parseStatus: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string | null;
  source?: SourceRecord;
}

export interface EmbeddingPreview {
  dimensions?: number;
  sample?: number[];
}

export interface ChunkRecord {
  id: string;
  sourceId: string;
  documentId?: string | null;
  heading?: string | null;
  content: string;
  rawContent?: string | null;
  rank: number;
  references: string[];
  metadata: Record<string, unknown>;
  createdAt: string;
  document?: DocumentRecord | null;
  embedding?: EmbeddingPreview | null;
}

export interface EventRecord {
  keywords?: string[];
  id: string;
  sourceId: string;
  documentId?: string | null;
  chunkId?: string | null;
  title: string;
  summary: string;
  content: string;
  category?: string;
  rank: number;
  score?: number;
  document?: DocumentRecord | null;
  entityCount?: number;
  entities?: EntityRecord[];
  titleEmbedding?: EmbeddingPreview | null;
  contentEmbedding?: EmbeddingPreview | null;
}

export interface EntityRecord {
  id: string;
  sourceId: string;
  type: string;
  name: string;
  normalizedName: string;
  description?: string | null;
  sourceName?: string | null;
  eventCount?: number;
  score?: number;
  embedding?: EmbeddingPreview | null;
}

export interface EventDetailRecord {
  event: EventRecord;
  entities: EntityRecord[];
  document?: DocumentRecord | null;
  source?: SourceRecord | null;
  chunk?: {
    rawContent?: string;
    chunkId: string;
    sourceId?: string;
    documentId?: string | null;
    heading?: string;
    content: string;
    rank?: number;
  };
}

export type MentionScope = {
  term: string;
  projectId?: string;
  document?: { id: string; title: string };
  names?: string[];
};

export type AtlasMention = {
  field: MatchField;
  id: string; kind: "event" | "chunk" | "entity"; title: string; snippet: string; project: string; document: string;
};

export interface ChainAtlasEntityMatch {
  term: string;
  id: string;
  name: string;
  type: string;
}

export interface EntityDetailRecord {
  entity: EntityRecord & { eventCount: number };
  events: EventRecord[];
  source?: SourceRecord | null;
}

export interface SearchResult {
  traceId: string;
  sections: Array<{
    chunkId: string;
    sourceId: string;
    documentId?: string;
    heading?: string;
    content: string;
    rank: number;
    score: number;
  }>;
  trace?: Record<string, unknown>;
}

export type SearchMode = "standard" | "fast";
export type ChunkingMode = "heading_strict" | "token";
export type ManualImportFormat = "auto" | "json" | "csv" | "markdown";

export interface SearchProgressEvent {
  type: "step";
  status: "running" | "done" | "failed";
  key: string;
  title: string;
  detail: string;
  payload?: unknown;
  durationMs?: number;
}

export interface ProjectStatsRecord {
  documentCount: number;
  chunkCount: number;
  eventCount: number;
  entityCount: number;
}

export interface ProjectGraphChunkRecord {
  id: string;
  sourceId: string;
  documentId?: string | null;
  heading?: string | null;
  content: string;
  rank: number;
  eventCount: number;
}

export interface ProjectGraphEntityRecord {
  id: string;
  sourceId: string;
  type: string;
  name: string;
  normalizedName: string;
  eventCount: number;
}

export type MatchField = "direct" | "selectedChunk" | "title" | "entity" | "keywords" | "summary" | "content" | "heading" | "chunk" | "raw";

export interface ProjectGraphEventRecord {
  matchedText?: string;
  matchField?: MatchField;
  id: string;
  sourceId: string;
  documentId?: string | null;
  chunkId?: string | null;
  title: string;
  category?: string | null;
  rank: number;
  entityIds: string[];
}

export interface ProjectGraphEventFilter {
  mode: "include" | "exclude";
  categories: string[];
}

export interface ProjectGraphRecord {
  version?: string;
  scope?: "overview" | "focus";
  chunks: ProjectGraphChunkRecord[];
  entities: ProjectGraphEntityRecord[];
  events: ProjectGraphEventRecord[];
  eventCategories?: Array<{ category: string; count: number }>;
  eventPage?: { page: number; pageSize: number; total: number };
  edges: Array<{
    entityId: string;
    eventId: string;
  }>;
  chunkEventEdges: Array<{
    chunkId: string;
    eventId: string;
  }>;
}

export type ProjectGraphSuggestionKind = "chunk" | "entity" | "event";

export interface ProjectGraphSuggestionRecord {
  matchField?: MatchField;
  snippet?: string;
  id: string;
  kind: ProjectGraphSuggestionKind;
  label: string;
  score: number;
  weight: number;
  entityIds?: string[];
  entityCount?: number;
  relatedEventCount?: number;
  normalizedEntityName?: string;
}

export type SearchStreamEvent =
  | SearchProgressEvent
  | { type: "done"; result: SearchResult }
  | { type: "error"; message: string };

export interface ModelCallLogRecord {
  sequence: number;
  id: string;
  kind: "llm" | "embedding";
  operation: string;
  status: "SUCCEEDED" | "FAILED";
  createdAt: string;
  durationMs: number;
  request: unknown;
  response?: unknown;
  error?: string;
}

export type UploadJobStatus = "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED";
export type UploadJobKind = "upload" | "structured-import";

export type UploadJobStage =
  | "QUEUED"
  | "READING"
  | "PARSING"
  | "CHUNKING"
  | "EMBEDDING_CHUNKS"
  | "EXTRACTING_EVENTS"
  | "EMBEDDING_EVENTS"
  | "WRITING_GRAPH"
  | "COMPLETED"
  | "FAILED";

export interface UploadJobRecord {
  id: string;
  kind?: UploadJobKind;
  sourceId: string;
  fileName: string;
  title: string;
  status: UploadJobStatus;
  stage: UploadJobStage;
  message: string;
  progress: number;
  chunkCount?: number;
  eventCount?: number;
  documentCount?: number;
  currentChunk?: number;
  totalChunks?: number;
  documentId?: string;
  traceId?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface McpSessionRecord {
  id: string;
  tenantId: string;
  title: string;
  status: string;
  model?: string | null;
  sourceIds: string[];
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface McpMessageRecord {
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "tool" | "system";
  content: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface McpToolCallRecord {
  id: string;
  sessionId: string;
  messageId?: string | null;
  toolName: string;
  arguments: Record<string, unknown>;
  result?: unknown;
  status: "PENDING" | "SUCCEEDED" | "FAILED";
  durationMs?: number | null;
  error?: string | null;
  createdAt: string;
}

export interface McpSessionDetail {
  session: McpSessionRecord;
  messages: McpMessageRecord[];
  toolCalls: McpToolCallRecord[];
}

export type QuestionAnchor = { kind: "event" | "entity" | "chunk"; id: string };

export type AnswerEvidence = {
  version: 1;
  projectId: string;
  chunkIds: string[];
  eventIds: string[];
  entityIds: string[];
  citations: Array<{ index: number; chunkId: string; eventIds: string[] }>;
};

export type McpStreamEvent =
  | { type: "evidence"; evidence: AnswerEvidence }
  | { type: "stage"; label: string; detail?: string }
  | { type: "message"; message: McpMessageRecord }
  | { type: "assistant_delta"; delta: string }
  | { type: "tool_start"; toolName: string; arguments: Record<string, unknown> }
  | { type: "search_progress"; event: SearchProgressEvent }
  | { type: "tool_end"; toolCall: McpToolCallRecord }
  | { type: "done"; detail: McpSessionDetail }
  | { type: "error"; message: string };

export interface PublicAiProviderSettings {
  hasWebSearchKey?: boolean;
  id: "global";
  embeddingBaseUrl: string;
  embeddingModel: string;
  embeddingDimensions: number;
  hasEmbeddingApiKey: boolean;
  llmBaseUrl: string;
  llmModel: string;
  hasLlmApiKey: boolean;
  llmTimeoutMs: number;
  llmMaxRetries: number;
  structuredOutputMode?: "auto" | "json_schema" | "json_object" | "prompt_only";
  defaultSearchMode: SearchMode;
  defaultSearchTopK: number;
  defaultChunkingMode: ChunkingMode;
  chunkTokenLimit: number;
  chunkOverlapTokens: number;
  answerSystemPrompt: string;
  mcpSearchMode: SearchMode;
  graphDefaultLayoutStyle: string;
  welcomePromptTemplates: string[];
  longTermMemoryEnabled: boolean;
  updatedAt: string;
}

export interface PublicMcpSettings {
  clientConfigs: Array<{
    id: string;
    title: string;
    config: Record<string, unknown>;
  }>;
  tools: Array<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    example: Record<string, unknown>;
  }>;
}
