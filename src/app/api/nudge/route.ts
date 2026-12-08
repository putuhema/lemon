import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import webpush from "web-push";
import { NUDGES, type NudgeKind } from "@/lib/nudges";

let adminClient: SupabaseClient | null = null;
function getAdmin() {
  return (adminClient ??= createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { persistSession: false } },
  ));
}

let vapidConfigured = false;
function ensureVapid() {
  if (vapidConfigured) return;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT ?? "mailto:lemon@example.com",
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );
  vapidConfigured = true;
}

/** Sends a phone notification to the other reader ("Read with me?", etc). */
export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) return Response.json({ error: "Not signed in" }, { status: 401 });

  const { bookId, kind } = (await req.json().catch(() => ({}))) as { bookId?: string | null; kind?: unknown };
  const nudge = typeof kind === "string" && Object.hasOwn(NUDGES, kind) ? NUDGES[kind as NudgeKind] : undefined;
  if (!nudge) return Response.json({ error: "Unknown nudge" }, { status: 400 });

  const admin = getAdmin();
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth.user) return Response.json({ error: "Not signed in" }, { status: 401 });

  // Fetch readers and optional book title in parallel
  const [{ data: readers }, bookRes] = await Promise.all([
    admin.from("readers").select("id,name"),
    bookId
      ? admin.from("books").select("title").eq("id", bookId).single()
      : Promise.resolve({ data: null as { title?: string } | null }),
  ]);
  const me = readers?.find((r) => r.id === auth.user!.id);
  const partner = readers?.find((r) => r.id !== auth.user!.id);
  if (!me || !partner) return Response.json({ error: "Not a reader" }, { status: 403 });

  const title = bookRes.data?.title;

  const { data: subs } = await admin.from("push_subscriptions").select("endpoint,subscription").eq("reader_id", partner.id);
  if (!subs?.length) return Response.json({ sent: 0, reason: "Partner hasn't turned on notifications" });

  ensureVapid();
  const payload = JSON.stringify({
    title: `${me.name} 🍋`,
    body: nudge.body(title),
    url: bookId ? `/read?b=${bookId}&join=1` : "/",
    tag: `lemon-${kind}`,
  });

  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(s.subscription, payload, { TTL: 60 * 60 });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        // The phone unsubscribed or reinstalled: forget it
        if (code === 404 || code === 410) await admin.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
      }
    }),
  );
  return Response.json({ sent });
}
