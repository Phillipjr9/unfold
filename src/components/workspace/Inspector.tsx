"use client";

import { useState, type ReactNode } from "react";
import {
  clamp,
  cn,
  FONT_GROUPS,
  FONT_LABELS,
  FONT_STACKS,
  getFontLabel,
  resolveFontRequest,
  timeAgo,
} from "@/lib/format";
import type { DocumentFont } from "@/lib/fonts/document";
import { LIBRARY, libraryCssName, libraryFamily } from "@/lib/fonts/library";
import { resolveFont } from "@/lib/fonts/resolve";
import type {
  AiScope,
  AiStatus,
  BlockAlign,
  BlockStyle,
  RevisionSummary,
  TextBlock,
} from "@/lib/types";
import { AiAvatar } from "@/components/AiAvatar";
import { FontSelect, type FontGroup } from "./FontSelect";
import { Icon } from "@/components/Icon";
import { QUICK_ACTIONS } from "@/lib/ai/quick-actions";
import type { AiMessage, AiProposal, BlockStylePatch } from "./types";
import {
  countChangedBlocks,
  countTickedUnits,
  proposalEditWillChange,
} from "./proposal";

const DOCUMENT_PROMPTS = [
  "Make this more concise. Keep every number exactly as it is.",
  "Use a professional tone throughout.",
  "Fix grammar and polish — don't change the meaning.",
  "Use a confident, direct tone.",
  "When does this agreement take effect?",
];

const SELECTION_PROMPTS = [
  "Make this shorter, but keep all names and numbers.",
  "Simplify this in plain language.",
  "Turn this into bullet points.",
  "Use a friendlier tone.",
];

/** A proposal's before/after text, trimmed so long blocks stay scannable. */
function snippet(value: string): string {
  return value.length > 240 ? `${value.slice(0, 240).trimEnd()}…` : value;
}

/** “Style: Georgia, bold, 14pt, centred” for a proposal's style-only part. */
function describeProposalStyle(style: Partial<BlockStyle>): string {
  const parts: string[] = [];
  if (style.fontFamily) {
    parts.push(getFontLabel(style.fontFamily, style.fontName));
  }
  if (typeof style.fontSize === "number") parts.push(`${style.fontSize}pt`);
  if (style.bold === true) parts.push("bold");
  else if (style.bold === false) parts.push("not bold");
  if (style.italic === true) parts.push("italic");
  else if (style.italic === false) parts.push("not italic");
  if (style.color) parts.push(`colour ${style.color}`);
  if (style.align) {
    parts.push(
      style.align === "left"
        ? "left-aligned"
        : style.align === "right"
          ? "right-aligned"
          : "centred",
    );
  }
  if (typeof style.lineHeight === "number") {
    parts.push(`line spacing ${style.lineHeight}`);
  }
  return parts.length > 0 ? `Style: ${parts.join(", ")}` : "";
}

/** The catalog's other names: fonts DocUnfold doesn't ship itself. */
const DEVICE_GROUPS = FONT_GROUPS.map((group) => ({
  ...group,
  fonts: group.fonts.filter((entry) => !libraryFamily(entry.key)),
})).filter((group) => group.fonts.length > 0);

/** One entry per family in the imported PDF, preferring a regular face. */
function documentFamilies(fonts: DocumentFont[]): DocumentFont[] {
  const families = new Map<string, DocumentFont>();
  const rank = (font: DocumentFont) => (font.embedded ? 4 : 0) + (font.bold ? 0 : 2) + (font.italic ? 0 : 1);
  for (const font of fonts) {
    const current = families.get(font.family);
    if (!current || rank(font) > rank(current)) families.set(font.family, font);
  }
  return [...families.values()].sort((a, b) => a.family.localeCompare(b.family));
}

