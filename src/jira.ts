import type { JiraTicket } from "./types.js";
import { jiraFetch } from "./http.js";
import { NotFoundError } from "./errors.js";

function extractText(adfNode: any): string {
  if (!adfNode) return "";
  if (typeof adfNode === "string") return adfNode;
  if (adfNode.text) return adfNode.text;
  if (adfNode.content) return adfNode.content.map(extractText).join("");
  return "";
}

function mapTicket(issue: any): JiraTicket {
  const fields = issue.fields;
  return {
    key: issue.key,
    summary: fields.summary || "",
    status: fields.status?.name || "",
    assignee: fields.assignee?.displayName || null,
    type: fields.issuetype?.name || "",
    priority: fields.priority?.name || "",
    description: extractText(fields.description),
    epic_key: fields.parent?.key || null,
    sprint: fields.sprint?.name || null,
    url: `https://${process.env.JIRA_HOST}/browse/${issue.key}`,
  };
}

export async function getTicket(key: string): Promise<JiraTicket> {
  const data = await jiraFetch(`/issue/${key}`);
  if (!data) throw new NotFoundError("ticket", key);
  return mapTicket(data);
}

export async function listTickets(filters: {
  epic?: string;
  sprint?: string;
  assignee?: string;
  status?: string;
  project?: string;
}): Promise<JiraTicket[]> {
  const clauses: string[] = [];
  if (filters.project) clauses.push(`project = "${filters.project}"`);
  if (filters.epic) clauses.push(`parent = "${filters.epic}"`);
  if (filters.sprint) clauses.push(`sprint = "${filters.sprint}"`);
  if (filters.assignee) clauses.push(`assignee = "${filters.assignee}"`);
  if (filters.status) clauses.push(`status = "${filters.status}"`);
  if (!clauses.length) clauses.push("ORDER BY updated DESC");

  const jql = clauses.join(" AND ") + (clauses.length > 0 && !clauses[0].startsWith("ORDER") ? " ORDER BY updated DESC" : "");
  const params = new URLSearchParams({ jql, maxResults: "50" });
  const data = await jiraFetch(`/search?${params}`);
  return (data?.issues || []).map(mapTicket);
}

export async function transitionTicket(key: string, statusName: string): Promise<JiraTicket> {
  // Get available transitions
  const transitions = await jiraFetch(`/issue/${key}/transitions`);
  if (!transitions) throw new NotFoundError("ticket", key);

  const target = transitions.transitions?.find(
    (t: any) => t.name.toLowerCase() === statusName.toLowerCase() || t.to?.name?.toLowerCase() === statusName.toLowerCase(),
  );
  if (!target) {
    const available = (transitions.transitions || []).map((t: any) => t.name).join(", ");
    throw new NotFoundError("transition", `"${statusName}" (available: ${available})`);
  }

  await jiraFetch(`/issue/${key}/transitions`, {
    method: "POST",
    body: JSON.stringify({ transition: { id: target.id } }),
  });

  return getTicket(key);
}

export async function addComment(key: string, body: string): Promise<{ id: string; body: string }> {
  const data = await jiraFetch(`/issue/${key}/comment`, {
    method: "POST",
    body: JSON.stringify({
      body: {
        type: "doc",
        version: 1,
        content: [{ type: "paragraph", content: [{ type: "text", text: body }] }],
      },
    }),
  });
  return { id: data.id, body: extractText(data.body) };
}
