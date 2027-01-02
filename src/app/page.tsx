"use client";

import { CloudOffIcon } from "lucide-react";
import { useLemon } from "@/lib/lemon";
import { useOffline } from "@/lib/offline";
import { NotMember, Splash } from "@/components/Gate";
import { BookTower } from "@/components/BookTower";
import { AppNav } from "@/components/AppNav";

/** Home: your interactive 3D book tower filling the main screen. */
export default function Home() {
  const { ready, me, notMember } = useLemon();
  const offline = useOffline();

  if (!ready || !me) return notMember ? <NotMember /> : <Splash />;

  return (
    <main className="relative flex min-h-dvh flex-col">
      {offline && (
        <p
          className="fixed inset-x-0 top-[calc(env(safe-area-inset-top)+8px)] z-30 flex items-center justify-center gap-1.5 text-xs font-medium text-muted"
          role="status"
        >
          <CloudOffIcon className="size-3.5" /> Offline
        </p>
      )}

      <BookTower />

      <AppNav active="home" />
    </main>
  );
}
