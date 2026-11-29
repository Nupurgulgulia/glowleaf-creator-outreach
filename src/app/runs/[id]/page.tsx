import { RunBoard } from "@/components/RunBoard";

export const dynamic = "force-dynamic";

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RunBoard runId={id} />;
}
