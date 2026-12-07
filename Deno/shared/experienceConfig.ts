import { z } from "zod";
import { PhotoPositionSchema } from "./photoPosition.ts";

export const EXPERIENCE_SCHEMA_VERSION = 6;
export const EXPERIENCE_HERO_IMAGE_LIMIT = 12;
export const EXPERIENCE_EDITABLE_PAGES = ["landing", "faq"] as const;
export type ExperiencePageKey = typeof EXPERIENCE_EDITABLE_PAGES[number];

export const EXPERIENCE_COMPONENT_TYPES = [
  "AnnouncementBanner",
  "HeroBlock",
  "OverviewBlock",
  "GalleryBlock",
  "QuickLinksBlock",
  "RichTextBlock",
  "ImageFeatureBlock",
  "ResearchAgendaBlock",
  "CtaBlock",
  "FooterLinksBlock",
  "LoginShellBlock",
  "BrandPanelBlock",
  "HelpPanelBlock",
  "FaqBlock",
] as const;

export const ExperienceComponentTypeSchema = z.enum(EXPERIENCE_COMPONENT_TYPES);

export const EXPERIENCE_OVERVIEW_PILLAR_IDS = [
  "preserve",
  "discover",
  "access",
] as const;

export type ExperienceOverviewPillarId = typeof EXPERIENCE_OVERVIEW_PILLAR_IDS[number];

export interface OverviewBlockProps {
  id: "peas-overview";
  eyebrow: string;
  title: string;
  summary: string;
  pillars: [
    { id: "preserve"; label: "Preserve"; description: string },
    { id: "discover"; label: "Discover"; description: string },
    { id: "access"; label: "Access"; description: string },
  ];
  ctaLabel: "Explore the repository";
  ctaHref: "/pages/searchResultsPage.html";
  visualStyle: "archive-rings";
}

export const DEFAULT_EXPERIENCE_OVERVIEW: OverviewBlockProps = {
  id: "peas-overview",
  eyebrow: "What is PeAS?",
  title: "A digital home for Paulinian research",
  summary: "The public research repository of St. Paul University Dumaguete.",
  pillars: [
    { id: "preserve", label: "Preserve", description: "Research and publications are organized into four collections." },
    { id: "discover", label: "Discover", description: "Search by title, author, topic, or keyword." },
    { id: "access", label: "Access", description: "Download available PDFs directly from public records. No account is required." },
  ],
  ctaLabel: "Explore the repository",
  ctaHref: "/pages/searchResultsPage.html",
  visualStyle: "archive-rings",
};

const PREVIOUS_OVERVIEW_SUMMARIES = [
  "The Paulinian electronic Archiving System preserves the university's academic works, makes approved scholarship easier to discover, and provides immediate downloads for available public PDFs.",
  "The Paulinian electronic Archiving System preserves the university's academic works, makes scholarship easier to discover, and provides role-appropriate access to repository materials.",
];

const PREVIOUS_OVERVIEW_DESCRIPTIONS: Record<ExperienceOverviewPillarId, string[]> = {
  preserve: [
    "Safeguards Thesis, Dissertation, Confluence, and Synergy collections in one organized repository.",
    "Safeguards theses, dissertations, Confluence, Synergy, and other scholarly outputs in one organized repository.",
  ],
  discover: ["Connects readers with research through structured metadata, authors, topics, keywords, and collection filters."],
  access: [
    "Lets visitors open public research records and download available PDFs immediately, without an account.",
    "Gives guests, registered readers, publishers, and administrators the right experience while protected files remain controlled.",
  ],
};

export const ExperienceOverviewPillarIdSchema = z.enum(EXPERIENCE_OVERVIEW_PILLAR_IDS);

export const ExperienceOverviewPillarSchema = z.object({
  id: ExperienceOverviewPillarIdSchema,
  label: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(320),
}).strict();

export const ExperienceOverviewPillarsSchema = z.tuple([
  ExperienceOverviewPillarSchema,
  ExperienceOverviewPillarSchema,
  ExperienceOverviewPillarSchema,
]);

export const FAQ_CATEGORY_LIMITS = {
  min: 1,
  max: 8,
  maxItems: 12,
  maxTotalItems: 60,
} as const;

const FAQ_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const FAQ_HTML_PATTERN = /<[^>]*>/;
const faqPlainText = (label: string, max: number) => z.string().trim()
  .min(1, `${label} cannot be blank.`)
  .max(max, `${label} must be ${max} characters or fewer.`)
  .refine((value) => !FAQ_HTML_PATTERN.test(value), `${label} must be plain text.`);

const FaqItemSchema = z.object({
  id: z.string().regex(FAQ_ID_PATTERN),
  question: faqPlainText("FAQ questions", 180),
  answer: faqPlainText("FAQ answers", 2000),
}).strict();

const FaqCategorySchema = z.object({
  id: z.string().regex(FAQ_ID_PATTERN),
  label: faqPlainText("FAQ category names", 80),
  items: z.array(FaqItemSchema).min(1).max(FAQ_CATEGORY_LIMITS.maxItems),
}).strict();

export const FaqBlockPropsSchema = z.object({
  id: z.literal("faq-content"),
  eyebrow: faqPlainText("The line above the FAQ title", 80),
  title: faqPlainText("FAQ title", 140),
  description: faqPlainText("FAQ description", 600),
  categories: z.array(FaqCategorySchema).min(FAQ_CATEGORY_LIMITS.min).max(FAQ_CATEGORY_LIMITS.max),
  contactTitle: faqPlainText("FAQ contact title", 140),
  contactBody: faqPlainText("FAQ contact body", 400),
  contactLabel: faqPlainText("FAQ contact label", 80),
  contactHref: z.literal("/contact.html"),
}).strict().superRefine((value, context) => {
  const normalizedCategories = new Set<string>();
  const normalizedQuestions = new Set<string>();
  let totalItems = 0;
  value.categories.forEach((category, categoryIndex) => {
    const categoryKey = normalizeFaqText(category.label);
    if (normalizedCategories.has(categoryKey)) {
      context.addIssue({ code: "custom", path: ["categories", categoryIndex, "label"], message: "FAQ category names must be unique" });
    }
    normalizedCategories.add(categoryKey);
    category.items.forEach((item, itemIndex) => {
      const questionKey = normalizeFaqText(item.question);
      if (normalizedQuestions.has(questionKey)) {
        context.addIssue({ code: "custom", path: ["categories", categoryIndex, "items", itemIndex, "question"], message: "FAQ questions must be unique" });
      }
      normalizedQuestions.add(questionKey);
      totalItems += 1;
    });
  });
  if (totalItems > FAQ_CATEGORY_LIMITS.maxTotalItems) {
    context.addIssue({ code: "custom", path: ["categories"], message: `FAQ content may contain at most ${FAQ_CATEGORY_LIMITS.maxTotalItems} questions` });
  }
});

