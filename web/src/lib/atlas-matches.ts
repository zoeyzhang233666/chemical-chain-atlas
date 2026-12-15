import {
  chemicalIdentityTerms, entityBelongsToChemical, normalizeAtlasSearch,
  isAmbiguousChemicalTerm, resolveChemicalByName, resolveChemicalByCas,
  type ChainNode, type Chemical,
} from "./chain-atlas.js";
import type { ChainAtlasEntityMatch } from "../types.js";

export type AtlasTarget = {
  title: string;
  names: string[];
  chemical?: Chemical;
  matched: string;
  entityIds: Set<string>;
  literal?: boolean;
};

// Preserve element case, punctuation, composition fractions, substitution
// positions and charge. Only typographic subscripts and hyphens are folded.
export function literalKey(value: string) {
  return value.trim().normalize("NFC")
    .replace(/[₀-₉]/gu, digit => String(digit.charCodeAt(0) - 0x2080))
    .replace(/[‐‑]/gu, "-");
}

const nodeKeys = new WeakMap<ChainNode, string[]>();
export function atlasKeys(node: ChainNode) {
  if (node.chemical || node.literal) return node.terms;
  const cached = nodeKeys.get(node);
  if (cached) return cached;
  const keys = new Set<string>();
  for (const term of node.terms) {
    if (isAmbiguousChemicalTerm(term)) continue;
    const chemical = resolveChemicalByName(term) ?? resolveChemicalByCas(term);
    for (const key of chemical ? chemicalIdentityTerms(chemical) : [term]) keys.add(key);
  }
  const result = [...keys];
  nodeKeys.set(node, result);
  return result;
}

export function atlasTargetIndex(entries: ChainNode[], byTerm: Map<string, ChainAtlasEntityMatch[]>) {
  const direct = new Map<string, AtlasTarget[]>();
  const below = new Map<string, Map<string, AtlasTarget>>();
  // Material aliases often recur in hundreds of branches. Resolve each term
  // once, keeping all confirmed entity IDs, including different recorded roles.
  const byName = new Map<string, AtlasTarget>();
  const resolved = new Map<string, Map<string, AtlasTarget>>();
  const empty = new Map<string, AtlasTarget>();
  function matchesFor(term: string, literal = false) {
    const candidates = byTerm.get(term);
    if (!candidates?.length) return empty;
    const lookupKey = literal ? "\0" + term : term;
    const cached = resolved.get(lookupKey);
    if (cached) return cached;
    const matches = new Map<string, AtlasTarget>();
    const chemical = literal ? undefined : resolveChemicalByName(term) ?? resolveChemicalByCas(term);
    const identity = literal ? literalKey : normalizeAtlasSearch;
    const expected = identity(term);
    for (const match of candidates) {
      if (chemical ? !entityBelongsToChemical(match, chemical) : identity(match.name) !== expected) continue;
      const title = literal ? term : chemical?.name ?? match.name;
      const key = literal ? "\0" + expected : normalizeAtlasSearch(title);
      let hit = byName.get(key);
      if (!hit) {
        hit = { title, chemical, literal, matched: match.name, entityIds: new Set(),
          names: chemical ? chemicalIdentityTerms(chemical) : [match.name] };
        byName.set(key, hit);
      }
      hit.entityIds.add(match.id);
      matches.set(key, hit);
    }
    resolved.set(lookupKey, matches);
    return matches;
  }
  for (const node of entries) {
    const targets = new Map<string, AtlasTarget>();
    for (const term of atlasKeys(node)) {
      for (const [key, hit] of matchesFor(term, node.literal)) {
        if (targets.has(key)) continue;
        targets.set(key, hit);
        for (const parent of node.parents) {
          let children = below.get(parent.id);
          if (!children) below.set(parent.id, children = new Map());
          children.set(key, hit);
        }
      }
    }
    if (targets.size) direct.set(node.id, [...targets.values()]);
  }
  return { direct, below };
}
