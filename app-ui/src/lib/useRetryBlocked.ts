import { useEffect, useState } from "react";

// Re-enable an explicit action once. Expiry must never send the request.
export function useRetryBlocked(deadline?: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!deadline || deadline <= now) return;
    const remaining = Math.max(0, deadline - Date.now());
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(remaining, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [deadline, now]);
  return Boolean(deadline && deadline > now);
}
