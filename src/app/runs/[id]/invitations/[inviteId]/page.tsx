import { ThreadView } from "@/components/ThreadView";

export const dynamic = "force-dynamic";

export default async function ThreadPage({ params }: { params: Promise<{ id: string; inviteId: string }> }) {
  const { id, inviteId } = await params;
  return <ThreadView runId={id} inviteId={decodeURIComponent(inviteId)} />;
}
