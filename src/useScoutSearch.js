import { useEffect, useState } from "react";

export function useScoutSearch(request, catalogRevision = 0) {
  const body = request ? JSON.stringify(request) : null;
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState(null);

  useEffect(() => {
    if (!body) return;
    const controller = new AbortController();

    async function search() {
      try {
        const result = await fetch("/api/scout/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          signal: controller.signal,
        });
        if (!result.ok) throw new Error("Search failed");
        const payload = await result.json();
        if (!Array.isArray(payload.matches)) throw new Error("Invalid search response");
        if (!controller.signal.aborted) setResponse({ body, attempt, catalogRevision, payload });
      } catch {
        if (!controller.signal.aborted) setResponse({ body, attempt, catalogRevision, error: true });
      }
    }

    void search();
    return () => controller.abort();
  }, [body, attempt, catalogRevision]);

  return {
    ...((body && response?.body === body && response.attempt === attempt && response.catalogRevision === catalogRevision)
      ? response : { pending: Boolean(body) }),
    retry: () => setAttempt(value => value + 1),
  };
}
