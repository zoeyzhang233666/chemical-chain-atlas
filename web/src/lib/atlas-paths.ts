import {
  chainAtlas, normalizeAtlasSearch as clean, type ChainNode, type ChainTrack,
} from "./chain-atlas.js";
import { atlasKeys, literalKey } from "./atlas-matches.js";

export type AtlasLocation = { track: ChainTrack; node: ChainNode; path: string };
export type PathMode = "industry" | "process" | "product";

function isProcess(node: ChainNode) {
  return node.relation === "process" || (!node.chemical && !node.literal &&
    !/进料|原料|催化剂|清洗剂|清洗液|电镀液|抛光液|稳定剂|聚合物|设备$/.test(node.label) &&
    /工艺|生产|聚合$|缩聚|精制|脱蜡|蒸馏|裂解|裂化|净化|脱硫|重整|焦化|电解|气化|分离|提取|合成$|加工|改性$|纺丝|染色|电镀$|清洗$|光刻$|蚀刻|刻蚀|沉积|抛光|硫化$|混炼|脱沥青/.test(node.label));
}

// Directory locations are independent of the selected project's evidence.
// Build lazily on the first path lookup. A node can have multiple names.
function indexPaths() {
  const paths = new Map<string, AtlasLocation[]>();
  const all: AtlasLocation[] = [];
  const industries: AtlasLocation[] = [];
  const processes: AtlasLocation[] = [];
  for (const track of ["source", "applications"] as const) {
    for (const node of chainAtlas[track].entries) {
      const path = [...node.parents, node].map(n => n.label).join(" › ");
      const row = { track, node, path };
      all.push(row);
      if (track === "applications" && node.code) industries.push(row);
      if (isProcess(node)) processes.push(row);
      for (const key of new Set([node.label, ...atlasKeys(node)].map(clean))) {
        if (!paths.has(key)) paths.set(key, []);
        paths.get(key)!.push(row);
      }
    }
  }
  return { paths, all, industries, processes };
}
let directory: ReturnType<typeof indexPaths> | undefined;
export function topicPaths(title: string) {
  const matches = (directory ??= indexPaths()).paths.get(clean(title)) ?? [];
  return matches.filter(({ node }) => !node.literal || literalKey(node.label) === literalKey(title));
}

export function reverseLookup(mode: PathMode, query: string, contains = false) {
  const { all, industries, processes } = directory ??= indexPaths();
  const key = clean(query);
  if (mode === "product") {
    if (!key) return [];
    // Literal discovery is separate from identity resolution, even for blends.
    if (!contains) return topicPaths(query);
    return all.filter(({ node }) => node.searchText.includes(key));
  }
  const rows = mode === "industry" ? industries : processes;
  if (!key) return rows.filter(({ node }) => mode === "process" || node.parents.length <= 1);
  function rank({ node }: AtlasLocation) {
    if (clean(node.code ?? "") === key || clean(node.label) === key) return 3;
    if (node.terms.some(name => clean(name) === key)) return 2;
    return Number(node.children.length > 0);
  }
  return rows.filter(({ node }) => node.searchText.includes(key)).sort((a,b) => rank(b) - rank(a));
}
