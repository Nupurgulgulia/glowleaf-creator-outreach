import { ConversationLog } from "@/components/ConversationLog";

export const dynamic = "force-dynamic";

export default async function LogPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ConversationLog runId={id} />;
}
