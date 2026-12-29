import { askDocUnfold } from "@/lib/ai/ask";
import { askRequestSchema } from "@/lib/schemas";
import {
  jsonError,
  readJson,
} from "@/lib/server/http";
import { allowModelCalls } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_BLOCKS = 650;

export async function POST(request: Request) {
  // Another site's page shouldn't be able to spend this site's model credit.
  // Asking for JSON stops it in any browser, as that needs a CORS permission
  // this route never gives; newer browsers also say where a request comes from.
  const from = request.headers.get("sec-fetch-site");
  const json = request.headers.get("content-type")?.startsWith("application/json");
  if (!json || (from && from !== "same-origin" && from !== "none")) {
    return jsonError("DocUnfold only takes AI requests from its own pages.", 403);
  }

  const parsed = askRequestSchema.safeParse(await readJson(request));
  if (!parsed.success) {
    return jsonError("That request was missing instructions or editable text.", 400);
  }

  const { instruction, scope, selectedIds = [], pages } = parsed.data;
  const selected = new Set(selectedIds);

  if (scope === "selection" && selected.size === 0) {
    return jsonError("Select a piece of text on the page first.", 400);
  }

  const blocks = pages
    .flatMap((page) =>
      page.blocks.map((block) => ({ ...block, pageIndex: page.pageIndex })),
    )
    .filter((block) => block.text.trim().length > 0)
    .filter((block) => scope === "document" || selected.has(block.id));

  if (blocks.length === 0) {
    return jsonError("There is no editable text in that selection.", 400);
  }
  if (blocks.length > MAX_BLOCKS) {
    return jsonError(
      "This file has more text than one pass can handle. Select a section, or split the PDF and try again.",
      413,
    );
  }

  try {
    const result = await askDocUnfold({
      instruction,
      scope,
      blocks,
      mayCallModel: (calls) => allowModelCalls(request, calls),
    });
    return Response.json(result);
  } catch (error) {
    console.error("[docunfold] AI edit failed", error);
    return jsonError("DocUnfold couldn’t finish that edit. Please try again.", 500);
  }
}
