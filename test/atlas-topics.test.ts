import { describe, expect, it } from "vitest";
import topics from "../web/src/data/chain-topics.json" with { type: "json" };
import { chainAtlas, isAmbiguousChemicalTerm, resolveChemicalByName, type ChainTrack } from "../web/src/lib/chain-atlas.js";
import { atlasKeys, atlasTargetIndex } from "../web/src/lib/atlas-matches.js";
import { reverseLookup, topicPaths } from "../web/src/lib/atlas-paths.js";

const candidates = (term: string, names: string[]) => names.map((name, i) =>
  ({ term, id: String(i), type: "化工品", name }));

describe("verbatim industry topics", () => {
  it("locates every topic under its intended branch and preserves each lookup name", () => {
    for (const track of Object.keys(topics) as ChainTrack[]) {
      for (const { under, label, names, relation } of topics[track]) {
        const branch = chainAtlas[track].entries.filter(node => node.code === under);
        expect(branch.length, under).toBe(1);
        const group = branch[0].children.find(n => n.label === label)!;
        expect(group, label).toBeDefined();
        expect(new Set(names).size).toBe(names.length);
        for (const name of names) {
          const node = group.children.find(n => n.label === name);
          expect(node?.literal, name).toBe(true);
          expect(node?.relation).toBe(relation);
          expect(atlasKeys(node!)).toEqual([name]);
          expect(isAmbiguousChemicalTerm(name)).toBe(false);
          expect(resolveChemicalByName(name), name).toBeUndefined();
          expect(["PC","EC","DMC","TPO","VC","IPA"]).not.toContain(name);
        }
      }
    }
  });

  it.each([
    ["LiMnO2", "LiMn2O4"],
    ["LiNi1/3Co1/3Mn1/3O2", "LiNi0.8Co0.1Mn0.1O2"],
    ["LiCoO2", "LiCOO2"],
    ["硝酸钠", "亚硝酸钠"],
    ["浓硫酸", "稀硫酸"],
    ["邻苯二胺", "间苯二胺"],
    ["七水硫酸镁", "无水硫酸镁"],
    ["维生素D", "维生素D3"],
    ["氯氰菊酯", "高效氯氰菊酯"],
    ["聚乙二醇", "聚乙二醇(400)单硬脂酸酯"],
    ["L-苯丙氨酸", "D-苯丙氨酸"],
    ["乙醚", "无水乙醚"],
    ["棉", "棉花"],
    ["钙离子", "钙"],
    ["聚氨酯弹性纤维", "聚氨酯"],
  ])("does not expand %s into %s even on a database key collision", (term, neighbour) => {
    const node = topicPaths(term).find(row => row.node.literal)!.node;
    const results = atlasTargetIndex([node],new Map([[term,candidates(term,[term,neighbour])]]));
    const direct = results.direct.get(node.id)!;
    expect(direct.length).toBe(1);
    expect(direct[0].names).toEqual([term]);
    expect([...direct[0].entityIds]).toEqual(["0"]);
    expect(direct[0].literal).toBe(true);
  });

  it("allows typographic subscripts without stripping composition fractions or charge", () => {
    const term = "LiCoO2";
    const node = topicPaths(term)[0].node;
    const results = atlasTargetIndex([node],new Map([[term,candidates(term,["LiCoO₂","LiCoO²","LiCoO2+","LiCoO2/C"])]]));
    expect([...results.direct.get(node.id)![0].entityIds]).toEqual(["0"]);
    expect(reverseLookup("product", "LiCoO₂").some(p => p.node.label === term)).toBe(true);
    expect(reverseLookup("product", "LiCOO2").some(p => p.node.label === term)).toBe(false);
    expect(topicPaths("LiNi1/3Co1/3Mn1/3O2")[0].node.terms).toEqual(["LiNi1/3Co1/3Mn1/3O2"]);
  });

  it("links the registered chemical separately from its aqueous solution", () => {
    const gas = topicPaths("氟化氢").find(p => p.node.label === "氟化氢")!.node;
    const solution = topicPaths("氢氟酸").find(p => p.node.label === "氢氟酸")!.node;
    expect(atlasKeys(gas)).toContain("7664-39-3");
    expect(atlasKeys(gas)).not.toContain("氟化氢水溶液");
    expect(atlasKeys(solution)).toContain("氟化氢水溶液");
    expect(atlasKeys(solution)).not.toContain("氟化氢");
    expect(atlasKeys(solution)).not.toContain("7664-39-3");
  });

  it("keeps one topic for repeated locations and separates the different material names", () => {
    const atlas = chainAtlas.applications;
    const industry = atlas.entries.find(n => n.code === "C")!;
    const terms = ["聚乙二醇","LiMnO2","LiMn2O4"];
    const { below } = atlasTargetIndex(atlas.entries, new Map(terms.map(n => [n,candidates(n,[n])])));
    expect([...below.get(industry.id)!.values()].map(t => t.title).sort()).toEqual(terms.sort());
    expect(topicPaths("聚乙二醇").length).toBeGreaterThan(1);
    expect(reverseLookup("process","溶胶-凝胶法").length).toBeGreaterThan(0);
  });
});
