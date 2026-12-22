import { getAiStatus } from "@/lib/ai/provider";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET() {
  return Response.json(getAiStatus());
}
