export type ManualImportFormat = "auto" | "json" | "csv" | "markdown";

export interface ManualKnowledgeEntity {
  type: string;
  name: string;
  description: string;
  relation?: string;
}

export interface ManualKnowledgeSource {
  name?: string;
  type?: string;
  date?: string;
  author?: string;
  url?: string;
}

export interface ManualKnowledgeEvent {
  title: string;
  summary: string;
  content: string;
  category?: string;
  keywords: string[];
  entities: ManualKnowledgeEntity[];
}

export interface ManualKnowledgeChunk {
  epub?: unknown;
  key: string;
  heading: string;
  content: string;
  events: ManualKnowledgeEvent[];
}

export interface ManualKnowledgeDocument {
  title: string;
  source?: ManualKnowledgeSource;
  content?: string;
  chunks: ManualKnowledgeChunk[];
  eventsWithoutChunk?: ManualKnowledgeEvent[];
}

type FlatRow = Record<string, unknown>;

type NormalizedRow = {
  documentKey: string;
  documentTitle: string;
  sourceName: string;
  sourceType: string;
  sourceDate: string;
  sourceAuthor: string;
  sourceUrl: string;
  chunkKey: string;
  chunkHeading: string;
  chunkContent: string;
  eventTitle: string;
  eventSummary: string;
  eventContent: string;
  eventCategory: string;
  keywords: string;
  entityType: string;
  entityName: string;
  entityDescription: string;
  relationDescription: string;
};

const COLUMN_ALIASES = {
  documentKey: ["document_id", "documentid", "system_document_id"],
  documentTitle: ["文档标题", "document_title", "documenttitle", "document"],
  sourceName: ["来源名称", "source_name", "sourcename", "source_title", "sourcetitle"],
  sourceType: ["来源类型", "source_type", "sourcetype"],
  sourceDate: ["来源日期", "source_date", "sourcedate", "publish_date", "published_at"],
  sourceAuthor: ["来源作者", "来源机构", "作者", "机构", "source_author", "sourceauthor", "source_org", "sourceorg", "organization", "author"],
  sourceUrl: ["来源链接", "来源URL", "来源网址", "source_url", "sourceurl", "url", "link"],
  chunkKey: ["切片编号", "切片id", "chunk_id", "chunkid", "chunk_key"],
  chunkHeading: ["切片标题", "chunk_heading", "chunkheading", "heading"],
  chunkContent: ["原文切片", "切片原文", "chunk_content", "chunkcontent", "source_text", "原文"],
  eventTitle: ["事件标题", "event_title", "eventtitle"],
  eventSummary: ["事件摘要", "event_summary", "eventsummary", "summary"],
  eventContent: ["事件内容", "event_content", "eventcontent"],
  eventCategory: ["事件分类", "event_category", "eventcategory", "category"],
  keywords: ["关键词", "keywords", "keyword"],
  entityType: ["实体类型", "entity_type", "entitytype"],
  entityName: ["实体名称", "entity_name", "entityname", "entity"],
  entityDescription: ["实体说明", "entity_description", "entitydescription", "description"],
  relationDescription: ["关系说明", "relation_description", "relationdescription", "relation"]
} as const;

export function parseManualKnowledge(
  content: string,
  options: { format?: ManualImportFormat; fileName?: string; fallbackTitle?: string } = {}
): ManualKnowledgeDocument {
  const documents = parseManualKnowledgeDocuments(content, options);
  if (documents.length === 1) {
    return documents[0];
  }
  return {
    title: options.fallbackTitle || "批量结构化导入",
    chunks: documents.flatMap((document, documentIndex) => (
      document.chunks.map((chunk) => ({
        ...chunk,
        key: `${documentIndex + 1}:${chunk.key}`
      }))
    )),
    eventsWithoutChunk: documents.flatMap((document) => document.eventsWithoutChunk ?? [])
  };
}

