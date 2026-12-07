import type { PublicationDatePrecision } from "../../../../shared/imports";
import type { DocumentCategory } from "../constants/categories";

export interface ApiAuthor {
  id?: number | string;
  full_name?: string;
  name?: string;
}

/** Exact public document-attribution contract. */
export interface PublicAuthorReference {
  id: string;
  full_name: string;
}

/** Safe public author-search result; never add directory-only fields here. */
export interface PublicAuthorSearchResult extends PublicAuthorReference {
  department: string | null;
  affiliation: string | null;
  profile_picture: string | null;
  worksCount: number;
}

/** Exact administrative author-directory wire record from /api/authors/all. */
export interface AdminAuthorRecord extends PublicAuthorReference {
  spud_id: string;
  department: string;
  affiliation: string;
  email: string;
  bio: string;
  degree_program?: string;
  profilePicUrl: string;
  createdSource: string;
  profileComplete: boolean;
  worksCount: number;
  newsPostsCount: number;
}

export interface AdminDocumentAuthorRecord extends PublicAuthorReference {
  spud_id: string | null;
  affiliation: string | null;
  department: string | null;
  email: string | null;
  orcid_id: string | null;
  biography: string | null;
  profile_picture: string | null;
  created_source: string | null;
  author_order: number;
}

export interface AdminAuthorsResponse {
  count: number;
  authors: AdminAuthorRecord[];
}

export interface AdminDocumentAuthorsResponse {
  document_id: string;
  authors_count: number;
  authors: AdminDocumentAuthorRecord[];
}

export interface PublicAuthorWork {
  id: number;
  publicId?: string;
  title: string;
  year: string;
  category: string;
  researchAgenda: string;
  researchAgendas: Array<Record<string, unknown>>;
  keywords: Array<Record<string, unknown>>;
  url: string;
}

export interface PublicAuthorWorksResponse {
  authorId: string;
  works_count: number;
  worksCount: number;
  works: PublicAuthorWork[];
}

export interface ApiTopic {
  id?: number | string;
  name?: string;
}

export interface ClassificationTerm {
  id: number;
  name: string;
  code?: string;
  status?: "pending" | "approved" | "retired";
  primary?: boolean;
  is_active?: boolean;
}

export interface DocumentClassification {
  researchAgendas: ClassificationTerm[];
  topics: ClassificationTerm[];
  keywords: ClassificationTerm[];
  complete: boolean;
  source: "document" | "aggregated_children";
}

export interface DocumentRecord {
  parentIssue?: { id: string; label: string } | null;
  id: number;
  publicId?: string;
  title: string;
  description: string;
  searchExcerpt?: string;
  category: DocumentCategory;
  rawCategory: string;
  publicationDate: string | null;
  datePrecision?: PublicationDatePrecision;
  authors: ApiAuthor[];
  authorsText: string;
  issueAuthorNames?: string[];
  topics: ApiTopic[];
  classification?: DocumentClassification;
  isCompiled: boolean;
  childCount: number;
  volume?: string;
  issue?: string;
  startYear?: number;
  endYear?: number;
  reviewStatus: "pending_review" | "approved" | "rejected";
  isPublic?: boolean;
  raw: Record<string, unknown>;
}

export interface CategoryCount {
  name: DocumentCategory;
  label: string;
  count: number;
}

export interface DocumentFilterState {
  page: number;
  size: number;
  sort: "latest" | "earliest";
  category: DocumentCategory;
  status: "all" | "approved" | "pending_review" | "rejected";
  search: string;
}

export interface PaginationState {
  totalCount: number;
  totalPages: number;
  currentPage: number;
}

export interface DocumentsPageResult extends PaginationState {
  paperCount?: number;
  issueCount?: number;
  keywordName?: string;
  spellingSuggestion?: string;
  documents: DocumentRecord[];
}

export interface ArchiveRequest {
  id: number;
  isCompiled?: boolean;
  archiveChildren?: boolean;
}

export interface UploadSingleDocumentPayload {
  title: string;
  category: "THESIS" | "DISSERTATION";
  publication_date: string;
  author_ids?: Array<number | string>;
  research_agenda_ids?: Array<number | string>;
  file?: File;
}

export interface UploadCompiledDocumentPayload {
  title?: string;
  category: "CONFLUENCE" | "SYNERGY";
  volume: string;
  issue?: string;
  start_year: number;
  end_year: number;
  cover_file_path?: string;
  cover_page_count?: number;
  front_cover_page?: number;
  back_cover_page?: number;
  children?: UploadSingleDocumentPayload[];
}

export interface ArchivedDocumentRecord extends DocumentRecord {
  deletedAt: string | null;
  sourceTable: string;
}

export interface ArchivedDocumentsPageResult extends PaginationState {
  documents: ArchivedDocumentRecord[];
  categories: CategoryCount[];
}

export interface AuthorRecord {
  id: number | string;
  fullName: string;
  spudId?: string | null;
  affiliation?: string | null;
  department?: string | null;
  email?: string | null;
  orcidId?: string | null;
  profilePicture?: string | null;
  biography?: string | null;
  degreeProgram?: string | null;
  createdSource?: "document_upload" | "author_directory" | string | null;
  profileComplete?: boolean;
  worksCount: number;
  newsPostsCount?: number;
  raw: Record<string, unknown>;
}

