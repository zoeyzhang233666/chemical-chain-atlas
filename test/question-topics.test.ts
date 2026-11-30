import { describe, expect, it } from "vitest";
import { equivalentTopicNames, questionTopics } from "../src/services/question-topics.js";

describe("Atlas question topics", () => {
  it("recovers the material from a continuous Chinese industry-chain query", () => {
    expect(questionTopics("原油产业链")).toEqual(["原油"]);
    expect(questionTopics("请问沥青产业链有哪些下游应用？")).toEqual(["沥青"]);
    expect(questionTopics("请介绍盐的产业链")).toContain("盐");
  });

  it("keeps the distinct materials in a comparison", () => {
    expect(questionTopics("对比原油与沥青产业链")).toContain("原油");
    expect(questionTopics("对比原油与沥青产业链")).toContain("沥青");
  });

  it("includes dictionary aliases without requiring vectors", () => {
    expect(equivalentTopicNames("硫酸")).toContain("硫酸");
    expect(equivalentTopicNames("硫酸")).toContain("Sulphuric acid");
  });
});
