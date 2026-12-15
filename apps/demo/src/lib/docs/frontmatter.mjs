/**
 * The frontmatter contract of every MDX docs page.
 *
 * Shared by source.config.ts (validated while Next compiles each page) and by
 * scripts/gate/docs-content.test.mjs, which runs the same schema without a
 * build and adds the rule a per-file schema cannot express: every docs
 * description is unique. Plain ESM so the gate can import it under Node 20.
 */
import { z } from 'zod';

/** Search results show roughly 120-160 characters of a description. */
export const DESCRIPTION_MIN = 120;
export const DESCRIPTION_MAX = 160;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD');

export const docsFrontmatterFields = {
  /** The page H1 and its name in the sidebar and breadcrumbs. */
  title: z.string().min(1),
  /** The <title> when it differs from the title. The site appends " | PartyLayer". */
  metaTitle: z.string().min(1).optional(),
  /** The H1 when it differs from the title (the title stays the name in navigation). */
  heading: z.string().min(1).optional(),
  /** The name in the sidebar and in previous/next links when it differs from the title (the H1). */
  navTitle: z.string().min(1).optional(),
  description: z.string().min(DESCRIPTION_MIN),
  /**
   * Why this page keeps a description longer than DESCRIPTION_MAX. Only for a
   * description carried over unchanged from the legacy page, until its content
   * review; the gate lists every page that uses it.
   */
  descriptionException: z.string().min(1).optional(),
  /** The package versions the page is written for, e.g. "@partylayer/react >=3.1.0". */
  appliesTo: z.array(z.string().regex(/^(@[\w-]+\/)?[\w-]+ [<>=^~]*\d/, 'use "<package> <range>"')).min(1),
  /** The day the page was last checked against the packages it applies to. */
  lastVerified: isoDate,
  /** Required on pages whose claims rest on an outside source. */
  sources: z.array(z.object({ title: z.string().min(1), url: z.string().url() })).optional(),
};

export const docsFrontmatterSchema = z.object(docsFrontmatterFields).strict().refine(
  (fm) => fm.description.length <= DESCRIPTION_MAX || Boolean(fm.descriptionException),
  { message: `description is longer than ${DESCRIPTION_MAX} characters`, path: ['description'] },
);
