import { describe, expect, it } from "vitest";
import { chainAtlas } from "../web/src/lib/chain-atlas.js";
import { atlasKeys, atlasTargetIndex } from "../web/src/lib/atlas-matches.js";

describe("atlas evidence boundaries", () => {
  const node = (label: string) => chainAtlas.source.entries.find(n => n.label === label)!;
  const candidate = (term: string, name = term) =>
    ({ id: name, term, name, type: "产品", sourceName: "a", sourceId: "1" });

  it("does not infer a material from a grade or a shared stem", () => {
    expect(atlasKeys(node("混合C5"))).not.toContain("混合");
    const na = node("氯化钠");
    const index = atlasTargetIndex([na], new Map([["氯化钠", [candidate("氯化钠", "氯化钠溶液")]]]));
    expect(index.direct.size).toBe(0);
    expect(atlasKeys(node("对苯二甲酸双(2-乙基己)酯"))).toContain("对苯二甲酸双(2-乙基己)酯");
  });

  it("keeps grouped alternatives separate and out of parent identity", () => {
    const group = node("间苯二酚/对苯二酚/邻苯二酚");
    const terms = ["间苯二酚", "对苯二酚", "邻苯二酚"];
    const index = atlasTargetIndex([group], new Map(terms.map(term => [term, [candidate(term)]])));
    expect(index.direct.get(group.id)?.map(h => h.title).sort()).toEqual(terms.sort());
    for (const p of group.parents) {
      expect(index.direct.has(p.id)).toBe(false);
      expect(index.below.get(p.id)?.size).toBe(3);
    }
  });

  it("retrieves parenthetical subtopics without treating them as synonyms", () => {
    const group = node("双酚系列（双酚A/双酚F/双酚S/双酚芴）");
    const terms = ["双酚A","双酚F"];
    const index = atlasTargetIndex([group], new Map(terms.map(term => [term, [candidate(term)]])));
    expect(index.direct.get(group.id)?.length).toBe(2);
    expect(index.direct.get(group.id)?.[0].names).not.toContain("双酚F");
  });
});
