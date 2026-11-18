import { useEffect, useState } from "react";
import { whenZohoReady } from "@/lib/zoho-connection";

export interface ZohoUser {
  id: string;
  fullName: string;
  email: string;
  role?: string;
  profile?: string;
}

export function useZohoUser(): { user: ZohoUser | null; loading: boolean } {
  const [user, setUser] = useState<ZohoUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    void whenZohoReady()
      .then(async () => {
        if (window.self === window.top || !window.ZOHO?.CRM?.CONFIG || cancelled) return;
        const response = await window.ZOHO.CRM.CONFIG.getCurrentUser();
        const current = response?.users?.[0];
        if (current && !cancelled) {
          setUser({
            id: current.id,
            fullName: current.full_name,
            email: current.email,
            role: current.role?.name,
            profile: current.profile?.name,
          });
        }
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
