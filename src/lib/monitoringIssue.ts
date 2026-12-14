export const MONITORING_LABEL = "monitoring";
export const DEFAULT_ISSUE_TITLE = "Site monitoring alert: verification or link audit failure";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type UpsertMonitoringIssueOptions = {
  repo: string;
  token: string;
  body: string;
  title?: string;
  label?: string;
  apiBaseUrl?: string;
  fetchFn?: FetchLike;
};

export type UpsertMonitoringIssueResult = {
  action: "created" | "commented";
  issueNumber: number;
  issueUrl: string;
};

type GitHubIssue = {
  number: number;
  html_url: string;
  pull_request?: unknown;
};

/**
 * Ensures at most one open issue with the `monitoring` label exists:
 * - If an open `monitoring` issue already exists, adds a comment to it.
 * - Otherwise creates a new issue labeled `monitoring`.
 */
export async function upsertMonitoringIssue(
  options: UpsertMonitoringIssueOptions,
): Promise<UpsertMonitoringIssueResult> {
  const apiBase = (options.apiBaseUrl ?? "https://api.github.com").replace(/\/+$/, "");
  const label = options.label ?? MONITORING_LABEL;
  const title = options.title ?? DEFAULT_ISSUE_TITLE;
  const fetchFn = options.fetchFn ?? fetch;

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${options.token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
    "User-Agent": "comedian-tracker-monitor/1.0",
  };

  const listUrl = `${apiBase}/repos/${options.repo}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=20`;
  const listRes = await fetchFn(listUrl, { method: "GET", headers });
  if (!listRes.ok) {
    const text = await listRes.text();
    throw new Error(`Failed to list monitoring issues (${listRes.status}): ${text}`);
  }

  const issues = (await listRes.json()) as GitHubIssue[];
  const existing = issues.find((issue) => !issue.pull_request);

  if (existing) {
    const commentUrl = `${apiBase}/repos/${options.repo}/issues/${existing.number}/comments`;
    const commentRes = await fetchFn(commentUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ body: options.body }),
    });
    if (!commentRes.ok) {
      const text = await commentRes.text();
      throw new Error(
        `Failed to comment on monitoring issue #${existing.number} (${commentRes.status}): ${text}`,
      );
    }
    return {
      action: "commented",
      issueNumber: existing.number,
      issueUrl: existing.html_url,
    };
  }

  // Best-effort ensure label exists (ignore 422 already_exists or permission errors).
  await fetchFn(`${apiBase}/repos/${options.repo}/labels`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: label,
      color: "d93f0b",
      description: "Automated live site verification and link audit alerts",
    }),
  }).catch(() => undefined);

  const createUrl = `${apiBase}/repos/${options.repo}/issues`;
  const createRes = await fetchFn(createUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      title,
      body: options.body,
      labels: [label],
    }),
  });
  if (!createRes.ok) {
    const text = await createRes.text();
    throw new Error(`Failed to create monitoring issue (${createRes.status}): ${text}`);
  }
  const created = (await createRes.json()) as GitHubIssue;
  return {
    action: "created",
    issueNumber: created.number,
    issueUrl: created.html_url,
  };
}
