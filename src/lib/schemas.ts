import { z } from "zod";
import { MAX_FILE_BYTES, MAX_PAGES, SOURCE_TYPES } from "@/lib/types";

const rgbColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Expected a hex colour");
const idString = z.string().min(1).max(120);

export const blockStyleSchema = z.object({
  fontSize: z.number().min(4).max(300),
  fontFamily: z.string().min(1).max(80),
  fontName: z.string().max(160).optional(),
  docFont: z.string().max(200).optional(),
  letterSpacing: z.number().min(-0.2).max(1).optional(),
  candidates: z.array(z.string().min(1).max(80)).max(6).optional(),
  bold: z.boolean(),
  italic: z.boolean(),
  color: rgbColor,
  align: z.enum(["left", "center", "right"]),
  lineHeight: z.number().min(0.8).max(3),
});

export const textBlockSchema = blockStyleSchema.extend({
  id: idString,
  text: z.string().max(50000),
  originalText: z.string().max(50000),
  x: z.number().min(-2000).max(10000),
  y: z.number().min(-2000).max(10000),
  width: z.number().min(1).max(10000),
  height: z.number().min(1).max(20000),
  background: rgbColor,
  isNew: z.boolean(),
  edited: z.boolean(),
  original: blockStyleSchema.nullable(),
  ocr: z.boolean().optional(),
  signature: z.boolean().optional(),
  printed: z.array(z.object({ text: z.string().max(20000), x: z.number().min(-2000).max(20000), baseline: z.number().min(-2000).max(20000), width: z.number().min(0).max(20000) }).passthrough()).max(2000).optional(),
  autoSize: z.number().min(4).max(300).optional(),
  angle: z.number().min(-15).max(15).optional(),
  justified: z.boolean().optional(),
  column: z.number().min(-2000).max(20000).optional(),
  kerned: z.boolean().optional(),
  lines: z
    .array(
      z.object({
        text: z.string().max(10000),
        x: z.number().min(-2000).max(10000),
        baseline: z.number().min(-2000).max(20000),
        width: z.number().min(0).max(20000),
        top: z.number().min(-2000).max(20000).optional(),
        height: z.number().min(0).max(20000).optional(),
        words: z
          .array(
            z.object({
              text: z.string().max(1000),
              x: z.number().min(-2000).max(20000),
              width: z.number().min(0).max(20000),
            }),
          )
          .max(1000)
          .optional(),
        leader: z.tuple([z.number().min(-2000).max(20000), z.number().min(-2000).max(20000)]).optional(),
        lead: z.number().min(-2000).max(20000).optional(),
        rules: z
          .array(
            z.object({
              from: z.number().min(-2000).max(20000),
              to: z.number().min(-2000).max(20000),
              top: z.number().min(-3).max(3),
              bottom: z.number().min(-3).max(3),
              color: rgbColor,
              skips: z.boolean().optional(),
            }),
          )
          .max(100)
          .optional(),
        tints: z.array(z.object({ word: z.number().int().min(0).max(5000), color: rgbColor })).max(1000).optional(),
      }),
    )
    .max(5000)
    .optional(),
});

export const pageStateSchema = z.object({
  id: idString,
  sourcePageIndex: z.number().int().min(0).max(5000).nullable(),
  width: z.number().min(72).max(5000),
  height: z.number().min(72).max(5000),
  background: rgbColor,
  pictured: z.boolean().optional(),
  blocks: z.array(textBlockSchema).max(400),
});

export const pagesSchema = z.array(pageStateSchema).min(1).max(MAX_PAGES);

export const createProjectSchema = z.object({
  title: z.string().trim().min(1).max(160),
  fileName: z.string().trim().min(1).max(240),
  fileSize: z.number().int().positive().max(MAX_FILE_BYTES),
  mimeType: z.enum(SOURCE_TYPES).default("application/pdf"),
  pages: pagesSchema,
});

export const patchProjectSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    pages: pagesSchema.optional(),
  })
  .refine((value) => value.title !== undefined || value.pages !== undefined, {
    message: "Nothing to update",
  });

export const createRevisionSchema = z.object({
  label: z.string().trim().min(1).max(140),
  pages: pagesSchema,
});

export const askRequestSchema = z.object({
  instruction: z.string().trim().min(1).max(3000),
  scope: z.enum(["document", "selection"]),
  selectedIds: z.array(z.string().min(1).max(120)).max(200).optional(),
  pages: z
    .array(
      z.object({
        pageIndex: z.number().int().min(0).max(MAX_PAGES),
        blocks: z
          .array(
            z.object({
              id: idString,
              text: z.string().max(20000),
              fontSize: z.number().optional(),
              fontFamily: z.string().trim().max(80).optional(),
              fontName: z.string().trim().max(160).optional(),
              docFont: z.string().max(200).optional(),
              font: z.string().max(200).optional(),
              bold: z.boolean().optional(),
              italic: z.boolean().optional(),
              color: rgbColor.optional(),
              align: z.enum(["left", "center", "right"]).optional(),
              signature: z.boolean().optional(),
            }),
          )
          .max(500),
      }),
    )
    .max(MAX_PAGES),
});