export function parseManualKnowledgeDocuments(
  content: string,
  options: { format?: ManualImportFormat; fileName?: string; fallbackTitle?: string } = {}
): ManualKnowledgeDocument[] {
  const text = unwrapCodeFence(content.replace(/^\uFEFF/, "").trim());
  if (!text) {
    throw new Error("导入内容为空");
  }
  const format = resolveFormat(text, options.format ?? "auto", options.fileName);
  if (format === "json") {
    return parseJsonDocuments(text, options.fallbackTitle);
  }
  const rows = format === "markdown" ? parseMarkdownTable(text) : parseCsv(text);
  return buildDocumentsFromRows(rows, options.fallbackTitle);
}

function unwrapCodeFence(text: string): string {
  const match = text.match(/^```(?:csv|tsv|json|markdown|md)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i);
  return match ? match[1].trim() : text;
}

function resolveFormat(text: string, requested: ManualImportFormat, fileName?: string): Exclude<ManualImportFormat, "auto"> {
  if (requested !== "auto") {
    return requested;
  }
  const extension = fileName?.includes(".") ? fileName.slice(fileName.lastIndexOf(".")).toLowerCase() : "";
  if (extension === ".json") return "json";
  if (extension === ".csv" || extension === ".tsv") return "csv";
  if (extension === ".md" || extension === ".markdown") return "markdown";
  if (text.startsWith("{") || text.startsWith("[")) return "json";
  if (looksLikeMarkdownTable(text)) return "markdown";
  return "csv";
}

function parseJsonDocuments(text: string, fallbackTitle?: string): ManualKnowledgeDocument[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("JSON 格式无效，请确认没有 Markdown 代码块标记或多余说明");
  }

  if (isRecord(value) && Array.isArray(value.documents)) {
    if (value.documents.length === 0) throw new Error("项目 JSON 中没有可导入的文档");
    return value.documents.map((document, index) =>
      normalizeManualJsonDocument(document, index, fallbackTitle, value.schemaVersion === 1 && isRecord(value.project))
    );
  }

  if (isRecord(value) && (Array.isArray(value.chunks) || Array.isArray(value.eventsWithoutChunk))) {
    return [normalizeManualJsonDocument(value, 0, fallbackTitle)];
  }
  if (Array.isArray(value) && value.some((item) => isRecord(item) &&
      (Array.isArray(item.chunks) || Array.isArray(item.eventsWithoutChunk)))) {
    return value.map((document, index) => normalizeManualJsonDocument(document, index, fallbackTitle));
  }

  const rows = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.rows)
      ? value.rows
      : null;
  if (!rows) {
    throw new Error("JSON 需要包含 documents、chunks、rows 数组，或直接使用行对象数组");
  }
  return buildDocumentsFromRows(rows.filter(isRecord), fallbackTitle);
}

export function normalizeManualJsonDocument(
  value: unknown,
  index: number,
  fallbackTitle?: string,
  exportFormat = false
): ManualKnowledgeDocument {
  if (!isRecord(value)) throw new Error(`第 ${index + 1} 个文档不是对象`);
  if (!Array.isArray(value.chunks) && !Array.isArray(value.eventsWithoutChunk)
    && !(exportFormat && typeof value.content === "string")) {
    throw new Error(`第 ${index + 1} 个文档缺少 chunks 数组`);
  }
  const isExport = exportFormat || Array.isArray(value.eventsWithoutChunk) ||
    (Array.isArray(value.chunks) && value.chunks.some(chunk => isRecord(chunk) && Array.isArray(chunk.events)));
  return isExport
    ? normalizeExportDocument(value, index, fallbackTitle)
    : normalizeSimpleDocument(value, index, fallbackTitle);
}

function normalizeSimpleDocument(
  value: Record<string, any>,
  documentIndex: number,
  fallbackTitle?: string
): ManualKnowledgeDocument {
  const chunksValue = Array.isArray(value.chunks) ? value.chunks : [];
  const sourceValue = isRecord(value.source) ? value.source : value;
  return validateDocument({
    title: readString(value.title) || readString(value.documentTitle) || fallbackTitle || `导入文档 ${documentIndex + 1}`,
    source: normalizeSource(sourceValue),
    chunks: chunksValue.map((item, index) => normalizeStructuredChunk(item, index))
  });
}

function normalizeExportDocument(
  value: Record<string, any>,
  documentIndex: number,
  fallbackTitle?: string
): ManualKnowledgeDocument {
  const exportedChunks = Array.isArray(value.chunks) ? value.chunks : [];
  const chunks = exportedChunks.map((chunk, chunkIndex): ManualKnowledgeChunk => {
    if (!isRecord(chunk)) throw new Error(`第 ${chunkIndex + 1} 个 chunk 不是对象`);
    const exportedEvents = Array.isArray(chunk.events)
      ? chunk.events.filter(isRecord)
      : isRecord(chunk.event)
        ? [chunk.event]
        : [];
    const heading = readString(chunk.heading) || readString(chunk.chunkHeading)
      || readString(exportedEvents[0]?.title) || `切片 ${chunkIndex + 1}`;
    const content = readString(chunk.rawContent) || readString(chunk.content) || readString(chunk.chunkContent)
      || readString(exportedEvents[0]?.content) || readString(exportedEvents[0]?.eventContent);
    return {
      epub: chunk.epub ?? chunk.metadata?.epub,
      key: readString(chunk.id) || readString(chunk.systemChunkId) || readString(chunk.key) || String(chunkIndex + 1),
      heading,
      content,
      events: exportedEvents.map((event) => normalizeExportEvent(event, heading, content))
    };
  });
  const eventsWithoutChunk = Array.isArray(value.eventsWithoutChunk)
    ? value.eventsWithoutChunk.filter(isRecord).map((event, eventIndex) =>
      normalizeExportEvent(event, `事件 ${eventIndex + 1}`, readString(event.summary)))
    : undefined;

  return validateDocument({
    title: readString(value.title) || readString(value.documentTitle) || fallbackTitle || `导入文档 ${documentIndex + 1}`,
    source: normalizeSource(isRecord(value.source) ? value.source : value),
    content: typeof value.content === "string" && value.content.trim() ? value.content : undefined,
    chunks,
    eventsWithoutChunk
  }, true);
}

function normalizeExportEvent(
  event: Record<string, any>,
  fallbackTitle: string,
  chunkContent: string
): ManualKnowledgeEvent {
  const eventTitle = readString(event.title) || readString(event.eventTitle) || fallbackTitle;
  const content = readString(event.content) || readString(event.eventContent) || chunkContent;
  const entities = Array.isArray(event.entities)
    ? event.entities.filter(isRecord).map((entity) => ({
        type: readString(entity.entityType) || readString(entity.type) || "subject",
        name: readString(entity.entityName) || readString(entity.name),
        description: readString(entity.entityDescription) || readString(entity.description) || `在事件「${eventTitle}」中被提及`,
        relation: readString(entity.relationDescription) || readString(entity.relation)
      })).filter((entity) => entity.name.length > 0)
    : [];
  return {
    title: eventTitle,
    summary: readString(event.summary) || readString(event.eventSummary) || content,
    content,
    category: readString(event.category) || readString(event.eventCategory) || undefined,
    keywords: normalizeKeywords(event.keywords),
    entities
  };
}

function normalizeStructuredChunk(value: unknown, index: number): ManualKnowledgeChunk {
  if (!isRecord(value)) {
    throw new Error(`第 ${index + 1} 个 chunk 不是对象`);
  }
  const eventValue = isRecord(value.event) ? value.event : value;
  const entitiesValue = Array.isArray(eventValue.entities) ? eventValue.entities : [];
  const eventTitle = readString(eventValue.title) || readString(eventValue.eventTitle) || readString(value.heading) || readString(value.chunkHeading);
  const chunkContent = readString(value.content) || readString(value.rawContent) || readString(value.chunkContent) || readString(eventValue.content) || readString(eventValue.eventContent);
  return {
    epub: value.epub,
    key: readString(value.key) || readString(value.chunkId) || readString(value.id) || String(index + 1),
    heading: readString(value.heading) || readString(value.chunkHeading) || eventTitle || `切片 ${index + 1}`,
    content: chunkContent,
    events: [{
      title: eventTitle || `事件 ${index + 1}`,
      summary: readString(eventValue.summary) || readString(eventValue.eventSummary) || readString(eventValue.content) || readString(eventValue.eventContent) || chunkContent,
      content: readString(eventValue.content) || readString(eventValue.eventContent) || chunkContent,
      category: readString(eventValue.category) || readString(eventValue.eventCategory) || undefined,
      keywords: normalizeKeywords(eventValue.keywords),
      entities: uniqueEntities(entitiesValue.filter(isRecord).map((entity) => ({
        type: readString(entity.type) || readString(entity.entityType) || "subject",
        name: readString(entity.name) || readString(entity.entityName),
        description:
          readString(entity.description) ||
          readString(entity.entityDescription) ||
          `在事件「${eventTitle || `事件 ${index + 1}`}」中被提及`,
        relation: readString(entity.relation) || readString(entity.relationDescription)
      })).filter((entity) => entity.name.length > 0))
    }]
  };
}

function parseCsv(text: string): FlatRow[] {
  const delimiter = detectDelimiter(text);
  const records = parseDelimitedRecords(text, delimiter);
  if (records.length < 2) {
    throw new Error("CSV 至少需要一行表头和一行数据");
  }
  const headers = records[0].map((value) => value.trim());
  const expectedCount = headers.length;
  return records.slice(1)
    .filter((record) => record.some((value) => value.trim()))
    .map((record, rowIndex) => {
      if (record.length !== expectedCount) {
        throw new Error(`CSV 第 ${rowIndex + 2} 行列数错误：表头为 ${expectedCount} 列，实际为 ${record.length} 列。请检查是否少了逗号、双引号未闭合，或字段内换行没有被双引号包裹。`);
      }
      return Object.fromEntries(headers.map((header, index) => [header, record[index] ?? ""]));
    });
}

function parseDelimitedRecords(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (quoted) {
    throw new Error("CSV 存在未闭合的双引号");
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows;
}

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  return (firstLine.match(/\t/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? "\t" : ",";
}

function parseMarkdownTable(text: string): FlatRow[] {
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length - 1; index += 1) {
    const headers = splitMarkdownRow(lines[index]);
    const separator = splitMarkdownRow(lines[index + 1]);
    if (headers.length < 2 || separator.length !== headers.length || !separator.every((cell) => /^:?-{3,}:?$/.test(cell.trim()))) {
      continue;
    }
    const rows: FlatRow[] = [];
    for (let rowIndex = index + 2; rowIndex < lines.length; rowIndex += 1) {
      const values = splitMarkdownRow(lines[rowIndex]);
      if (values.length === 0) break;
      if (values.length !== headers.length) {
        throw new Error(`Markdown 表格第 ${rowIndex + 1} 行列数与表头不一致`);
      }
      rows.push(Object.fromEntries(headers.map((header, columnIndex) => [
        header.trim(),
        decodeMarkdownCell(values[columnIndex])
      ])));
    }
    if (rows.length === 0) {
      throw new Error("Markdown 表格没有数据行");
    }
    return rows;
  }
  throw new Error("没有找到有效的 Markdown 表格");
}

function looksLikeMarkdownTable(text: string): boolean {
  const lines = text.split(/\r?\n/);
  return lines.some((line, index) => index > 0 && splitMarkdownRow(line).every((cell) => /^:?-{3,}:?$/.test(cell.trim())));
}

function splitMarkdownRow(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return [];
  const body = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let field = "";
  let escaped = false;
  for (const char of body) {
    if (escaped) {
      field += char;
      escaped = false;
    } else if (char === "\\") {
      escaped = true;
    } else if (char === "|") {
      cells.push(field.trim());
      field = "";
    } else {
      field += char;
    }
  }
  cells.push(field.trim());
  return cells;
}

function decodeMarkdownCell(value: string): string {
  return value.replace(/<br\s*\/?>/gi, "\n").replace(/\\\|/g, "|").trim();
}

function buildDocumentsFromRows(rows: FlatRow[], fallbackTitle?: string): ManualKnowledgeDocument[] {
  if (rows.length === 0) {
    throw new Error("表格没有数据行");
  }
  const normalized = rows.map(normalizeFlatRow);
  const documentGroups = new Map<string, NormalizedRow[]>();
  for (const row of normalized) {
    const key = row.documentKey || row.documentTitle || fallbackTitle || "__single_document__";
    const group = documentGroups.get(key) ?? [];
    group.push(row);
    documentGroups.set(key, group);
  }
  return [...documentGroups.values()].map((group) => buildDocumentFromNormalizedRows(group, fallbackTitle));
}

function buildDocumentFromRows(rows: FlatRow[], fallbackTitle?: string): ManualKnowledgeDocument {
  const documents = buildDocumentsFromRows(rows, fallbackTitle);
  return documents.length === 1
    ? documents[0]
    : validateDocument({
        title: fallbackTitle || "批量结构化导入",
        chunks: documents.flatMap((document, index) => document.chunks.map((chunk) => ({
          ...chunk,
          key: `${index + 1}:${chunk.key}`
        })))
      });
}

function buildDocumentFromNormalizedRows(
  normalized: NormalizedRow[],
  fallbackTitle?: string
): ManualKnowledgeDocument {
  const groups = new Map<string, NormalizedRow[]>();
  for (const [index, row] of normalized.entries()) {
    const key = row.chunkKey || `${row.eventTitle}\u0000${row.chunkHeading}\u0000${row.chunkContent.slice(0, 120)}` || String(index + 1);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }

  const chunks: ManualKnowledgeChunk[] = [...groups.entries()].map(([key, group], index) => {
    const first = group[0];
    const eventTitle = first.eventTitle || first.chunkHeading || `事件 ${index + 1}`;
    const chunkContent = first.chunkContent || first.eventContent || first.eventSummary;
    const keywords = unique(group.flatMap((row) => normalizeKeywords(row.keywords)));
    const entities = uniqueEntities(group.map((row) => ({
      type: row.entityType || "subject",
      name: row.entityName,
      description: row.entityDescription || `在事件「${eventTitle}」中被提及`,
      relation: row.relationDescription || undefined
    })).filter((entity) => entity.name));
    return {
      key,
      heading: first.chunkHeading || eventTitle,
      content: chunkContent,
      events: [{
        title: eventTitle,
        summary: first.eventSummary || first.eventContent || chunkContent,
        content: first.eventContent || chunkContent,
        category: first.eventCategory || undefined,
        keywords,
        entities
      }]
    };
  });

  const firstWithSource = normalized.find((row) => row.sourceName || row.sourceType || row.sourceDate || row.sourceAuthor || row.sourceUrl);
  return validateDocument({
    title: normalized.find((row) => row.documentTitle)?.documentTitle || fallbackTitle || "网页版 AI 导入",
    source: firstWithSource ? {
      name: firstWithSource.sourceName || undefined,
      type: firstWithSource.sourceType || undefined,
      date: firstWithSource.sourceDate || undefined,
      author: firstWithSource.sourceAuthor || undefined,
      url: firstWithSource.sourceUrl || undefined
    } : undefined,
    chunks
  });
}

function normalizeFlatRow(row: FlatRow): NormalizedRow {
  const normalizedEntries = new Map(
    Object.entries(row).map(([key, value]) => [normalizeHeader(key), readString(value)])
  );
  const read = (aliases: readonly string[]) => {
    for (const alias of aliases) {
      const value = normalizedEntries.get(normalizeHeader(alias));
      if (value) return value;
    }
    return "";
  };
  return {
    documentKey: read(COLUMN_ALIASES.documentKey),
    documentTitle: read(COLUMN_ALIASES.documentTitle),
    sourceName: read(COLUMN_ALIASES.sourceName),
    sourceType: read(COLUMN_ALIASES.sourceType),
    sourceDate: read(COLUMN_ALIASES.sourceDate),
    sourceAuthor: read(COLUMN_ALIASES.sourceAuthor),
    sourceUrl: read(COLUMN_ALIASES.sourceUrl),
    chunkKey: read(COLUMN_ALIASES.chunkKey),
    chunkHeading: read(COLUMN_ALIASES.chunkHeading),
    chunkContent: read(COLUMN_ALIASES.chunkContent),
    eventTitle: read(COLUMN_ALIASES.eventTitle),
    eventSummary: read(COLUMN_ALIASES.eventSummary),
    eventContent: read(COLUMN_ALIASES.eventContent),
    eventCategory: read(COLUMN_ALIASES.eventCategory),
    keywords: read(COLUMN_ALIASES.keywords),
    entityType: read(COLUMN_ALIASES.entityType),
    entityName: read(COLUMN_ALIASES.entityName),
    entityDescription: read(COLUMN_ALIASES.entityDescription),
    relationDescription: read(COLUMN_ALIASES.relationDescription)
  };
}

function validateDocument(document: ManualKnowledgeDocument, exportFormat = false): ManualKnowledgeDocument {
  if (!exportFormat && document.chunks.length === 0) {
    throw new Error("没有可导入的切片");
  }
  for (const [index, chunk] of document.chunks.entries()) {
    if (!exportFormat && !chunk.content.trim()) {
      throw new Error(`第 ${index + 1} 个切片缺少“原文切片”`);
    }
    for (const event of chunk.events) {
      if (!event.title.trim()) throw new Error(`第 ${index + 1} 个切片缺少“事件标题”`);
      if (!exportFormat && event.entities.length === 0) {
        throw new Error(`第 ${index + 1} 个事件没有实体；至少需要一行实体数据`);
      }
    }
  }
  return {
    ...document,
    title: document.title.trim() || "网页版 AI 导入",
    source: normalizeSource(document.source)
  };
}


function normalizeSource(value: unknown): ManualKnowledgeSource | undefined {
  if (!isRecord(value)) return undefined;
  const source = {
    name: readString(value.name) || readString(value.sourceName) || readString(value.source_name),
    type: readString(value.type) || readString(value.sourceType) || readString(value.source_type),
    date: readString(value.date) || readString(value.sourceDate) || readString(value.source_date),
    author: readString(value.author) || readString(value.sourceAuthor) || readString(value.source_author) || readString(value.org) || readString(value.sourceOrg) || readString(value.source_org),
    url: readString(value.url) || readString(value.sourceUrl) || readString(value.source_url)
  };
  return Object.values(source).some(Boolean) ? source : undefined;
}

function normalizeKeywords(value: unknown): string[] {
  if (Array.isArray(value)) {
    return unique(value.map(readString).filter(Boolean));
  }
  return unique(readString(value).split(/[;；、,，]/).map((item) => item.trim()).filter(Boolean));
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function uniqueEntities(entities: ManualKnowledgeEntity[]): ManualKnowledgeEntity[] {
  const map = new Map<string, ManualKnowledgeEntity>();
  for (const entity of entities) {
    const key = `${entity.type.trim().toLowerCase()}\u0000${entity.name.trim().toLowerCase()}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, entity);
      continue;
    }
    map.set(key, {
      ...existing,
      description: existing.description || entity.description,
      relation: existing.relation || entity.relation
    });
  }
  return [...map.values()];
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

function readString(value: unknown): string {
  if (value == null) return "";
  return typeof value === "string" ? value.trim() : String(value).trim();
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
