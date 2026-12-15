import { afterEach, describe, expect, it, vi } from "vitest";
import { chainAtlas, resolveChemicalByName, entityBelongsToChemical } from "../web/src/lib/chain-atlas.js";
import { atlasKeys, atlasTargetIndex } from "../web/src/lib/atlas-matches.js";
import { reverseLookup, topicPaths } from "../web/src/lib/atlas-paths.js";
import { loadTopicStats, topicCounts } from "../web/src/lib/atlas-evidence.js";
import { api } from "../web/src/lib/api.js";
import backendDictionary from "../src/data/chain-chemicals.json" with { type: "json" };
import frontendDictionary from "../web/src/data/chain-chemicals.json" with { type: "json" };

afterEach(() => { vi.restoreAllMocks(); });

describe("directory and evidence", () => {
  const candidate = (term: string, id = term) =>
    ({ id, term, name: term, type: "产品", sourceName: "a", sourceId: "1" });
  it("uses the same verified names in the renderer and database", () => {
    expect(backendDictionary).toEqual(frontendDictionary);
    const pvc = resolveChemicalByName("聚氯乙烯（PVC）")!;
    expect(pvc.name).toBe("聚氯乙烯");
    expect(entityBelongsToChemical({ name: "聚氯乙烯（PP）" }, pvc)).toBe(false);
    expect(resolveChemicalByName("PC")).toBeUndefined();
    expect(resolveChemicalByName("聚碳酸酯(PC)")?.name).toBe("聚碳酸酯");
  });
  it("preserves qualified grades and blends as separate lookup keys", () => {
    for (const label of ["PVC(SG-5)", "PC/ABS合金", "DOP"]) {
      const rows = topicPaths(label);
      expect(rows.length).toBeGreaterThan(0);
      for (const { node } of rows) expect(atlasKeys(node)).toEqual([label]);
    }
    expect(topicPaths("PVC").some(r => r.node.label.includes("SG-"))).toBe(false);
    expect(topicPaths("DOP").some(r => r.node.label.includes("DOTP"))).toBe(false);
  });
  it("unifies confirmed entity IDs across aliases and multiple roles only once", () => {
    const node = topicPaths("PVC").find(r => r.node.chemical?.name === "聚氯乙烯")!.node;
    const terms = new Map([["PVC", [candidate("PVC","1"),candidate("PVC","2")]],
      ["聚氯乙烯(PVC)",[candidate("聚氯乙烯(PVC)","3"),candidate("聚氯乙烯(PVC)","1")]]]);
    const { direct, below } = atlasTargetIndex([node], terms);
    expect(direct.get(node.id)).toHaveLength(1);
    expect([...direct.get(node.id)![0].entityIds].sort()).toEqual(["1","2","3"]);
    expect(below.get(node.parents[0].id)?.size).toBe(1);
  });
  it("keeps direct and descendant lists independent on the same heading", () => {
    const atlas = chainAtlas.applications;
    const heading = atlas.entries.find(n => n.code === "C-39")!;
    const terms = ["计算机","去离子水","光刻胶"];
    const { direct, below } = atlasTargetIndex(atlas.entries,new Map(terms.map(t => [t,[candidate(t)]])));
    expect(direct.get(heading.id)?.map(m => m.title)).toEqual(["计算机"]);
    expect([...below.get(heading.id)!.values()].map(t => t.title)).toContain("去离子水");
  });
  it("finds every unique location across both tracks including exact synonyms and CAS", () => {
    const paths = topicPaths("聚氯乙烯");
    expect(new Set(paths.map(p => p.track))).toEqual(new Set(["source","applications"]));
    expect(new Set(paths.map(p => p.track + p.node.id)).size).toBe(paths.length);
    expect(topicPaths("9002-86-2")).toEqual(paths);
    expect(topicPaths("聚氯乙烯（PVC）")).toEqual(paths);
    expect(reverseLookup("product","氯乙烯").some(p => p.node.label === "聚氯乙烯")).toBe(false);
    expect(reverseLookup("product","氯乙烯", true).some(p => p.node.label === "聚氯乙烯")).toBe(true);
  });
  it("offers process and industry navigation to both new and existing branches", () => {
    expect(reverseLookup("industry","C-39")[0].node.code).toBe("C-39");
    expect(reverseLookup("process","溶剂脱蜡").map(r => r.track)).toEqual(["source","applications"]);
    expect(reverseLookup("process","蒸汽裂解")[0].node.code).toBe("S-01-02");
    for (const name of ["甲烷","去离子水","硫化氢","三碱式硫酸铅","DOP","AC发泡剂"]) expect(topicPaths(name).length).toBeGreaterThan(0);
  });
  it("keeps project copies separate in the book filter", () => {
    const counts = new Map([["doc1", 3],["doc2", 10]]);
    expect(topicCounts(counts,"")).toEqual({events:13,docs:2});
    expect(topicCounts(counts,"doc2")).toEqual({events:10,docs:1});
    expect(topicCounts(counts,"absent")).toEqual({events:0,docs:0});
  });
  it("batches requests without mixing indexes and stops before sending cancelled requests", async () => {
    const request = vi.spyOn(api, "atlasTopicEvidence").mockImplementation(async groups => ({
      documents:[{id:"d",title:"book",project:"p"}],counts:groups.map(([id], topic) => ({topic,documentId:"d",events:Number(id)}))
    }));
    const targets = Array.from({length:1201},(_,i) => ({title:"t",matched:"t",names:[],entityIds:new Set([String(i+1)])}));
    const controller = new AbortController();
    const stats = await loadTopicStats(targets, "p", controller.signal);
    expect(request).toHaveBeenCalledTimes(2);
    expect(stats.documents.length).toBe(1);
    expect(stats.byTopic[1200].get("d")).toBe(1201);
    controller.abort();
    await expect(loadTopicStats(targets, "p", controller.signal)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(2);
  });
});
