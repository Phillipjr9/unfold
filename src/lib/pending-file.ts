/**
 * Hands work from one page to the next: the home page or the tools page to the
 * workspace. It is held in memory only, so it survives the client-side
 * navigation but never a reload.
 */
export type Handoff = {
  file?: File;
  /** Open the sample brief instead of a file. */
  sample?: boolean;
  /** An edit to run once the document is open. */
  instruction?: string;
};

let pending: Handoff | null = null;

export function setHandoff(next: Handoff): void {
  pending = next;
}

export function takeHandoff(): Handoff | null {
  const handoff = pending;
  pending = null;
  return handoff;
}
