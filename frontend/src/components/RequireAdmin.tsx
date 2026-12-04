import { useEffect, useState } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { checkAdminSession } from '../lib/api';

/**
 * Gate protected routes on the HttpOnly admin session.
 * Network / proxy blips (backend watch restart) must not force logout.
 */
export function RequireAdmin() {
  const [ready, setReady] = useState(false);
  const [ok, setOk] = useState(false);
  const [hubDown, setHubDown] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let attempts = 0;
    let timer: number | undefined;

    const run = async () => {
      try {
        const valid = await checkAdminSession();
        if (cancelled) return;
        setOk(valid);
        setHubDown(false);
        setReady(true);
      } catch {
        if (cancelled) return;
        // Backend briefly unavailable during Nest watch restart — retry, do not logout.
        attempts += 1;
        setHubDown(true);
        setReady(true);
        timer = window.setTimeout(
          () => {
            if (!cancelled) void run();
          },
          Math.min(4000, 400 * attempts),
        );
      }
    };

    void run();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  if (!ready) {
    return <div className="loading-state min-h-screen">Loading…</div>;
  }

  if (hubDown) {
    return (
      <div className="loading-state min-h-screen">
        Hub is restarting… keeping your session.
      </div>
    );
  }

  if (!ok) {
    return <Navigate to="/login" replace />;
  }

  return <Outlet />;
}