export type InspectorProps = {
  projectId: string | null;
  selectedBlock: TextBlock | null;
  fonts: DocumentFont[];
  /**
   * The block is set in the picture's own lettering; these characters aren't in
   * the picture and were drawn to match.
   */
  drawnLetters?: string[];
  /** The font a picture was found to be set in, when new words are typeset in it. */
  matchedFont?: string;
  /** The size the selected block's letters are drawn at, where that is known. */
  drawnSize?: number;
  /** The size the words were printed in, where the words now in the block are set smaller to stay there. */
  fittedFrom?: number;
  aiStatus: AiStatus | null;
  aiBusy: boolean;
  aiMessage: AiMessage | null;
  aiScope: AiScope;
  aiInstruction: string;
  /** Proposed edits awaiting review, or null when there is nothing to review. */
  aiProposal: AiProposal | null;
  onToggleProposalEdit: (blockId: string, accepted: boolean) => void;
  onToggleProposalHunk: (
    blockId: string,
    segmentIndex: number,
    accepted: boolean,
  ) => void;
  onAcceptProposal: () => void;
  onRejectProposal: () => void;
  onAiScopeChange: (scope: AiScope) => void;
  onAiInstructionChange: (value: string) => void;
  onAsk: () => void;
  onQuickAi: (instruction: string) => void;
  onUpdateText: (text: string) => void;
  onUpdateStyle: (patch: BlockStylePatch) => void;
  /** Open a font file and set the selected block in it. */
  onAddFont: () => void;
  onBeginTextEdit: () => void;
  onEndTextEdit: () => void;
  onResetBlock: () => void;
  onDeleteBlock: () => void;
  revisions: RevisionSummary[];
  snapshotBusy: boolean;
  restoringRevisionId: string | null;
  onSnapshot: () => void;
  onRestoreRevision: (revisionId: string) => void;
};

function ToggleButton({
  label,
  pressed,
  onClick,
  children,
  disabled = false,
}: {
  label: string;
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors disabled:cursor-not-allowed disabled:opacity-40",
        pressed
          ? "border-butter bg-butter text-ink"
          : "border-white/12 bg-white/[0.04] text-paper hover:border-white/35",
      )}
    >
      {children}
    </button>
  );
}

/**
 * The font size in points. What is typed is taken once it is a size: while a
 * number is being typed ("3" on the way to "37") nothing is made of it, so the
 * field never puts its least or most size in the way of the next key. The
 * arrows still step through sizes, and Enter or leaving the field keeps what
 * was typed.
 */
function SizeField({
  value,
  onCommit,
  className,
}: {
  value: number;
  onCommit: (size: number) => void;
  className?: string;
}) {
  const [text, setText] = useState(String(value));
  const [editing, setEditing] = useState(false);
  const [shown, setShown] = useState(value);
  // The size shown follows the block, unless it is being typed in.
  if (shown !== value && !editing) {
    setShown(value);
    setText(String(value));
  }
  const commit = () => {
    setEditing(false);
    const next = Number(text);
    if (text.trim() === "" || !Number.isFinite(next) || next < 4) {
      setText(String(value));
      return;
    }
    onCommit(next);
  };
  const step = (by: number) => {
    const next = clamp((Number.isFinite(Number(text)) && text.trim() !== "" ? Number(text) : value) + by, 4, 200);
    setText(String(next));
    onCommit(next);
  };
  return (
    <input
      type="number"
      min={4}
      max={200}
      step={0.5}
      inputMode="decimal"
      aria-label="Font size in points"
      value={text}
      onChange={(event) => {
        setEditing(true);
        setText(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          setEditing(false);
          step(event.key === "ArrowUp" ? 0.5 : -0.5);
        } else if (event.key === "Escape") {
          setEditing(false);
          setText(String(value));
        }
      }}
      onBlur={commit}
      className={className}
    />
  );
}

