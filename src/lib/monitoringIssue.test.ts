import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { upsertMonitoringIssue, type FetchLike } from "./monitoringIssue";

describe("upsertMonitoringIssue", () => {
  it("opens one monitoring issue on first failure and comments on it on subsequent failures", async () => {
    const openIssues: Array<{ number: number; html_url: string; title: string; body: string; labels: string[]; pull_request?: unknown }> = [
      // A PR with the monitoring label must be ignored.
      {
        number: 5,
        html_url: "https://github.com/naghdy/comedian-tracker/pull/5",
        title: "Some PR",
        body: "",
        labels: ["monitoring"],
        pull_request: {},
      },
    ];
    const comments: Array<{ issueNumber: number; body: string }> = [];

    const mockFetch: FetchLike = async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "GET" && url.includes("/issues?state=open&labels=monitoring")) {
        return new Response(JSON.stringify(openIssues), { status: 200 });
      }
      if (method === "POST" && url.endsWith("/labels")) {
        return new Response(JSON.stringify({ name: "monitoring" }), { status: 201 });
      }
      if (method === "POST" && url.endsWith("/issues")) {
        const payload = JSON.parse(String(init?.body)) as { title: string; body: string; labels: string[] };
        const created = {
          number: 42,
          html_url: "https://github.com/naghdy/comedian-tracker/issues/42",
          title: payload.title,
          body: payload.body,
          labels: payload.labels,
        };
        openIssues.push(created);
        return new Response(JSON.stringify(created), { status: 201 });
      }
      const commentMatch = url.match(/\/issues\/(\d+)\/comments$/);
      if (method === "POST" && commentMatch) {
        const payload = JSON.parse(String(init?.body)) as { body: string };
        comments.push({ issueNumber: Number(commentMatch[1]), body: payload.body });
        return new Response(JSON.stringify({ id: comments.length }), { status: 201 });
      }
      return new Response("Unexpected request", { status: 500 });
    };

    const first = await upsertMonitoringIssue({
      repo: "naghdy/comedian-tracker",
      token: "test-token",
      body: "First simulated failure",
      fetchFn: mockFetch,
    });
    assert.equal(first.action, "created");
    assert.equal(first.issueNumber, 42);
    assert.equal(openIssues.filter((i) => !i.pull_request).length, 1);
    assert.deepEqual(openIssues[1].labels, ["monitoring"]);
    assert.equal(comments.length, 0);

    const second = await upsertMonitoringIssue({
      repo: "naghdy/comedian-tracker",
      token: "test-token",
      body: "Second simulated failure",
      fetchFn: mockFetch,
    });
    assert.equal(second.action, "commented");
    assert.equal(second.issueNumber, 42);
    assert.equal(openIssues.filter((i) => !i.pull_request).length, 1);
    assert.equal(comments.length, 1);
    assert.equal(comments[0].issueNumber, 42);
    assert.equal(comments[0].body, "Second simulated failure");
  });
});