export interface DepartmentReference {
  id: number;
  name: string;
  code: string;
  authorCount: number;
  documentCount: number;
  userCount: number;
}

export interface AffiliationReference {
  id: number;
  name: string;
  authorCount: number;
}

export interface AuthorReferenceData {
  departments: DepartmentReference[];
  affiliations: AffiliationReference[];
}

export interface AuthorWorkRecord {
  id: number;
  href: string;
  title: string;
  category?: string | null;
  publicationDate?: string | null;
  raw: Record<string, unknown>;
}

export interface DashboardStats {
  totalWorks: number;
  totalVisits: number;
  guestVisits: number;
  userVisits: number;
  totalAuthors: number;
  raw: Record<string, unknown>;
}

export interface ReportStats {
  meta: {
    dataVersion?: number;
    generatedAt: string;
    timezone: string;
    range: { key: string; label: string; startInclusive: string | null; endExclusive: string; bucket: string };
    activityCoverageStartedAt: string | null;
    trafficV3StartedAt: string | null;
    coverage?: {
      repository: ActivityCoverage;
      pageViews: ActivityCoverage;
      siteVisits: ActivityCoverage;
      home: ActivityCoverage;
      authors: ActivityCoverage;
    };
  };
  inventory: {
    catalogEntries: number;
    storedDocuments: number;
    archivedCatalogEntries: number;
    archivedDocuments: number;
    authorRecords: number;
    publishedAuthors: number;
  };
  workflow: { pendingUploads: number };
  activity: {
    sitePageViews: { total: number; guest: number; registered: number };
    siteVisits: { total: number; guest: number; registered: number };
    homePageViews: { total: number; guest: number; registered: number };
    uploadedEntries: number;
    repositoryViews: number;
    repositoryDownloads: number;
    guestRepositoryViews: number;
    registeredRepositoryViews: number;
    authorProfileViews: number;
    topicWorkViews: number;
    guestViews: number;
    registeredViews: number;
    activeRegisteredUsers: number;
    homeVisits: { total: number; guest: number; registered: number };
    activeRegisteredReaders: number;
  };
  series: {
    uploads: Array<{ bucket: string; count: number }>;
    repositoryActivity: Array<{ bucket: string; views: number; downloads: number }>;
    homeVisits: Array<{ bucket: string; guest: number; registered: number; total: number }>;
    siteTraffic: Array<{ bucket: string; pageViews: number; visits: number; guestPageViews: number; registeredPageViews: number; guestVisits: number; registeredVisits: number }>;
  };
  rankings: {
    mostViewedEntries: Array<{ id: number; recordType: string; title: string; category: string; views: number; downloads: number; href?: string }>;
    mostDownloadedEntries: Array<{ id: number; recordType: string; title: string; category: string; views: number; downloads: number; href?: string }>;
    mostVisitedAuthors: Array<{ id: string; name: string; visits: number; profilePicture: string | null; href?: string }>;
    mostViewedAuthors: Array<{ id: string; name: string; views: number; visits: number; profilePicture: string | null; href?: string }>;
    trendingTopics: Array<{ id: number; name: string; views: number; workViews: number; entryCount: number; href?: string }>;
  };
  distributions: { documentTypes: Array<{ label: string; count: number }> };
  registeredReaderSummary: { activeUsers: number; views: number; downloads: number; averageInteractionsPerActiveUser: number };
  metricDefinitions: Record<string, string>;
  // Compatibility aliases used by existing admin components during migration.
  activeDocuments: number;
  archivedDocuments: number;
  totalDocuments: number;
  catalogEntries: number;
  archivedCatalogEntries: number;
  totalCatalogEntries: number;
  storedDocuments: number;
  authorRecords: number;
  documentTypes: Array<{ documentType: string; count: number }>;
  timeRange: string;
  raw: Record<string, unknown>;
}

export interface ActivityCoverage {
  startedAt: string | null;
  hourlyStartedAt: string | null;
  precision: "hourly" | "daily" | "mixed";
  isCompleteForSelectedRange: boolean;
  warning: string | null;
}

export interface SystemLogRecord {
  id?: number;
  logType?: string;
  userId?: string | null;
  username?: string | null;
  action?: string | null;
  status?: string | null;
  details?: unknown;
  ipAddress?: string | null;
  relatedId?: string | null;
  timestamp?: string | null;
  formattedTimestamp?: string | null;
  raw: Record<string, unknown>;
}

export interface UserLibraryRecord {
  id: number;
  title: string;
  category?: string | null;
  raw: Record<string, unknown>;
}

export interface UserHistoryRecord {
  id?: number;
  documentId?: number;
  action?: string;
  title?: string;
  createdAt?: string | null;
  raw: Record<string, unknown>;
}

export interface PublicDocumentRecord extends DocumentRecord {
  isPublic?: boolean;
  filePath?: string | null;
}
