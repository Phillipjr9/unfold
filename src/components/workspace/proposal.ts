import { diffWords } from "@/components/home/wordDiff";
import type { AiProposal, AiProposalEdit, ProposalSegment } from "./types";

/**
 * Split a block's text change into unchanged runs and individually tickable
 * changed runs. Very long blocks fall back to a single all-or-nothing change
 * rather than a word diff that would take seconds.
 */
export function buildSegments(
  before: string,
  after: string,
): ProposalSegment[] {
  if (before === after) return [];
  const beforeWords = before.match(/\S+/g)?.length ?? 0;
  const afterWords = after.match(/\S+/g)?.length ?? 0;
  if (beforeWords > 1200 || afterWords > 1200) {
    return [{ kind: "change", before, after, accepted: true }];
  }

  const segments: ProposalSegment[] = [];
  let pendingBefore = "";
  let pendingAfter = "";
  let inChange = false;
  const pushSame = (text: string) => {
    if (text === "") return;
    const last = segments[segments.length - 1];
    if (last?.kind === "same") last.text += text;
    else segments.push({ kind: "same", text });
  };
  const tokensOf = (value: string) => value.match(/\S+\s*/g) ?? [];
  const flushChange = () => {
    if (!inChange) return;
    const beforeTokens = tokensOf(pendingBefore);
    const afterTokens = tokensOf(pendingAfter);
    // A run where every word changed at once (a date: day, month and year)
    // splits into one tickable piece per word, so each part can be kept or
    // dropped on its own. Runs that add or remove words stay one piece.
    if (
      beforeTokens.length >= 2 &&
      beforeTokens.length === afterTokens.length
    ) {
      beforeTokens.forEach((beforeToken, index) => {
        const afterToken = afterTokens[index];
        if (beforeToken === afterToken) {
          pushSame(afterToken);
        } else {
          segments.push({
            kind: "change",
            before: beforeToken,
            after: afterToken,
            accepted: true,
          });
        }
      });
    } else {
      segments.push({
        kind: "change",
        before: pendingBefore,
        after: pendingAfter,
        accepted: true,
      });
    }
    pendingBefore = "";
    pendingAfter = "";
    inChange = false;
  };

  for (const part of diffWords(before, after)) {
    if (part.type === "same") {
      flushChange();
      pushSame(part.value);
    } else {
      if (part.type === "removed") pendingBefore += part.value;
      else pendingAfter += part.value;
      inChange = true;
    }
  }
  flushChange();

  // The diff tokenises on words, so leading whitespace can be lost. If the
  // fully-accepted rebuild does not reproduce the new text (ignoring
  // whitespace runs), keep the change as one piece instead.
  const rebuilt = segments
    .map((segment) =>
      segment.kind === "same" ? segment.text : segment.after,
    )
    .join("");
  const collapse = (value: string) => value.replace(/\s+/g, " ").trim();
  if (collapse(rebuilt) !== collapse(after)) {
    return [{ kind: "change", before, after, accepted: true }];
  }
  return segments;
}

/** The text a proposal edit will produce, with unticked pieces kept original. */
export function proposalEditText(edit: AiProposalEdit): string | undefined {
  if (typeof edit.text !== "string") return undefined;
  if (!edit.segments) return edit.text;
  return edit.segments
    .map((segment) =>
      segment.kind === "same"
        ? segment.text
        : segment.accepted
          ? segment.after
          : segment.before,
    )
    .join("");
}

/** Whether this proposal edit would change anything if applied now. */
export function proposalEditWillChange(edit: AiProposalEdit): boolean {
  const text = proposalEditText(edit);
  // With segments the recomposed text already reflects the ticks; without
  // them the whole-block tick decides.
  if (
    text !== undefined &&
    text !== edit.beforeText &&
    (edit.segments !== undefined || edit.accepted)
  ) {
    return true;
  }
  return (
    edit.accepted &&
    edit.style !== undefined &&
    Object.keys(edit.style).length > 0
  );
}

/** How many tickable pieces (text runs plus style changes) are ticked. */
export function countTickedUnits(proposal: AiProposal): {
  ticked: number;
  total: number;
} {
  let ticked = 0;
  let total = 0;
  for (const edit of proposal.edits) {
    for (const segment of edit.segments ?? []) {
      if (segment.kind !== "change") continue;
      total += 1;
      if (segment.accepted) ticked += 1;
    }
    if (edit.style !== undefined && Object.keys(edit.style).length > 0) {
      total += 1;
      if (edit.accepted) ticked += 1;
    }
    if (!edit.segments && typeof edit.text === "string") {
      total += 1;
      if (edit.accepted) ticked += 1;
    }
  }
  return { ticked, total };
}

/** How many blocks the proposal would actually change if applied now. */
export function countChangedBlocks(proposal: AiProposal): number {
  return proposal.edits.filter(proposalEditWillChange).length;
}
