import type { z } from "zod";
import type {
	ComponentEntrySchema,
	ComponentFileSchema,
	InternalHelperSchema,
} from "./schema.ts";

export type InternalHelper = z.infer<typeof InternalHelperSchema>;
export type ComponentFile = z.infer<typeof ComponentFileSchema>;
export type ComponentEntry = z.infer<typeof ComponentEntrySchema>;
