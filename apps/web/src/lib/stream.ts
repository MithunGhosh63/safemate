import { useEffect, useRef } from "react";

/**
 * Subscribe to a Server-Sent Events stream. The browser reconnects by itself;
 * onUpdate is called for every "update" message and once after each (re)connect,
 * so nothing is missed while the connection was down.
 */
export function useEventStream(url: string | null, onUpdate: () => void) {
  const cb = useRef(onUpdate);
  cb.current = onUpdate;

  useEffect(() => {
    if (!url || typeof EventSource === "undefined") return;
    const es = new EventSource(url, { withCredentials: true });
    const fire = () => cb.current();
    es.addEventListener("update", fire);
    es.addEventListener("open", fire);
    return () => es.close();
  }, [url]);
}