export function Inspector({
  projectId,
  selectedBlock,
  fonts,
  drawnLetters,
  matchedFont,
  drawnSize,
  fittedFrom,
  aiStatus,
  aiBusy,
  aiMessage,
  aiScope,
  aiInstruction,
  aiProposal,
  onToggleProposalEdit,
  onToggleProposalHunk,
  onAcceptProposal,
  onRejectProposal,
  onAiScopeChange,
  onAiInstructionChange,
  onAsk,
  onQuickAi,
  onUpdateText,
  onUpdateStyle,
  onAddFont,
  onBeginTextEdit,
  onEndTextEdit,
  onResetBlock,
  onDeleteBlock,
  revisions,
  snapshotBusy,
  restoringRevisionId,
  onSnapshot,
  onRestoreRevision,
}: InspectorProps) {
  const selectionAvailable = Boolean(selectedBlock);
  const selectionBlocked = aiScope === "selection" && !selectionAvailable;
  const proposalPending = aiProposal !== null;
  const tickedUnits = aiProposal
    ? countTickedUnits(aiProposal)
    : { ticked: 0, total: 0 };
  const changedBlocks = aiProposal ? countChangedBlocks(aiProposal) : 0;
  const applyDisabled =
    aiBusy ||
    selectionBlocked ||
    proposalPending ||
    aiInstruction.trim().length === 0;
  const prompts = aiScope === "selection" ? SELECTION_PROMPTS : DOCUMENT_PROMPTS;
  const engineBadge = aiStatus?.label ?? "DocUnfold AI";
  const engineHelp = aiStatus?.generative
    ? aiStatus.hint
    : "Included AI tools · polish, proofread, tone, shorten, summarize, plain language, lists, casing, styling, dates, and replace — keeping numbers and names when you ask. Plain questions (“when does this expire?”) are answered by quoting the matching line. Proposals are reviewed before anything changes.";
  const historyBusy = snapshotBusy || restoringRevisionId !== null;
  const badge = selectedBlock
    ? selectedBlock.isNew
      ? "New block"
      : selectedBlock.edited
        ? "Edited"
        : "Original"
    : null;

  const lineHeightOptions = [1, 1.15, 1.25, 1.5, 1.75, 2];
  const letterSpacingOptions = [0, 0.02, 0.04, 0.05, 0.1, 0.2, 0.35];
  const families = documentFamilies(fonts);
  const activeFont = selectedBlock ? resolveFont(selectedBlock, selectedBlock.text, fonts) : null;
  const fontNote = matchedFont
    ? `Set in ${matchedFont}, which matches this picture’s lettering.`
    : drawnLetters
    ? drawnLetters.length === 0
      ? "Set in this picture’s own letters."
      : `Set in this picture’s own letters. ${drawnLetters.slice(0, 8).join(" ")} ${
          drawnLetters.length === 1 ? "isn’t in it in this style, so it’s" : "aren’t in it in this style, so they’re"
        } drawn to match.`
    : activeFont?.note;
  const ownFont = families.find(
    (family) => family.family === fonts.find((font) => font.key === selectedBlock?.docFont)?.family,
  );
  const fontValue = ownFont ? `doc:${ownFont.key}` : (selectedBlock?.fontFamily ?? "");
  const listed =
    fontValue.startsWith("doc:") || libraryFamily(fontValue) !== null || Boolean(FONT_LABELS[fontValue]);

  // The chosen font's name, and the face to write it in — its own, so it can be told at a glance.
  const currentFont = fontValue.startsWith("doc:")
    ? families.find((font) => `doc:${font.key}` === fontValue)
    : null;
  const currentLabel = !listed
    ? selectedBlock
      ? getFontLabel(selectedBlock.fontFamily, selectedBlock.fontName)
      : fontValue
    : currentFont
      ? currentFont.family
      : (libraryFamily(fontValue)?.name ?? FONT_LABELS[fontValue] ?? fontValue);
  const currentCss = activeFont?.css;
  const ownOption = (family: (typeof LIBRARY)[number]) => ({
    value: family.id,
    label: family.name,
    cssFamily: `"${libraryCssName(family)}"`,
  });
  const fontGroups: FontGroup[] = [
    ...(!listed
      ? [{ label: "", options: [{ value: fontValue, label: currentLabel, cssFamily: currentCss }] }]
      : []),
    ...(families.length > 0
      ? [
          {
            label: "In this document",
            options: families.map((font) => ({
              value: `doc:${font.key}`,
              label: font.family,
              cssFamily: font.embedded ? font.cssName : `"${font.family}"`,
              weight: font.bold ? 700 : 400,
              italic: font.italic,
            })),
          },
        ]
      : []),
    ...(LIBRARY.some((family) => family.files)
      ? [{ label: "Your fonts", options: LIBRARY.filter((family) => family.files).map(ownOption) }]
      : []),
    {
      label: "Included with DocUnfold",
      options: LIBRARY.filter((family) => !family.files).map(ownOption),
    },
    ...DEVICE_GROUPS.map((group) => ({
      label: `${group.category} (this device)`,
      options: group.fonts.map((entry) => ({
        value: entry.key,
        label: entry.label,
        cssFamily: FONT_STACKS[entry.key],
      })),
    })),
  ];

  const chooseFont = (value: string) => {
    if (value.startsWith("doc:")) {
      const font = fonts.find((entry) => entry.key === value.slice(4));
      if (!font) return;
      onUpdateStyle({
        fontFamily: resolveFontRequest(font.family).fontFamily,
        fontName: font.family,
        docFont: font.key,
      });
      return;
    }
    onUpdateStyle({ fontFamily: value, fontName: libraryFamily(value)?.name });
  };

  return (
    <aside
      aria-label="Selected text, AI edits, and version history"
      className="thin-scrollbar flex min-h-0 flex-col gap-4 border-t border-white/10 bg-night-2 p-4 text-paper lg:h-full lg:overflow-y-auto lg:border-l lg:border-t-0"
    >
      {/* Selected text ---------------------------------------------------- */}
      <section className="card-shadow shrink-0 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[10.5px] font-semibold uppercase tracking-[0.2em] text-paper/45">
            Format text
          </h2>
          {badge ? (
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[10px] font-medium",
                selectedBlock?.isNew
                  ? "bg-butter/70 text-ink"
                  : selectedBlock?.edited
                    ? "bg-flame/20 text-[#ffa27d]"
                    : "bg-white/[0.08] text-paper/60",
              )}
            >
              {badge}
            </span>
          ) : null}
        </div>

        {selectedBlock ? (
          <div className="mt-3">
            <textarea
              key={selectedBlock.id}
              aria-label="Selected text"
              value={selectedBlock.text}
              onChange={(event) => onUpdateText(event.target.value)}
              onFocus={onBeginTextEdit}
              onBlur={onEndTextEdit}
              rows={Math.min(
                10,
                Math.max(4, Math.ceil((selectedBlock.text.length || 48) / 42)),
              )}
              spellCheck
              placeholder="This block is empty. Type to put words back."
              className="w-full resize-y rounded-xl border border-white/12 bg-night px-3 py-2.5 font-serif text-[15px] leading-[1.6] text-paper outline-none transition placeholder:text-paper/30 focus:border-butter/60 focus:ring-2 focus:ring-butter/15"
            />
            <div className="mt-3 grid grid-cols-[minmax(0,1fr)_86px] gap-2">
              <FontSelect
                value={fontValue}
                label={currentLabel}
                cssFamily={currentCss}
                groups={fontGroups}
                onChange={chooseFont}
              />
              <label className="block">
                <span className="sr-only">Font size in points</span>
                <SizeField
                  key={selectedBlock.id}
                  value={Math.round((drawnSize ?? selectedBlock.fontSize) * 10) / 10}
                  onCommit={(next) => onUpdateStyle({ fontSize: clamp(next, 4, 200) })}
                  className="h-9 w-full rounded-lg border border-white/12 bg-white/[0.05] px-2 text-xs text-paper outline-none focus:border-butter/60"
                />
              </label>
            </div>

            {fittedFrom !== undefined && drawnSize !== undefined ? (
              <p data-fit-note="true" className="mt-1.5 text-[11px] leading-4 text-paper/45">
                <span className="font-semibold text-paper">Set smaller to fit.</span> These words take more room than the{" "}
                {Math.round(fittedFrom * 10) / 10} pt printed there, so they are set at {Math.round(drawnSize * 10) / 10} pt. A size you type
                is used as it is.
              </p>
            ) : null}
            {activeFont ? (
              <p data-font-note="true" className="mt-1.5 text-[11px] leading-4 text-paper/45">
                <span className="font-semibold text-paper">{activeFont.label}</span>
                {". "}
                {fontNote}
              </p>
            ) : null}
            <button
              type="button"
              onClick={onAddFont}
              className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-paper/70 underline underline-offset-2 hover:text-butter"
            >
              <Icon name="text.webp" size={16} />
              Add a font file
            </button>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <ToggleButton
                label="Bold"
                pressed={selectedBlock.bold}
                onClick={() => onUpdateStyle({ bold: !selectedBlock.bold })}
              >
                <Icon name="bold.webp" size={20} />
              </ToggleButton>
              <ToggleButton
                label="Italic"
                pressed={selectedBlock.italic}
                onClick={() => onUpdateStyle({ italic: !selectedBlock.italic })}
              >
                <Icon name="italic.webp" size={20} />
              </ToggleButton>
              <span
                aria-hidden="true"
                className="mx-0.5 h-6 w-px bg-white/10"
              />
              {(
                [
                  ["left", "Align left", "align-left.webp"],
                  ["center", "Align centre", "align-center.webp"],
                  ["right", "Align right", "align-right.webp"],
                ] as Array<[BlockAlign, string, string]>
              ).map(([align, label, picture]) => (
                <ToggleButton
                  key={align}
                  label={label}
                  pressed={selectedBlock.align === align}
                  onClick={() => onUpdateStyle({ align })}
                >
                  <Icon name={picture} size={20} />
                </ToggleButton>
              ))}
              <input
                type="color"
                aria-label="Text colour"
                title="Text colour"
                value={selectedBlock.color}
                onChange={(event) => onUpdateStyle({ color: event.target.value })}
                className="h-8 w-8 cursor-pointer rounded-lg border border-white/15 bg-white/[0.06] p-1"
              />
              {selectedBlock.isNew ? (
                <label className="ml-auto flex items-center gap-1.5 text-[11px] text-paper/50">
                  <span>Box</span>
                  <input
                    type="number"
                    min={40}
                    max={2000}
                    step={4}
                    aria-label="Text box width in points"
                    value={Math.round(selectedBlock.width)}
                    onChange={(event) => {
                      if (event.target.value === "") return;
                      const next = Number(event.target.value);
                      if (!Number.isFinite(next)) return;
                      onUpdateStyle({ width: clamp(next, 24, 4000) });
                    }}
                    className="h-8 w-[62px] rounded-lg border border-white/12 bg-white/[0.05] px-2 text-xs text-paper outline-none focus:border-butter/60"
                  />
                  <span>pt</span>
                </label>
              ) : null}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-paper/45">
                  Line spacing
                </span>
                <select
                  aria-label="Line spacing"
                  value={String(selectedBlock.lineHeight)}
                  onChange={(event) => onUpdateStyle({ lineHeight: Number(event.target.value) })}
                  className="mt-1 h-9 w-full rounded-lg border border-white/12 bg-white/[0.05] px-2 text-xs text-paper outline-none focus:border-butter/60 [&>option]:text-ink"
                >
                  {!lineHeightOptions.includes(selectedBlock.lineHeight) ? (
                    <option value={String(selectedBlock.lineHeight)}>
                      {selectedBlock.lineHeight} (as printed)
                    </option>
                  ) : null}
                  {lineHeightOptions.map((value) => (
                    <option key={value} value={String(value)}>
                      {value === 1 ? "1.0 · Single" : value === 2 ? "2.0 · Double" : value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-paper/45">
                  Character spacing
                </span>
                <select
                  aria-label="Character spacing"
                  value={String(Math.round((selectedBlock.letterSpacing ?? 0) * 100) / 100)}
                  onChange={(event) => onUpdateStyle({ letterSpacing: Number(event.target.value) })}
                  className="mt-1 h-9 w-full rounded-lg border border-white/12 bg-white/[0.05] px-2 text-xs text-paper outline-none focus:border-butter/60 [&>option]:text-ink"
                >
                  {!letterSpacingOptions.includes(Math.round((selectedBlock.letterSpacing ?? 0) * 100) / 100) ? (
                    <option value={String(Math.round((selectedBlock.letterSpacing ?? 0) * 100) / 100)}>
                      {Math.round((selectedBlock.letterSpacing ?? 0) * 100) / 100} em (as printed)
                    </option>
                  ) : null}
                  {letterSpacingOptions.map((value) => (
                    <option key={value} value={String(value)}>
                      {value === 0 ? "Normal" : `${value} em`}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="mt-3">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-paper/45">
                AI quick edits
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {QUICK_ACTIONS.map((action) => (
                  <button
                    key={action.label}
                    type="button"
                    title={action.instruction}
                    disabled={aiBusy || proposalPending}
                    onClick={() => onQuickAi(action.instruction)}
                    className="rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-paper/75 transition-colors hover:border-butter/50 hover:text-butter disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/10 pt-3">
              <button
                type="button"
                onClick={onResetBlock}
                disabled={!selectedBlock.isNew && !selectedBlock.edited}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-paper/55 transition-colors hover:text-paper disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Icon name="reset.webp" size={18} />
                {selectedBlock.isNew ? "Remove block" : "Reset"}
              </button>
              {!selectedBlock.isNew ? (
                <button
                  type="button"
                  onClick={onDeleteBlock}
                  disabled={selectedBlock.text.length === 0}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-paper/55 transition-colors hover:text-[#ffa27d] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Icon name="trash.webp" size={18} />
                  Delete text
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="mt-3 flex items-start gap-3 rounded-xl border border-dashed border-white/12 bg-white/[0.03] p-3">
            <Icon name="pencil.webp" size={22} />
            <p className="text-[13px] leading-5 text-paper/55">
              Click any paragraph or line on the page to edit it. Changed blocks
              are repainted in place; everything else stays exactly as it was.
            </p>
          </div>
        )}
      </section>

      {/* AI --------------------------------------------------------------- */}
      <section className="dark-card-shadow shrink-0 rounded-2xl border border-white/10 bg-white/[0.05] p-4 text-paper">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <AiAvatar size={34} busy={aiBusy} />
            <div className="min-w-0">
              <h2 className="font-serif text-lg leading-none">DocUnfold AI</h2>
              <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.16em] text-paper/45">
                Edit with words
              </p>
            </div>
          </div>
          <span
            title={engineBadge}
            className="max-w-[48%] truncate rounded-full border border-white/12 px-2 py-1 text-[10px] font-medium text-paper/70"
          >
            {engineBadge}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-white/[0.04] p-1 text-[11.5px] font-medium">
          <button
            type="button"
            aria-pressed={aiScope === "document"}
            onClick={() => onAiScopeChange("document")}
            className={cn(
              "rounded-lg px-2 py-1.5 transition-colors",
              aiScope === "document"
                ? "bg-paper text-ink"
                : "text-paper/60 hover:text-paper",
            )}
          >
            Whole document
          </button>
          <button
            type="button"
            aria-pressed={aiScope === "selection"}
            disabled={!selectionAvailable}
            title={
              selectionAvailable
                ? "Edit only the selected text block"
                : "Select a text block on the page first"
            }
            onClick={() => onAiScopeChange("selection")}
            className={cn(
              "rounded-lg px-2 py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-35",
              aiScope === "selection"
                ? "bg-paper text-ink"
                : "text-paper/60 hover:text-paper",
            )}
          >
            Selected text
          </button>
        </div>

        <textarea
          aria-label="Instruction for DocUnfold AI"
          value={aiInstruction}
          onChange={(event) => onAiInstructionChange(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              if (!applyDisabled) onAsk();
            }
          }}
          rows={3}
          placeholder="e.g. Tighten the summary. Keep every number exactly as it is."
          className="mt-3 w-full resize-y rounded-xl border border-white/12 bg-white/[0.055] px-3 py-2.5 text-[13px] leading-6 text-paper outline-none transition placeholder:text-paper/35 focus:border-butter/60 focus:ring-2 focus:ring-butter/15"
        />

        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {prompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => onAiInstructionChange(prompt)}
              className="rounded-full border border-white/10 px-2.5 py-1 text-left text-[10.5px] text-paper/65 transition-colors hover:border-butter/50 hover:text-paper"
            >
              {prompt}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onAsk}
          disabled={applyDisabled}
          className="mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-butter px-4 text-sm font-semibold text-ink transition-colors hover:bg-paper disabled:cursor-not-allowed disabled:opacity-40"
        >
          {aiBusy ? (
            <>
              <span className="spinner" aria-hidden="true" />
              Thinking…
            </>
          ) : (
            <>
              <Icon name="sparkles.webp" size={20} />
              Propose edits with AI
            </>
          )}
        </button>

        <p className="mt-2.5 text-[11px] leading-5 text-paper/45">
          {selectionBlocked
            ? "Select a block on the page first, or switch the scope to the whole document."
            : proposalPending
              ? "Review the proposal below — apply or discard it before asking again."
              : engineHelp}
        </p>

        {aiProposal ? (
          <div
            className="mt-3 rounded-xl border border-butter/40 bg-white/[0.06] p-3"
            aria-live="polite"
            data-ai-proposal="true"
          >
            <div className="flex items-center justify-between gap-2 font-mono text-[9px] uppercase tracking-[0.16em] text-paper/45">
              <span>Proposed changes</span>
              <span>
                {tickedUnits.ticked} of {tickedUnits.total} ticked
              </span>
            </div>
            <p className="mt-1.5 text-[12.5px] leading-5 text-paper/85">
              {aiProposal.message}
            </p>
            {aiProposal.fallbackReason &&
            aiProposal.fallbackReason !== aiProposal.message ? (
              <p className="mt-1 text-[11px] leading-5 text-paper/50">
                {aiProposal.fallbackReason}
              </p>
            ) : null}
            <ol className="thin-scrollbar mt-2.5 max-h-72 space-y-2 overflow-y-auto pr-1">
              {aiProposal.edits.map((edit) => {
                const styleLine = edit.style
                  ? describeProposalStyle(edit.style)
                  : "";
                const changeSegments = (edit.segments ?? [])
                  .map((segment, segmentIndex) => ({ segment, segmentIndex }))
                  .filter(({ segment }) => segment.kind === "change");
                return (
                  <li
                    key={edit.blockId}
                    className={cn(
                      "rounded-lg border border-white/10 bg-black/20 p-2.5 transition-opacity",
                      !proposalEditWillChange(edit) && "opacity-50",
                    )}
                  >
                    <div className="flex items-start gap-2">
                      {edit.style ? (
                        <input
                          type="checkbox"
                          checked={edit.accepted}
                          disabled={aiBusy}
                          onChange={(event) =>
                            onToggleProposalEdit(
                              edit.blockId,
                              event.target.checked,
                            )
                          }
                          aria-label={`Apply the style change on page ${edit.pageIndex + 1}`}
                          className="mt-0.5 h-4 w-4 flex-none accent-butter"
                        />
                      ) : null}
                      <span className="min-w-0 flex-1">
                        <span className="block font-mono text-[9px] uppercase tracking-[0.16em] text-paper/40">
                          Page {edit.pageIndex + 1}
                        </span>
                        {styleLine ? (
                          <span className="mt-0.5 block text-[11px] leading-4 text-butter/90">
                            {styleLine}
                          </span>
                        ) : null}
                      </span>
                    </div>
                    {changeSegments.length > 0 ? (
                      <ol className="mt-2 space-y-1.5">
                        {changeSegments.map(({ segment, segmentIndex }) =>
                          segment.kind === "change" ? (
                            <li key={segmentIndex}>
                              <label className="flex cursor-pointer items-start gap-2 rounded-md bg-white/[0.04] p-1.5">
                                <input
                                  type="checkbox"
                                  checked={segment.accepted}
                                  disabled={aiBusy}
                                  onChange={(event) =>
                                    onToggleProposalHunk(
                                      edit.blockId,
                                      segmentIndex,
                                      event.target.checked,
                                    )
                                  }
                                  aria-label={`Apply this change on page ${edit.pageIndex + 1}`}
                                  className="mt-0.5 h-4 w-4 flex-none accent-butter"
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="block whitespace-pre-wrap break-words text-[11.5px] leading-4 text-paper/45 line-through decoration-flame/60">
                                    {snippet(segment.before) || "(added)"}
                                  </span>
                                  <span className="mt-0.5 block whitespace-pre-wrap break-words text-[12px] leading-4 text-paper">
                                    {segment.after.trim()
                                      ? snippet(segment.after)
                                      : "(removed)"}
                                  </span>
                                </span>
                              </label>
                            </li>
                          ) : null,
                        )}
                      </ol>
                    ) : typeof edit.text === "string" ? (
                      <label className="mt-2 flex cursor-pointer items-start gap-2">
                        <input
                          type="checkbox"
                          checked={edit.accepted}
                          disabled={aiBusy}
                          onChange={(event) =>
                            onToggleProposalEdit(
                              edit.blockId,
                              event.target.checked,
                            )
                          }
                          aria-label={`Apply the proposed change on page ${edit.pageIndex + 1}`}
                          className="mt-0.5 h-4 w-4 flex-none accent-butter"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block whitespace-pre-wrap break-words text-[11.5px] leading-4 text-paper/45 line-through decoration-flame/60">
                            {snippet(edit.beforeText) || "(empty)"}
                          </span>
                          <span className="mt-1 block whitespace-pre-wrap break-words text-[12px] leading-4 text-paper">
                            {edit.text.trim()
                              ? snippet(edit.text)
                              : "(cleared)"}
                          </span>
                        </span>
                      </label>
                    ) : null}
                  </li>
                );
              })}
            </ol>
            <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <button
                type="button"
                onClick={onAcceptProposal}
                disabled={aiBusy || changedBlocks === 0}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-butter px-4 text-sm font-semibold text-ink transition-colors hover:bg-paper disabled:cursor-not-allowed disabled:opacity-40"
              >
                {aiBusy ? (
                  <>
                    <span className="spinner" aria-hidden="true" />
                    Applying…
                  </>
                ) : (
                  <>
                    <Icon name="check.webp" size={16} />
                    Apply {changedBlocks}{" "}
                    {changedBlocks === 1 ? "change" : "changes"}
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={onRejectProposal}
                disabled={aiBusy}
                className="inline-flex h-10 cursor-pointer items-center rounded-full border border-white/20 px-4 text-sm font-medium text-paper/85 transition-colors hover:border-white/50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Discard
              </button>
            </div>
            <p className="mt-2 text-[11px] leading-5 text-paper/45">
              Nothing has changed yet. Untick any piece you don’t want —
              changes apply piece by piece. Applying saves a version
              snapshot, and Undo (Ctrl/⌘ Z) still works afterwards.
            </p>
          </div>
        ) : null}

        <div aria-live="polite" data-ai-message="true">
          {aiMessage ? (
            <div
              className={cn(
                "mt-3 rounded-xl border px-3 py-2.5 text-[12.5px] leading-5",
                aiMessage.role === "error"
                  ? "border-flame/50 bg-flame/10 text-paper"
                  : "border-white/10 bg-white/[0.055] text-paper/85",
              )}
            >
              <div className="flex items-center justify-between gap-2 font-mono text-[9px] uppercase tracking-[0.16em] text-paper/40">
                <span>
                  {aiMessage.role === "error"
                    ? "Couldn’t apply that"
                    : "DocUnfold AI"}
                </span>
                {typeof aiMessage.count === "number" && aiMessage.count > 0 ? (
                  <span>{aiMessage.count} changed</span>
                ) : null}
              </div>
              <p className="mt-1.5">{aiMessage.text}</p>
              {aiMessage.note ? (
                <p className="mt-1.5 text-[11px] leading-5 text-paper/45">
                  {aiMessage.note}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* Version history -------------------------------------------------- */}
      <section className="card-shadow shrink-0 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.2em] text-paper/45">
            <Icon name="history.webp" size={20} />
            Version history
          </h2>
          <button
            type="button"
            onClick={onSnapshot}
            disabled={!projectId || historyBusy}
            className="rounded-full border border-white/12 px-2.5 py-1 text-[11px] font-medium text-paper/75 transition-colors hover:border-butter/50 hover:text-butter disabled:cursor-not-allowed disabled:opacity-40"
          >
            {snapshotBusy ? "Saving…" : "Snapshot"}
          </button>
        </div>

        {revisions.length === 0 ? (
          <p className="mt-3 text-xs leading-5 text-paper/50">
            AI passes and manual snapshots will appear here, ready to restore.
          </p>
        ) : (
          <ol className="mt-3 space-y-1">
            {revisions.slice(0, 6).map((revision) => {
              const restoring = restoringRevisionId === revision.id;
              return (
                <li
                  key={revision.id}
                  className="flex items-center justify-between gap-2 rounded-xl px-1.5 py-1.5 transition-colors hover:bg-white/[0.05]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-paper">
                      {revision.label}
                    </p>
                    <p className="mt-0.5 text-[10.5px] text-paper/45">
                      {timeAgo(revision.createdAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRestoreRevision(revision.id)}
                    disabled={historyBusy}
                    className="flex-none rounded-full border border-white/12 px-2.5 py-1 text-[11px] font-medium text-paper/70 transition-colors hover:border-butter/50 hover:text-butter disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {restoring ? "Restoring…" : "Restore"}
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        {revisions.length > 6 ? (
          <p className="mt-2 text-[10.5px] text-paper/45">
            + {revisions.length - 6} earlier versions in your workspace
          </p>
        ) : null}
      </section>
    </aside>
  );
}
