import { z } from "zod";

export const PhotoPositionSchema = z.object({
  x: z.number().int().min(0).max(100),
  y: z.number().int().min(0).max(100),
}).strict();

export type PhotoPosition = z.infer<typeof PhotoPositionSchema>;