export type FaqBlockProps = z.infer<typeof FaqBlockPropsSchema>;

function normalizeFaqText(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export const EXPERIENCE_ORGANIZATION_ROLE_IDS = [
  "president",
  "vp-student-affairs",
  "director-orp",
  "research-assistant",
  "administrative-assistant",
  "editorial-in-chief",
  "technical-board",
  "research-ethics-committee",
] as const;

export const ExperienceOrganizationRoleIdSchema = z.enum(
  EXPERIENCE_ORGANIZATION_ROLE_IDS,
);

export const EXPERIENCE_DEFAULT_ORGANIZATION_PHOTO_POSITION = { x: 50, y: 25 } as const;

export const ExperienceOrganizationPhotoPositionSchema = PhotoPositionSchema;

export const ExperienceOrganizationRoleSchema = z.object({
  id: ExperienceOrganizationRoleIdSchema,
  title: z.string().trim().min(1).max(160),
  label: z.string().trim().min(1).max(120),
  caption: z.string().trim().min(1).max(120),
  name: z.string().trim().max(160),
  photo: z.string().trim().max(2048).refine((value) => !value || isApprovedImageUrl(value), {
    message: "Organization role photos must use an approved local raster image path",
  }),
  photoAlt: z.string().trim().max(255),
  photoPosition: ExperienceOrganizationPhotoPositionSchema.optional(),
  group: z.boolean(),
}).strict();

const EXPERIENCE_ORGANIZATION_ROLE_GROUPS: Readonly<
  Record<
    z.infer<typeof ExperienceOrganizationRoleIdSchema>,
    boolean
  >
> = {
  president: false,
  "vp-student-affairs": false,
  "director-orp": false,
  "research-assistant": false,
  "administrative-assistant": false,
  "editorial-in-chief": false,
  "technical-board": true,
  "research-ethics-committee": true,
};

/**
 * Validates the complete, code-owned chart shape. Role IDs, order, and group
 * classification are structural and cannot be changed by Experience Studio.
 */
export const ExperienceOrganizationRolesSchema = z.array(
  ExperienceOrganizationRoleSchema,
)
  .length(EXPERIENCE_ORGANIZATION_ROLE_IDS.length)
  .superRefine((roles, context) => {
    roles.forEach((role, index) => {
      const expectedId = EXPERIENCE_ORGANIZATION_ROLE_IDS[index];
      if (role.id !== expectedId) {
        context.addIssue({
          code: "custom",
          path: [index, "id"],
          message: `Expected organization role ${expectedId} at position ${
            index + 1
          }`,
        });
      }
      if (role.group !== EXPERIENCE_ORGANIZATION_ROLE_GROUPS[expectedId]) {
        context.addIssue({
          code: "custom",
          path: [index, "group"],
          message:
            `Organization role ${expectedId} has a fixed group classification`,
        });
      }
    });
  });

export type ExperienceOrganizationRole = z.infer<
  typeof ExperienceOrganizationRoleSchema
>;

export const EXPERIENCE_DEFAULT_ORGANIZATION_ROLES:
  ExperienceOrganizationRole[] = ExperienceOrganizationRolesSchema.parse([
    {
      id: "president",
      title: "University President",
      label: "University President",
      caption: "Administration",
      name: "Sr. Mila Grace A. Silab, SPC",
      photo: "/Components/images/org-chart/mila-grace-silab.webp",
      photoAlt: "Portrait of Sr. Mila Grace A. Silab, SPC",
      group: false,
    },
    {
      id: "vp-student-affairs",
      title: "Vice President, Student Affairs",
      label: "Vice President",
      caption: "Student Affairs",
      name: "Dr. Maricar Flores",
      photo: "/Components/images/org-chart/maricar-flores.webp",
      photoAlt: "Portrait of Dr. Maricar Flores",
      group: false,
    },
    {
      id: "director-orp",
      title: "Director, Office of Research and Publications",
      label: "Director",
      caption: "Research & Publications",
      name: "Dr. Roel O. Jumawan",
      photo: "",
      photoAlt: "",
      group: false,
    },
    {
      id: "research-assistant",
      title: "Research Assistant",
      label: "Research Assistant",
      caption: "Office Support",
      name: "Ms. Chesa R. Filosofo",
      photo: "",
      photoAlt: "",
      group: false,
    },
    {
      id: "administrative-assistant",
      title: "Administrative Assistant",
      label: "Administrative Assistant",
      caption: "Office Support",
      name: "Ms. Dell Louise A. Cadalso",
      photo: "",
      photoAlt: "",
      group: false,
    },
    {
      id: "editorial-in-chief",
      title: "Editor-in-Chief",
      label: "Editor-in-Chief",
      caption: "Publications",
      name: "Dr. Roel O. Jumawan",
      photo: "",
      photoAlt: "",
      group: false,
    },
    {
      id: "technical-board",
      title: "Technical Board",
      label: "Technical Board",
      caption: "Research Review",
      name: "Mr. Sami Gregg T. Managbanag",
      photo: "",
      photoAlt: "",
      group: true,
    },
    {
      id: "research-ethics-committee",
      title: "Research Ethics Committee",
      label: "Research Ethics Committee",
      caption: "Ethics Review",
      name: "Dr. Mary Francis V. Laquinon",
      photo: "/Components/images/org-chart/mary-francis-laquinon.webp",
      photoAlt: "Portrait of Dr. Mary Francis V. Laquinon",
      group: true,
    },
  ]);

export const PuckComponentDataSchema = z.object({
  type: ExperienceComponentTypeSchema,
  props: z.record(z.string(), z.unknown()).default({}),
  readOnly: z.record(z.string(), z.boolean()).optional(),
});

export const PuckPageDataSchema = z.object({
  root: z.record(z.string(), z.unknown()).default({}),
  content: z.array(PuckComponentDataSchema).default([]),
  zones: z.record(z.string(), z.array(PuckComponentDataSchema)).optional(),
});

export const ExperienceThemeSchema = z.object({
  brandName: z.string().min(1).max(120),
  logoUrl: z.string().min(1),
  faviconUrl: z.string().min(1).optional(),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  primaryDarkColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  pageBackground: z.string().min(1),
  surfaceColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  textColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  mutedTextColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  fontFamily: z.string().min(1),
  radius: z.enum(["compact", "soft", "rounded"]),
  motion: z.enum(["none", "reduced", "standard"]),
});

export const EXPERIENCE_FIXED_THEME = ExperienceThemeSchema.parse({
  brandName: "Paulinian electronic Archiving System",
  logoUrl: "/Components/images/peas.png",
  faviconUrl: "/Components/images/peas-ico.png",
  primaryColor: "#006A4E",
  primaryDarkColor: "#00523D",
  accentColor: "#FDB813",
  pageBackground: "linear-gradient(to bottom right, #fdfae8, #e6f4ea)",
  surfaceColor: "#FFFFFF",
  textColor: "#1F2937",
  mutedTextColor: "#6B7280",
  fontFamily: "Inter",
  radius: "soft",
  motion: "standard",
});

export const ExperiencePageSchema = z.object({
  title: z.string().min(1).max(160),
  description: z.string().max(300).optional(),
  data: PuckPageDataSchema,
});

export const ExperiencePersonalizationSchema = z.object({
  enabled: z.boolean().default(true),
  greetingTemplate: z.string().max(140).default("Welcome back, {{first_name}}"),
  guestGreeting: z.string().max(140).default("Welcome to PeAS"),
  modules: z.array(z.enum([
    "roleQuickLinks",
    "savedDocuments",
    "recentActivity",
    "adminShortcuts",
  ])).default(["roleQuickLinks", "savedDocuments", "recentActivity"]),
});

export const ExperienceConfigSchema = z.object({
  schemaVersion: z.literal(EXPERIENCE_SCHEMA_VERSION),
  title: z.string().min(1).max(160),
  updatedAt: z.string().optional(),
  pages: z.object({
    landing: ExperiencePageSchema,
    login: ExperiencePageSchema,
    faq: ExperiencePageSchema,
  }),
});

export const UserExperiencePreferencesSchema = z.object({
  landingDensity: z.enum(["comfortable", "compact"]).default("comfortable"),
  preferredModules: z.array(z.string().max(80)).default([]),
  hiddenModules: z.array(z.string().max(80)).default([]),
});

export type ExperienceConfig = z.infer<typeof ExperienceConfigSchema>;
export type UserExperiencePreferences = z.infer<typeof UserExperiencePreferencesSchema>;

export function parseExperienceConfig(input: unknown): ExperienceConfig {
  const config = ExperienceConfigSchema.parse(migrateExperienceConfigToV6(input));
  const faqBlock = config.pages.faq.data.content.find((block) => block.type === "FaqBlock");
  if (!faqBlock) throw new Error("FAQ page must include its locked FaqBlock");
  FaqBlockPropsSchema.parse(faqBlock.props);
  return config;
}

export function parseUserExperiencePreferences(input: unknown): UserExperiencePreferences {
  return UserExperiencePreferencesSchema.parse(input ?? {});
}

export const DEFAULT_EXPERIENCE_CONTACT_CTA = {
  id: "bottom-cta",
  title: "Contact the Office of Research & Publications",
  body: "Send us a message if you ran into an issue while using PeAS or have another question.",
  label: "Get in touch",
  href: "/contact.html",
};

const FAQ_ACCOUNT_ANSWER = {
  id: "browse-without-signing-in",
  previous: "Yes. Visitors can search and browse approved public records, view public author profiles, and download available PDFs without signing in or providing personal information. Sign-in is reserved for explicitly provisioned PeAS administrators.",
  current: "Yes. Visitors can search and browse approved public records, view public author profiles, and download available PDFs without signing in or providing personal information. Sign-in is reserved for authorized PeAS staff and administrators.",
};

const FAQ_SUBMISSION_ANSWER = {
  id: "who-can-upload",
  previous: "Public visitors cannot upload through PeAS. Authorized administrators upload documents, review them before publication, manage Department News, and maintain repository settings. Use the Contact page to ask the Office of Research & Publications about submitting research.",
  current: "Repository Assistants prepare and submit papers and journal issues for review. Administrators assign each submission to a Manuscript Reviewer. The assigned reviewer or an administrator can publish the submission after review. Administrators also publish Department News. Visitors can use the Contact page to ask the Office of Research & Publications about submitting research.",
};

export const defaultExperienceConfig: ExperienceConfig = {
  schemaVersion: EXPERIENCE_SCHEMA_VERSION,
  title: "PeAS Experience",
  pages: {
    landing: {
      title: "Office of Research & Publications",
      description: "The public PeAS landing page.",
      data: {
        root: { props: { title: "Office of Research & Publications" } },
        content: [
          {
            type: "HeroBlock",
            props: {
              id: "hero-current-peas",
              eyebrow: "St. Paul University Dumaguete",
              title: "Welcome to the Office of Research & Publications",
              body: "Sharing the institution's research activities, initiatives, and publications - innovations and scientific discoveries that expand human knowledge and serve the broader community.",
              logoUrl: "/Components/images/peas.png",
              images: [
                { url: "/Components/images/1.jpg", alt: "Research Initiative Photo 1" },
                { url: "/Components/images/2.jpg", alt: "Research Initiative Photo 2" },
                { url: "/Components/images/3.jpg", alt: "Research Initiative Photo 3" },
                { url: "/Components/images/4.jpg", alt: "Research Initiative Photo 4" },
              ],
              variant: "background-slideshow",
            },
          },
          {
            type: "OverviewBlock",
            props: { ...DEFAULT_EXPERIENCE_OVERVIEW },
          },
          {
            type: "QuickLinksBlock",
            props: {
              id: "quick-links-current",
              title: "Explore PeAS",
              links: [
                {
                  label: "Our Mission",
                  href: "#mission",
                  description: "Excellence, integrity, and ethics in the pursuit of truth, knowledge, and holistic formation.",
                },
                {
                  label: "Organizational Chart",
                  href: "#org-chart",
                  description: "Meet the team driving research, publications, and innovation at the university.",
                },
                {
                  label: "Research Agenda",
                  href: "#research-agenda",
                  description: "Twenty focus areas aligned with national priorities and global development goals.",
                },
              ],
            },
          },
          {
            type: "RichTextBlock",
            props: {
              id: "mission",
              eyebrow: "Our Mission",
              title: "Advancing knowledge in service of the community",
              body: "The Office of Research & Publications of St. Paul University Dumaguete supports faculty and students in meaningful research that improves the institution and the populations we serve.\n\nOur innovations and scientific discoveries are expanding human knowledge and extending help to improve the institution and the public community.\n\nThe office provides standards aligned with its newly crafted research agenda and in parallel with the priorities mandated by several agencies towards sustainability and development goals of our country.",
            },
          },
          {
            type: "ImageFeatureBlock",
            props: {
              id: "org-chart",
              eyebrow: "Team",
              title: "Organizational Chart",
              body: "The structure behind the Office of Research & Publications.",
              imageUrl: "/Components/images/org-chart.png",
              imageAlt: "Organizational chart for the Office of Research and Publications",
              caption: "Click to view the full organizational chart.",
              roles: clone(EXPERIENCE_DEFAULT_ORGANIZATION_ROLES),
            },
          },
          {
            type: "ResearchAgendaBlock",
            props: {
              id: "research-agenda",
              eyebrow: "Focus Areas",
              title: "Research Agenda",
              body: "Twenty priority areas guiding faculty and student research - from Paulinian identity and formation to technology, sustainability, and global partnerships.",
              imageUrl: "/Components/images/prism.png",
              imageAlt: "Research prism diagram",
            },
          },
          {
            type: "CtaBlock",
            props: { ...DEFAULT_EXPERIENCE_CONTACT_CTA },
          },
          {
            type: "FooterLinksBlock",
            props: {
              id: "footer-links",
              copyrightLabel: "PeAS. All Rights Reserved.",
              logoUrl: "/Components/images/spud-logo.png",
              links: [
                { label: "Home", href: "/index.html" },
                { label: "FAQ", href: "/faq.html" },
                { label: "Contact", href: "/contact.html" },
                { label: "Terms & Conditions", href: "/pages/miscellaneous/T&A-Public.html" },
                { label: "Privacy Policy", href: "/pages/miscellaneous/Privacy.html" },
              ],
            },
          },
        ],
      },
    },
    login: {
      title: "PeAS Login",
      description: "PeAS staff sign in.",
      data: {
        root: { props: { title: "PeAS Login" } },
        content: [
          {
            type: "LoginShellBlock",
            props: {
              id: "login-shell-current",
              brandText: "Paulinian electronic\nArchiving System (PeAS)",
              logoUrl: "/Components/images/peas_logo.png",
              title: "PeAS staff sign in",
              subtitle: "For authorized PeAS staff and administrators.",
              schoolIdLabel: "Username",
              schoolIdPlaceholder: "Enter your username",
              passwordLabel: "Password",
              passwordPlaceholder: "Enter your password",
              submitLabel: "Sign in",
              forgotPasswordLabel: "Forgot Password?",
              forgotPasswordTitle: "Forgot Password?",
              forgotPasswordSubtitle: "We will send reset instructions to your administrator email.",
              backgroundImageUrl: "/Components/images/spud_facade.jpg",
              graphicLogoUrl: "/Components/images/spud_logo_s.png",
              footerText: "PeAS. All Rights Reserved. L. Rovira Rd, Bantayan, Dumaguete, Negros Oriental.",
              layout: "split",
            },
          },
        ],
      },
    },
    faq: {
      title: "Frequently Asked Questions | PeAS",
      description: "Get quick answers about browsing, searching, downloading, and requesting support in the PeAS research repository.",
      data: {
        root: { props: { title: "Frequently Asked Questions" } },
        content: [
          {
            type: "FaqBlock",
            props: {
              id: "faq-content",
              eyebrow: "Repository help",
              title: "Frequently asked questions",
              description: "Quick answers about finding, viewing, and downloading approved Paulinian research in PeAS.",
              categories: [
                {
                  id: "getting-started",
                  label: "Getting started",
                  items: [
                    {
                      id: "what-is-peas",
                      question: "What is PeAS and what can I find here?",
                      answer: "PeAS is the Paulinian electronic Archiving System, the digital repository of St. Paul University Dumaguete's Office of Research & Publications. It catalogs approved theses, dissertations, Confluence volumes, and Synergy collections, together with available abstracts, authors, classifications, and publication details. Department News is published separately.",
                    },
                    {
                      id: FAQ_ACCOUNT_ANSWER.id,
                      question: "Can I use PeAS without an account?",
                      answer: FAQ_ACCOUNT_ANSWER.current,
                    },
                  ],
                },
                {
                  id: "search-and-discovery",
                  label: "Search and discovery",
                  items: [
                    {
                      id: "how-to-search",
                      question: "How do I find a paper?",
                      answer: "Use the search box on the Home or Repository page. Search by title, author, topic, keyword, or research agenda, then narrow the results with the available document-type, year, and classification filters. Only approved public records appear; contact the office if an expected work is missing.",
                    },
                    {
                      id: "classification-terms",
                      question: "What are research agendas, topics, and keywords?",
                      answer: "Research agendas are official institutional priorities, topics are curated subject headings, and keywords are normalized terms associated with a work. Use each vocabulary to narrow related repository records.",
                    },
                    {
                      id: "compiled-collections",
                      question: "What are Confluence and Synergy collections?",
                      answer: "Confluence and Synergy are compiled collections with their own overviews and ordered child studies. Their displayed classifications are aggregated from eligible public studies in the collection.",
                    },
                  ],
                },
                {
                  id: "accounts-and-access",
                  label: "Downloads and access",
                  items: [
                    {
                      id: "full-paper-access",
                      question: "How do I download a full paper?",
                      answer: "Open an approved public document page and choose Download PDF. No account, identity form, email verification, or reader approval is required. If the button is missing, the PDF is currently unavailable even though the reviewed record may remain visible. Use downloaded research responsibly and respect applicable intellectual-property rights.",
                    },
                  ],
                },
                {
                  id: "submissions-and-support",
                  label: "Submissions and support",
                  items: [
                    {
                      id: FAQ_SUBMISSION_ANSWER.id,
                      question: "Who can submit or publish content?",
                      answer: FAQ_SUBMISSION_ANSWER.current,
                    },
                    {
                      id: "contact-office",
                      question: "How do I contact the office and follow up?",
                      answer: "Use the Contact page for questions about research documents, submissions, repository access, technical concerns, or other Office of Research & Publications matters. Keep the reference code shown after submission so the office can follow up on your inquiry.",
                    },
                  ],
                },
              ],
              contactTitle: "Still have a question?",
              contactBody: "Send the Office of Research & Publications an inquiry and keep your reference code for follow-up.",
              contactLabel: "Contact the office",
              contactHref: "/contact.html",
            },
          },
        ],
      },
    },
  },
};

type FaqSeedItem = { id: string; question: string; answer: string };

const FAQ_V5_HEADER = {
  eyebrow: "Help for readers",
  title: "Frequently asked questions",
  description: "Learn how PeAS preserves Paulinian research, helps you find it, and provides direct access to public PDFs.",
} as const;

const FAQ_V5_CATEGORY_LABELS = new Map<string, string>([
  ["getting-started", "Getting started"],
  ["search-and-discovery", "Search and discovery"],
  ["accounts-and-access", "Accounts and access"],
  ["submissions-and-support", "Submissions and support"],
]);

const FAQ_V5_ITEMS: readonly FaqSeedItem[] = [
  {
    id: "what-is-peas",
    question: "What is PeAS?",
    answer: "PeAS is the Paulinian electronic Archiving System, the digital repository of St. Paul University Dumaguete's Office of Research & Publications. It preserves academic works, makes approved scholarship easier to discover, and provides direct downloads for available public PDFs.",
  },
  {
    id: "materials-in-peas",
    question: "What materials can I find?",
    answer: "PeAS catalogs approved SPUD theses, dissertations, Confluence volumes, Synergy collections, and their related authors, abstracts, classifications, and publication details. Department News is available separately from repository records.",
  },
  {
    id: "browse-without-signing-in",
    question: "Can I browse without signing in?",
    answer: "Yes. Guests can browse approved public records, read metadata and abstracts, and download available PDFs directly from document pages without signing in.",
  },
  {
    id: "how-to-search",
    question: "How do I search?",
    answer: "Use the search box on Home or the Repository page. Search by title, author, topic, keyword, or research agenda, then narrow results by document type, year, and other available filters.",
  },
  {
    id: "classification-terms",
    question: "What are research agendas, topics, and keywords?",
    answer: "Research agendas are official institutional priorities. Topics are curated subject headings. Keywords are normalized search terms supplied for a work. They are separate vocabularies so each classification keeps its intended meaning.",
  },
  {
    id: "compiled-collections",
    question: "What are Confluence and Synergy collections?",
    answer: "Confluence and Synergy are compiled collections. A collection has its own overview and contains ordered child studies; classifications shown for the collection are aggregated from its eligible public studies.",
  },
  {
    id: "how-to-sign-in",
    question: "Do I need an account?",
    answer: "No visitor account is needed. Browse approved public records and download available PDFs directly from their document pages.",
  },
  {
    id: "forgot-password",
    question: "Who can sign in?",
    answer: "Only explicitly provisioned PeAS administrators can sign in. Visitors do not need accounts.",
  },
  {
    id: "full-paper-access",
    question: "How do I download a full paper?",
    answer: "Open an approved public document page and choose Download PDF. No account, identity form, email verification, or reader approval is required. If no button appears, the stored PDF is temporarily unavailable.",
  },
  {
    id: "who-can-upload",
    question: "Who can upload documents or publish news?",
    answer: "Only authorized administrators can upload documents, manage Department News, review uploads before publication, or change repository settings. Once a document is public, visitors can download its available PDF immediately.",
  },
  {
    id: "contact-office",
    question: "How do I contact the office?",
    answer: "Use the Contact page for questions about research documents, submissions, access, technical concerns, or Office of Research & Publications matters. After you submit an inquiry, keep the reference code shown in the confirmation dialog.",
  },
];

const FAQ_V5_ITEMS_BY_ID = new Map(FAQ_V5_ITEMS.map((item) => [item.id, item]));
const FAQ_V6_RETIRED_ITEM_IDS = new Set(["materials-in-peas", "how-to-sign-in", "forgot-password"]);

const EDITABLE_STRING_FIELDS: Record<string, readonly string[]> = {
  HeroBlock: ["eyebrow", "title", "body"],
  OverviewBlock: ["eyebrow", "title", "summary"],
  QuickLinksBlock: ["title"],
  RichTextBlock: ["eyebrow", "title", "body"],
  ImageFeatureBlock: ["eyebrow", "title", "body", "imageUrl", "imageAlt", "caption"],
  ResearchAgendaBlock: ["eyebrow", "title", "body", "imageUrl", "imageAlt"],
  CtaBlock: ["title", "body", "label"],
};

/**
 * Canonicalizes legacy v1-v5 documents and v6 drafts into the locked v6 layout. Only approved copy and image fields survive. Component
 * order, component types, link destinations, form semantics, theme, and
 * personalization are not stored in the v6 content document.
 */
export function migrateExperienceConfigToV6(input: unknown): ExperienceConfig {
  const source = asRecord(input);
  if (typeof source.schemaVersion === "number" && ![1, 2, 3, 4, 5, 6].includes(source.schemaVersion)) {
    throw new Error(`Unsupported Experience schema version: ${source.schemaVersion}`);
  }
  const output = clone(defaultExperienceConfig);
  output.schemaVersion = EXPERIENCE_SCHEMA_VERSION;
  output.title = typeof source.title === "string" && source.title.trim()
    ? source.title.trim().slice(0, 160)
    : defaultExperienceConfig.title;
  if (typeof source.updatedAt === "string") output.updatedAt = source.updatedAt;

  for (const pageKey of EXPERIENCE_EDITABLE_PAGES) {
    const sourcePage = asRecord(asRecord(asRecord(source.pages)[pageKey]));
    const sourceData = asRecord(sourcePage.data);
    const sourceBlocks = Array.isArray(sourceData.content) ? sourceData.content.map(asRecord) : [];
    output.pages[pageKey].data.content = output.pages[pageKey].data.content.map((defaultBlock) => {
      const defaultProps = asRecord(defaultBlock.props);
      const matching = sourceBlocks.find((block) => {
        const props = asRecord(block.props);
        return block.type === defaultBlock.type && props.id === defaultProps.id;
      }) ?? sourceBlocks.find((block) => block.type === defaultBlock.type);
      if (!matching) return defaultBlock;
      return {
        ...defaultBlock,
        props: migrateBlockProps(defaultBlock.type, defaultProps, asRecord(matching.props)),
      };
    });
  }
  if (source.schemaVersion !== 5 && source.schemaVersion !== 6) applyDirectDownloadContent(output);
  if (source.schemaVersion !== 6) applyCompactFaqContent(output);
  const faqBlock = output.pages.faq.data.content.find((block) => block.type === "FaqBlock");
  if (!faqBlock || !FaqBlockPropsSchema.safeParse(faqBlock.props).success) {
    throw new Error("The canonical FAQ configuration is invalid");
  }
  return output;
}

/** @deprecated Use migrateExperienceConfigToV6. Kept for compatibility with recovery scripts. */
export function migrateExperienceConfigToV5(input: unknown): ExperienceConfig {
  return migrateExperienceConfigToV6(input);
}

/** @deprecated Use migrateExperienceConfigToV6. Kept for compatibility with recovery scripts. */
export function migrateExperienceConfigToV4(input: unknown): ExperienceConfig {
  return migrateExperienceConfigToV6(input);
}

/** @deprecated Use migrateExperienceConfigToV6. Kept for compatibility with recovery scripts. */
export function migrateExperienceConfigToV3(input: unknown): ExperienceConfig {
  return migrateExperienceConfigToV6(input);
}

/** @deprecated Kept for compatibility with recovery scripts. */
export function migrateExperienceConfigV1ToV2(input: unknown): ExperienceConfig {
  return migrateExperienceConfigToV6(input);
}

function applyDirectDownloadContent(config: ExperienceConfig): void {
  const overview = config.pages.landing.data.content.find((block) => block.type === "OverviewBlock");
  if (overview) {
    const pillars = ExperienceOverviewPillarsSchema.parse(asRecord(overview.props).pillars);
    overview.props = {
      ...asRecord(overview.props),
      pillars: pillars.map((pillar) => pillar.id === "access" ? clone(DEFAULT_EXPERIENCE_OVERVIEW.pillars[2]) : pillar),
    };
  }

  const faqBlock = config.pages.faq.data.content.find((block) => block.type === "FaqBlock");
  const defaultFaqBlock = defaultExperienceConfig.pages.faq.data.content.find((block) => block.type === "FaqBlock");
  if (!faqBlock || !defaultFaqBlock) return;
  const faqProps = asRecord(faqBlock.props);
  const defaultFaqProps = asRecord(defaultFaqBlock.props);
  const replacementIds = new Set([
    "what-is-peas",
    "browse-without-signing-in",
    "how-to-sign-in",
    "full-paper-access",
    "who-can-upload",
  ]);
  const replacements = new Map<string, Record<string, unknown>>(
    FAQ_V5_ITEMS
      .filter((item) => replacementIds.has(item.id))
      .map((item) => [item.id, asRecord(item)]),
  );

  const categories = Array.isArray(faqProps.categories)
    ? (faqProps.categories as unknown[]).map(asRecord)
    : [];
  const retiredRequestItemIds = new Set([
    "outsider-access-request",
    "verify-request-email",
    "approved-link-expiry",
    "approved-view-download",
  ]);
  const preservedCustomRequestCategoryItems = categories
    .filter((category) => category.id === "verified-request-access")
    .flatMap((category) => Array.isArray(category.items) ? (category.items as unknown[]).map(asRecord) : [])
    .filter((item) => !retiredRequestItemIds.has(String(item.id)))
    .map((item) => replacements.has(String(item.id)) ? clone(replacements.get(String(item.id))!) : item);
  const migratedCategories = categories
    .filter((category) => category.id !== "verified-request-access")
    .map((category) => {
      const items = Array.isArray(category.items) ? (category.items as unknown[]).map(asRecord) : [];
      const migratedItems = items
        .filter((item) => !retiredRequestItemIds.has(String(item.id)))
        .map((item) => replacements.has(String(item.id)) ? clone(replacements.get(String(item.id))!) : item);
      if (category.id === "accounts-and-access") {
        const existingIds = new Set(migratedItems.map((item) => String(item.id)));
        for (const item of preservedCustomRequestCategoryItems) {
          if (!existingIds.has(String(item.id))) migratedItems.push(item);
        }
      }
      return {
        ...category,
        items: migratedItems,
      };
    });

  faqBlock.props = FaqBlockPropsSchema.parse({
    ...faqProps,
    description: defaultFaqProps.description,
    categories: migratedCategories,
  });
}

function applyCompactFaqContent(config: ExperienceConfig): void {
  const faqBlock = config.pages.faq.data.content.find((block) => block.type === "FaqBlock");
  const defaultFaqBlock = defaultExperienceConfig.pages.faq.data.content.find((block) => block.type === "FaqBlock");
  if (!faqBlock || !defaultFaqBlock) return;

  const faqProps = asRecord(faqBlock.props);
  const defaultFaqProps = asRecord(defaultFaqBlock.props);
  const defaultCategories = Array.isArray(defaultFaqProps.categories)
    ? (defaultFaqProps.categories as unknown[]).map(asRecord)
    : [];
  const defaultCategoriesById = new Map(defaultCategories.map((category) => [String(category.id), category]));
  const defaultItemsById = new Map<string, Record<string, unknown>>();
  for (const category of defaultCategories) {
    const items = Array.isArray(category.items) ? (category.items as unknown[]).map(asRecord) : [];
    for (const item of items) defaultItemsById.set(String(item.id), item);
  }

  const categories = Array.isArray(faqProps.categories)
    ? (faqProps.categories as unknown[]).map(asRecord)
    : [];
  const occupiedCategoryLabels = new Set(categories.map((category) => normalizeFaqText(String(category.label))));
  const occupiedQuestions = new Set(categories.flatMap((category) => {
    const items = Array.isArray(category.items) ? (category.items as unknown[]).map(asRecord) : [];
    return items.map((item) => normalizeFaqText(String(item.question)));
  }));
  const migratedCategories = categories.map((category) => {
    const categoryId = String(category.id);
    const defaultCategory = defaultCategoriesById.get(categoryId);
    const legacyLabel = FAQ_V5_CATEGORY_LABELS.get(categoryId);
    const currentLabelKey = normalizeFaqText(String(category.label));
    const defaultLabelKey = defaultCategory ? normalizeFaqText(String(defaultCategory.label)) : "";
    const defaultLabelConflicts = defaultLabelKey !== currentLabelKey && occupiedCategoryLabels.has(defaultLabelKey);
    const items = Array.isArray(category.items) ? (category.items as unknown[]).map(asRecord) : [];
    const migratedItems = items.flatMap((item) => {
      const itemId = String(item.id);
      const legacyItem = FAQ_V5_ITEMS_BY_ID.get(itemId);
      const matchesLegacySeed = legacyItem ? faqItemMatches(item, legacyItem) : false;
      if (matchesLegacySeed && FAQ_V6_RETIRED_ITEM_IDS.has(itemId)) return [];
      const defaultItem = defaultItemsById.get(itemId);
      const currentQuestionKey = normalizeFaqText(String(item.question));
      const defaultQuestionKey = defaultItem ? normalizeFaqText(String(defaultItem.question)) : "";
      const defaultQuestionConflicts = defaultQuestionKey !== currentQuestionKey && occupiedQuestions.has(defaultQuestionKey);
      return matchesLegacySeed && defaultItem && !defaultQuestionConflicts ? [clone(defaultItem)] : [item];
    });

    return {
      ...category,
      label: legacyLabel && category.label === legacyLabel && defaultCategory && !defaultLabelConflicts
        ? defaultCategory.label
        : category.label,
      items: migratedItems,
    };
  });

  const migratedProps: Record<string, unknown> = { ...faqProps, categories: migratedCategories };
  for (const field of ["eyebrow", "title", "description"] as const) {
    if (faqProps[field] === FAQ_V5_HEADER[field]) migratedProps[field] = defaultFaqProps[field];
  }
  faqBlock.props = FaqBlockPropsSchema.parse(migratedProps);
}

function faqItemMatches(item: Record<string, unknown>, expected: FaqSeedItem): boolean {
  return item.id === expected.id && item.question === expected.question && item.answer === expected.answer;
}

export type ExperiencePublishIssue = {
  page: ExperiencePageKey;
  block: string;
  field: string;
  message: string;
};

export function getExperiencePublishIssues(config: ExperienceConfig): ExperiencePublishIssue[] {
  const issues: ExperiencePublishIssue[] = [];
  for (const page of EXPERIENCE_EDITABLE_PAGES) {
    for (const block of config.pages[page].data.content) {
      const props = asRecord(block.props);
      const add = (field: string, message: string) => issues.push({ page, block: block.type, field, message });
      if (typeof props.imageUrl === "string" && props.imageUrl.trim() && !String(props.imageAlt ?? "").trim()) {
        add("imageAlt", `${block.type} image requires alternative text.`);
      }
      if (Array.isArray(props.images)) {
        props.images.forEach((item, index) => {
          const image = asRecord(item);
          if (String(image.url ?? "").trim() && !String(image.alt ?? "").trim()) {
            add(`images-${index}-alt`, `${block.type} image ${index + 1} requires alternative text.`);
          }
        });
      }
      if (Array.isArray(props.roles)) {
        props.roles.forEach((item, index) => {
          const role = asRecord(item);
          if (String(role.photo ?? "").trim() && !String(role.photoAlt ?? "").trim()) {
            const roleLabel = String(role.title ?? role.label ?? "").trim() || `role ${index + 1}`;
            add(`roles-${index}-photoAlt`, `${roleLabel} photo requires alternative text.`);
          }
        });
      }
      if (block.type === "FaqBlock") {
        const result = FaqBlockPropsSchema.safeParse(props);
        if (!result.success) {
          for (const issue of result.error.issues) add(issue.path.join("-"), issue.message);
        }
      }
    }
  }
  return issues;
}

export function getExperiencePublishErrors(config: ExperienceConfig): string[] {
  return [...new Set(getExperiencePublishIssues(config).map(({ block, message }) =>
    block === "FaqBlock" ? "FAQ content has missing, duplicate, or invalid plain-text fields." : message
  ))];
}

function migrateBlockProps(type: string, defaults: Record<string, unknown>, source: Record<string, unknown>) {
  const result = clone(defaults);
  for (const field of EDITABLE_STRING_FIELDS[type] ?? []) {
    if (typeof source[field] === "string") result[field] = source[field];
  }

  if (type === "CtaBlock") {
    if (result.title === "Collaborate with the Office of Research & Publications") result.title = defaults.title;
    if (result.body === "Have a research inquiry, an idea for a publication, or a question about our work? We'd love to hear from you.") {
      result.body = defaults.body;
    }
  }

  if (type === "HeroBlock" && Array.isArray(source.images)) {
    const fallback = Array.isArray(defaults.images) ? defaults.images.map(asRecord) : [];
    const sourceImages = source.images;
    const defaultSlots = fallback.map((defaultItem, index) => {
      const image = asRecord(sourceImages[index]);
      const url = approvedImageUrl(image.url, String(defaultItem.url ?? ""));
      const position = url === image.url ? PhotoPositionSchema.safeParse(image.position).data : undefined;
      return {
        url,
        alt: typeof image.alt === "string" ? image.alt.slice(0, 255) : String(defaultItem.alt ?? ""),
        ...(position ? { position } : {}),
      };
    });
    const additionalSlots = sourceImages.slice(fallback.length, EXPERIENCE_HERO_IMAGE_LIMIT).flatMap((item) => {
      const image = asRecord(item);
      const url = approvedImageUrl(image.url, "");
      const position = PhotoPositionSchema.safeParse(image.position).data;
      return url ? [{ url, alt: boundedOptionalString(image.alt, "", 255), ...(position ? { position } : {}) }] : [];
    });
    result.images = [...defaultSlots, ...additionalSlots];
  }

  if (type === "QuickLinksBlock" && Array.isArray(source.links) && Array.isArray(defaults.links)) {
    const sourceLinks = source.links;
    result.links = defaults.links.map((defaultItem, index) => {
      const locked = asRecord(defaultItem);
      const incoming = asRecord(sourceLinks[index]);
      return {
        ...locked,
        label: typeof incoming.label === "string" ? incoming.label.slice(0, 120) : locked.label,
        description: typeof incoming.description === "string" ? incoming.description.slice(0, 300) : locked.description,
      };
    });
  }

  if (type === "OverviewBlock" && Array.isArray(defaults.pillars)) {
    const sourcePillars = Array.isArray(source.pillars) ? source.pillars.map(asRecord) : [];
    if (typeof result.summary === "string" && PREVIOUS_OVERVIEW_SUMMARIES.includes(result.summary.trim())) {
      result.summary = defaults.summary;
    }
    result.pillars = DEFAULT_EXPERIENCE_OVERVIEW.pillars.map((locked) => {
      const incoming = sourcePillars.find((pillar) => pillar.id === locked.id) ?? {};
      const description = boundedRequiredString(incoming.description, locked.description, 320);
      return {
        ...locked,
        description: PREVIOUS_OVERVIEW_DESCRIPTIONS[locked.id].includes(description) ? locked.description : description,
      };
    });
    result.ctaLabel = defaults.ctaLabel;
    result.ctaHref = defaults.ctaHref;
    result.visualStyle = defaults.visualStyle;
  }

  if (type === "ImageFeatureBlock" && defaults.id === "org-chart" && Array.isArray(defaults.roles)) {
    const storedRoles = Array.isArray(source.roles) ? source.roles.map(asRecord) : [];
    // Refresh the roster in saved charts that still use the former seven-role structure.
    const sourceRoles = storedRoles.some((role) => role.id === "associate-assistant") ? [] : storedRoles;
    result.roles = ExperienceOrganizationRolesSchema.parse(defaults.roles.map((defaultItem) => {
      const locked = asRecord(defaultItem);
      const incoming = sourceRoles.find((role) => role.id === locked.id) ?? {};
      const title = boundedRequiredString(incoming.title, String(locked.title ?? ""), 160);
      const label = boundedRequiredString(incoming.label, String(locked.label ?? ""), 120);
      const isEditor = locked.id === "editorial-in-chief";
      const photo = approvedOptionalImageUrl(incoming.photo, String(locked.photo ?? ""));
      const photoPosition = photo && typeof incoming.photo === "string" && photo === incoming.photo.trim()
        ? ExperienceOrganizationPhotoPositionSchema.safeParse(incoming.photoPosition).data
        : undefined;
      return {
        id: locked.id,
        title: isEditor && title === "Editorial-in-Chief" ? locked.title : title,
        label: isEditor && label === "Editorial-in-Chief" ? locked.label : label,
        caption: boundedRequiredString(incoming.caption, String(locked.caption ?? ""), 120),
        name: boundedOptionalString(incoming.name, String(locked.name ?? ""), 160),
        photo,
        photoAlt: boundedOptionalString(incoming.photoAlt, String(locked.photoAlt ?? ""), 255),
        ...(photoPosition ? { photoPosition } : {}),
        group: locked.group,
      };
    }));
  }

  if (type === "FaqBlock") {
    const requiredFields = ["eyebrow", "title", "description", "categories", "contactTitle", "contactBody", "contactLabel"];
    const missingField = requiredFields.find((field) => !(field in source));
    if (missingField) throw new Error(`FAQ content is missing required field: ${missingField}`);
    const candidate = {
      ...asRecord(defaults),
      ...source,
      id: "faq-content",
      contactHref: "/contact.html",
    };
    const parsed = FaqBlockPropsSchema.safeParse(candidate);
    if (!parsed.success) throw new Error("FAQ content contains invalid, duplicate, or non-plain-text fields");
    for (const category of parsed.data.categories) {
      for (const item of category.items) {
        const replacement = [FAQ_ACCOUNT_ANSWER, FAQ_SUBMISSION_ANSWER].find(
          (entry) => entry.id === item.id && entry.previous === item.answer,
        );
        if (replacement) item.answer = replacement.current;
      }
    }
    return parsed.data;
  }

  for (const field of ["imageUrl", "backgroundImageUrl", "graphicLogoUrl", "logoUrl"]) {
    if (field in result && typeof source[field] === "string") {
      result[field] = approvedImageUrl(source[field], String(defaults[field] ?? ""));
    }
  }
  return result;
}

function boundedRequiredString(value: unknown, fallback: string, maxLength: number) {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, maxLength) || fallback;
}

function boundedOptionalString(value: unknown, fallback: string, maxLength: number) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : fallback;
}

function approvedOptionalImageUrl(value: unknown, fallback: string) {
  if (typeof value !== "string") return fallback;
  if (!value.trim()) return "";
  return approvedImageUrl(value, fallback);
}

function approvedImageUrl(value: unknown, fallback: string) {
  if (typeof value !== "string") return fallback;
  const url = value.trim();
  return isApprovedImageUrl(url) ? url : fallback;
}

function isApprovedImageUrl(url: string) {
  const supportedRaster = /\.(?:jpe?g|png|webp)(?:\?.*)?$/i.test(url);
  return supportedRaster && (url.startsWith("/Components/images/") || url.startsWith("/storage/site-branding/"));
}

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : {};
}

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)); }
