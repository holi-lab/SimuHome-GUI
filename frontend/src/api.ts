function unwrap<T>(response: { status?: { code?: number }; data?: T }): T {
  if (!response.status || Number(response.status.code) >= 400 || response.data === undefined) {
    throw new Error("The simulator returned an invalid response");
  }
  return response.data;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { headers: { "Content-Type": "application/json" }, ...init });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(typeof problem?.detail === "string" ? problem.detail : response.statusText);
  }
  return unwrap<T>(await response.json());
}

export function deviceCommand(id: string, cluster: string, command: string): Promise<unknown> {
  return api(`/api/devices/${encodeURIComponent(id)}/commands`, {
    method: "POST",
    body: JSON.stringify({ endpoint_id: 1, cluster_id: cluster, command_id: command, args: {} }),
  });
}

