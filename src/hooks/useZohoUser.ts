import { useEffect, useState } from "react";
import { connectionAvailable, fetchCrmUser, whenZohoReady } from "@/lib/zoho-connection";
import { readWidgetUserId } from "@/lib/widget-user";

export interface ZohoUser {
  id: string;
  fullName: string;
  email: string;
  role?: string;
  profile?: string;
}

function userFromUrl(): ZohoUser | null {
  const id = readWidgetUserId();
  return id ? { id, fullName: "", email: "" } : null;
}

export function useZohoUser(): { user: ZohoUser | null; loading: boolean } {
  const [user, setUser] = useState<ZohoUser | null>(userFromUrl);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    void whenZohoReady()
      .then(async () => {
        const urlId = readWidgetUserId();
        let next: ZohoUser | null = urlId ? { id: urlId, fullName: "", email: "" } : null;
        if (window.self !== window.top && window.ZOHO?.CRM?.CONFIG) {
          try {
            const response = await window.ZOHO.CRM.CONFIG.getCurrentUser();
            const current = response?.users?.[0];
            if (current) {
              const sameUser = !urlId || current.id === urlId;
              next = {
                id: urlId || current.id,
                fullName: sameUser ? current.full_name : "",
                email: sameUser ? current.email : "",
                role: sameUser ? current.role?.name : undefined,
                profile: current.profile?.name,
              };
            }
          } catch {
            // The web tab can pass user_id without the current-user call.
          }
        }
        if (next && !next.fullName && connectionAvailable()) {
          const loaded = await fetchCrmUser(next.id);
          if (loaded) next = loaded;
        }
        if (!cancelled) setUser(next);
      })
      .catch(() => {
        // Profile is optional when the SDK cannot identify the user.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return { user, loading };
}
