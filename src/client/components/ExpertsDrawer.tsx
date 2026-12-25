import { ModalClose } from "./ModalHeader";
import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpCircle,
  BookOpen,
  BookmarkPlus,
  Compass,
  Database,
  ExternalLink,
  FileText,
  Globe,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Store,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type {
  ExpertBuildProgress,
  ExpertCategory,
  ExpertCharacterId,
  ExpertDetail,
  ExpertSummary,
  Project,
  StarterExpertTemplate,
} from "@shared/types";
import { api } from "../lib/api";
import { CustomSelect, type CustomSelectOption } from "./CustomSelect";
import {
  EXPERT_CHARACTERS,
  EXPERT_COLOR_SWATCHES,
  ExpertCharacter,
  resolveExpertCharacter,
} from "./ExpertCharacter";
import { ToggleSwitch } from "./ToggleSwitch";

interface ConfirmRequest {
  title: string;
  body: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => Promise<void> | void;
}

interface ExpertsDrawerProps {
  open: boolean;
  embedded?: boolean;
  project: Project | null;
  experts: ExpertSummary[];
  starters: StarterExpertTemplate[];
  buildProgress: ExpertBuildProgress | null;
  models?: Array<{ value: string; name: string }>;
  thoughtLevels?: Array<{ value: string; name: string }>;
  onClose: () => void;
  onExpertsChanged: () => void;
  onToggleStoreInRepo: (nextVal: boolean) => Promise<void>;
  onRequestConfirm: (req: ConfirmRequest) => void;
}

type DrawerView = "list" | "detail" | "build" | "library";

const CATEGORY_OPTIONS: CustomSelectOption[] = [
  { value: "web", label: "Web", dotColor: "#3B82F6" },
  { value: "mobile", label: "Mobile", dotColor: "#10B981" },
  { value: "desktop", label: "Desktop", dotColor: "#8B5CF6" },
  { value: "backend", label: "Backend & Data", dotColor: "#06B6D4" },
  { value: "design", label: "UI/UX & Design", dotColor: "#EC4899" },
  { value: "security", label: "Security & Privacy", dotColor: "#EF4444" },
  { value: "qa", label: "Testing & QA", dotColor: "#F59E0B" },
  { value: "devops", label: "DevOps & Cloud", dotColor: "#0EA5E9" },
  { value: "performance", label: "Performance", dotColor: "#F97316" },
  { value: "ai", label: "AI & Agents", dotColor: "#A855F7" },
  { value: "growth", label: "SEO & Growth", dotColor: "#22C55E" },
  { value: "product", label: "Product & Billing", dotColor: "#14B8A6" },
  { value: "general", label: "General", dotColor: "#94A3B8" },
];

type StoreFilterKey = "all" | "engineering" | "quality_sec" | "infra_ai" | "design_growth";

const STORE_FILTER_TABS: Array<{
  key: StoreFilterKey;
  label: string;
  categories?: ExpertCategory[];
}> = [
  { key: "all", label: "All" },
  { key: "engineering", label: "Apps & API", categories: ["web", "mobile", "desktop", "backend"] },
  { key: "quality_sec", label: "QA & Sec", categories: ["qa", "security", "performance"] },
  { key: "infra_ai", label: "Ops & AI", categories: ["devops", "ai"] },
  { key: "design_growth", label: "Design & Biz", categories: ["design", "product", "growth"] },
];

const NEW_STORE_SLUGS = new Set([
  "release-deploy",
  "systematic-debugging",
  "devops-infra",
  "performance-engineering",
  "ai-agent-engineering",
  "seo-growth",
  "payments-billing",
  "x-growth",
]);

function getUtf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.round(bytes / 1024)} KB`;
}

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export const ExpertsDrawer: React.FC<ExpertsDrawerProps> = ({
  open,
  embedded = false,
  project,
  experts,
  starters,
  buildProgress,
  models = [],
  thoughtLevels = [],
  onClose,
  onExpertsChanged,
  onToggleStoreInRepo,
  onRequestConfirm,
}) => {
  const [view, setView] = useState<DrawerView>("list");
  const [selected, setSelected] = useState<ExpertDetail | null>(null);
  const [detailTab, setDetailTab] = useState<"playbook" | "references" | "memory" | "triggers">(
    "playbook"
  );
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Scoped detail drafts so saving one tab never overwrites external updates to another
  const [nameDraft, setNameDraft] = useState("");
  const [fieldDraft, setFieldDraft] = useState("");
  const [categoryDraft, setCategoryDraft] = useState<ExpertCategory>("general");
  const [colorDraft, setColorDraft] = useState("#6366F1");
  const [avatarDraft, setAvatarDraft] = useState<ExpertCharacterId>("astro");
  const [playbookDraft, setPlaybookDraft] = useState("");
  const [memoryDraft, setMemoryDraft] = useState("");
  const [quickNote, setQuickNote] = useState("");
  const [triggersDraft, setTriggersDraft] = useState("");
  const [summaryDraft, setSummaryDraft] = useState("");
  const [autoConsultDraft, setAutoConsultDraft] = useState(true);
  const [preferredModelDraft, setPreferredModelDraft] = useState("");
  const [preferredThoughtLevelDraft, setPreferredThoughtLevelDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const backdropMouseDownRef = useRef(false);

  // Knowledge pack FTS5 search
  const [searchQuery, setSearchQuery] = useState("");
  const [searchingKnowledge, setSearchingKnowledge] = useState(false);
  const [searchResults, setSearchResults] = useState<
    Array<{
      id: number;
      expertSlug: string;
      sourceKind: string;
      fileName: string;
      title: string;
      excerpt: string;
    }>
  >([]);

  const [docUrl, setDocUrl] = useState("");
  const [addingUrl, setAddingUrl] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [refreshingDocs, setRefreshingDocs] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [readingRef, setReadingRef] = useState<{
    fileName: string;
    title: string;
    sourceUrl: string | null;
    body: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [buildField, setBuildField] = useState("");
  const [buildName, setBuildName] = useState("");
  const [buildCategory, setBuildCategory] = useState<ExpertCategory>("general");
  const [buildSeedUrls, setBuildSeedUrls] = useState("");
  const [buildNotes, setBuildNotes] = useState("");
  const [buildFetchWeb, setBuildFetchWeb] = useState(true);
  const [buildingProjectId, setBuildingProjectId] = useState<string | null>(null);
  const building = buildingProjectId === (project?.id ?? null);

  const [globalExperts, setGlobalExperts] = useState<ExpertSummary[]>([]);
  const [storeQuery, setStoreQuery] = useState("");
  const [storeFilter, setStoreFilter] = useState<StoreFilterKey>("all");
  const [upgradingSlug, setUpgradingSlug] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activeProjectIdRef = useRef<string | null>(project?.id ?? null);
  activeProjectIdRef.current = project?.id ?? null;

  // Reset ALL project-scoped view/detail state whenever active project changes (prevents cross-project writes)
  useEffect(() => {
    setView("list");
    setSelected(null);
    setReadingRef(null);
    setSearchQuery("");
    setSearchResults([]);
    setError(null);
    setNotice(null);
    setQuickNote("");
    setBuildField("");
    setBuildName("");
    setBuildSeedUrls("");
    setBuildNotes("");
  }, [project?.id]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
  }, [open]);

  useEffect(() => {
    if (view === "library") {
      void api.listGlobalExperts().then(setGlobalExperts).catch(() => undefined);
    }
  }, [view]);

  // Debounced live SQLite FTS5 knowledge search
  useEffect(() => {
    if (!project || view !== "list") return;
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearchingKnowledge(false);
      return;
    }
    let active = true;
    setSearchingKnowledge(true);
    const timer = setTimeout(() => {
      void api
        .searchExpertKnowledge(project.id, q)
        .then((hits) => {
          if (active) setSearchResults(hits.slice(0, 8));
        })
        .catch(() => {
          if (active) setSearchResults([]);
        })
        .finally(() => {
          if (active) setSearchingKnowledge(false);
        });
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [searchQuery, project?.id, view]);

  const playbookDirty = Boolean(selected && playbookDraft !== selected.playbook);
  const memoryDirty = Boolean(selected && memoryDraft !== selected.memory);
  const settingsDirty = Boolean(
    selected &&
      (nameDraft !== selected.name ||
        fieldDraft !== selected.field ||
        summaryDraft !== selected.summary ||
        categoryDraft !== selected.category ||
        colorDraft !== selected.color ||
        avatarDraft !== resolveExpertCharacter(selected) ||
        triggersDraft !== selected.triggers.join(", ") ||
        autoConsultDraft !== selected.autoConsult ||
        preferredModelDraft !== (selected.preferredModel ?? "") ||
        preferredThoughtLevelDraft !== (selected.preferredThoughtLevel ?? ""))
  );
  const hasUnsavedChanges = playbookDirty || memoryDirty || settingsDirty;

  // Cmd/Ctrl+S saves active detail tab using a ref so listener stays stable and never reads stale drafts
  const saveShortcutHandlerRef = useRef<() => void>(() => {});
  const handleRequestCloseRef = useRef<() => void>(() => {});
  saveShortcutHandlerRef.current = () => {
    if (detailTab === "playbook" && playbookDirty) {
      void handleSaveSection("playbook");
    } else if (detailTab === "memory" && memoryDirty) {
      void handleSaveSection("memory");
    } else if (detailTab === "triggers" && settingsDirty) {
      void handleSaveSection("triggers");
    }
  };
  useEffect(() => {
    if (!open || view !== "detail" || !selected) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveShortcutHandlerRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, view, selected?.slug]);

  useEffect(() => {
    if (!open || embedded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Yield if an open CustomSelect listbox or higher-priority dialog is stacked above
      if (document.querySelector('[role="listbox"]')) return;
      if (document.querySelectorAll('[role="dialog"][aria-modal="true"]').length > 1) return;
      e.preventDefault();
      e.stopPropagation();
      handleRequestCloseRef.current();
    };
    const onRequestClose = () => {
      handleRequestCloseRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("bldy:request-close-experts", onRequestClose);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("bldy:request-close-experts", onRequestClose);
    };
  }, [open, embedded]);

  if (!open || !project) return null;

  const projectBuildProgress =
    buildProgress && buildProgress.projectId === project.id ? buildProgress : null;

  const populateDrafts = (detail: ExpertDetail) => {
    setSelected(detail);
    setNameDraft(detail.name);
    setFieldDraft(detail.field);
    setCategoryDraft(detail.category);
    setColorDraft(detail.color);
    setAvatarDraft(resolveExpertCharacter(detail));
    setPlaybookDraft(detail.playbook);
    setMemoryDraft(detail.memory);
    setTriggersDraft(detail.triggers.join(", "));
    setSummaryDraft(detail.summary);
    setAutoConsultDraft(detail.autoConsult);
    setPreferredModelDraft(detail.preferredModel ?? "");
    setPreferredThoughtLevelDraft(detail.preferredThoughtLevel ?? "");
  };

  const confirmDiscardIfDirty = (action: () => void) => {
    if (view === "detail" && hasUnsavedChanges) {
      onRequestConfirm({
        title: "Discard unsaved expert edits?",
        body: "You have unsaved changes to this expert's playbook, memory, or settings. Press Cmd+S to save before leaving, or discard them now.",
        confirmLabel: "Discard changes",
        destructive: true,
        onConfirm: action,
      });
      return;
    }
    action();
  };

  const handleRequestClose = () => {
    confirmDiscardIfDirty(() => {
      if (selected) populateDrafts(selected);
      setView("list");
      setReadingRef(null);
      setError(null);
      setNotice(null);
      onClose();
    });
  };
  handleRequestCloseRef.current = handleRequestClose;

  const openExpertDetail = async (
    slug: string,
    initialTab: "playbook" | "references" | "memory" | "triggers" = "playbook"
  ) => {
    setLoadingDetail(true);
    setError(null);
    setNotice(null);
    setReadingRef(null);
    try {
      const detail = await api.getProjectExpert(project.id, slug);
      populateDrafts(detail);
      setDetailTab(initialTab);
      setView("detail");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleToggleAutoConsult = async (ex: ExpertSummary, nextVal: boolean) => {
    try {
      await api.saveProjectExpert(project.id, {
        slug: ex.slug,
        name: ex.name,
        field: ex.field,
        summary: ex.summary,
        autoConsult: nextVal,
      });
      onExpertsChanged();
      if (selected && selected.slug === ex.slug) {
        setSelected({ ...selected, autoConsult: nextVal });
        setAutoConsultDraft(nextVal);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveSection = async (section: "playbook" | "memory" | "triggers") => {
    if (!selected || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload: Parameters<typeof api.saveProjectExpert>[1] = {
        slug: selected.slug,
        name: section === "triggers" ? nameDraft.trim() || selected.name : selected.name,
        field: section === "triggers" ? fieldDraft.trim() || selected.field : selected.field,
        summary: section === "triggers" ? summaryDraft : selected.summary,
        category: section === "triggers" ? categoryDraft : selected.category,
        color: section === "triggers" ? colorDraft : selected.color,
        avatar: section === "triggers" ? avatarDraft : selected.avatar,
        autoConsult: section === "triggers" ? autoConsultDraft : selected.autoConsult,
        preferredModel:
          section === "triggers"
            ? preferredModelDraft.trim() || null
            : (selected.preferredModel ?? null),
        preferredThoughtLevel:
          section === "triggers"
            ? preferredThoughtLevelDraft.trim() || null
            : (selected.preferredThoughtLevel ?? null),
        ...(section === "playbook" ? { playbook: playbookDraft } : {}),
        ...(section === "memory" ? { memory: memoryDraft } : {}),
        ...(section === "triggers"
          ? {
              triggers: triggersDraft
                .split(",")
                .map((t) => t.trim())
                .filter(Boolean),
            }
          : {}),
      };
      const updated = await api.saveProjectExpert(project.id, payload);
      // Preserve unsaved edits in OTHER tabs while refreshing saved tab cleanly
      setSelected(updated);
      if (section === "playbook") setPlaybookDraft(updated.playbook);
      if (section === "memory") setMemoryDraft(updated.memory);
      if (section === "triggers") {
        setNameDraft(updated.name);
        setFieldDraft(updated.field);
        setCategoryDraft(updated.category);
        setColorDraft(updated.color);
        setAvatarDraft(resolveExpertCharacter(updated));
        setSummaryDraft(updated.summary);
        setTriggersDraft(updated.triggers.join(", "));
        setAutoConsultDraft(updated.autoConsult);
        setPreferredModelDraft(updated.preferredModel ?? "");
        setPreferredThoughtLevelDraft(updated.preferredThoughtLevel ?? "");
      }
      onExpertsChanged();
      setNotice("Saved and re-indexed into local search.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleAppendQuickNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !quickNote.trim()) return;
    setSaving(true);
    setError(null);
    try {
      // Save any unsaved memory edits first so appending a quick note never discards local edits
      if (memoryDirty) {
        await api.saveProjectExpert(project.id, {
          slug: selected.slug,
          name: selected.name,
          field: selected.field,
          summary: selected.summary,
          memory: memoryDraft,
        });
      }
      const updated = await api.appendExpertMemory(project.id, selected.slug, quickNote.trim());
      setSelected(updated);
      setMemoryDraft(updated.memory);
      setQuickNote("");
      onExpertsChanged();
      setNotice("Added memory note and re-indexed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleClearMemory = () => {
    if (!selected) return;
    const targetProjectId = project.id;
    const slug = selected.slug;
    const name = selected.name;
    onRequestConfirm({
      title: `Clear memory for ${name}?`,
      body: "This resets project-specific notes for this expert back to an empty template.",
      confirmLabel: "Clear memory",
      destructive: true,
      onConfirm: async () => {
        try {
          const updated = await api.clearExpertMemory(targetProjectId, slug);
          if (activeProjectIdRef.current !== targetProjectId) return;
          setSelected(updated);
          setMemoryDraft(updated.memory);
          onExpertsChanged();
          setNotice("Memory cleared.");
        } catch (err) {
          if (activeProjectIdRef.current === targetProjectId) {
            setError(err instanceof Error ? err.message : String(err));
          }
        }
      },
    });
  };

  const handleAddUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !docUrl.trim()) return;
    setAddingUrl(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.addReferenceUrl(project.id, selected.slug, docUrl.trim());
      setSelected(updated);
      setDocUrl("");
      onExpertsChanged();
      setNotice("Fetched page, saved Markdown snapshot, and indexed chunks.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAddingUrl(false);
    }
  };

  const handleUploadFiles = async (files: FileList | File[]) => {
    if (!selected || files.length === 0) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.uploadReferences(project.id, selected.slug, files);
      setSelected(res.expert);
      onExpertsChanged();
      if (res.errors.length > 0) {
        setError(res.errors.join("; "));
      } else {
        setNotice(`Added ${files.length} document${files.length === 1 ? "" : "s"} to knowledge pack.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const handleRefreshDocs = async () => {
    if (!selected) return;
    setRefreshingDocs(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.refreshExpertWebDocs(project.id, selected.slug);
      setSelected(res.expert);
      onExpertsChanged();
      setNotice(
        `Refreshed ${res.refreshed} web doc${res.refreshed === 1 ? "" : "s"}${
          res.failed.length > 0 ? ` (${res.failed.length} skipped)` : ""
        }.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshingDocs(false);
    }
  };

  const handleReadReference = async (fileName: string) => {
    if (!selected) return;
    try {
      const res = await api.readReference(project.id, selected.slug, fileName);
      setReadingRef({
        fileName,
        title: res.meta.title,
        sourceUrl: res.meta.sourceUrl,
        body: res.body,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteReference = (fileName: string, title?: string) => {
    if (!selected) return;
    const targetProjectId = project.id;
    const slug = selected.slug;
    onRequestConfirm({
      title: `Remove "${title || fileName}"?`,
      body: "This deletes the local reference snapshot and removes its indexed chunks from this expert.",
      confirmLabel: "Remove doc",
      destructive: true,
      onConfirm: async () => {
        try {
          const updated = await api.deleteReference(targetProjectId, slug, fileName);
          if (activeProjectIdRef.current !== targetProjectId) return;
          setSelected(updated);
          if (readingRef?.fileName === fileName) setReadingRef(null);
          onExpertsChanged();
        } catch (err) {
          if (activeProjectIdRef.current === targetProjectId) {
            setError(err instanceof Error ? err.message : String(err));
          }
        }
      },
    });
  };

  const handleBuildExpert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!buildField.trim()) return;
    const targetProjectId = project.id;
    setBuildingProjectId(targetProjectId);
    setError(null);
    setNotice(null);
    try {
      const created = await api.buildWebExpert(targetProjectId, {
        field: buildField.trim(),
        name: buildName.trim() || undefined,
        category: buildCategory,
        seedUrls: buildSeedUrls
          .split(/[\n,]/)
          .map((s) => s.trim())
          .filter(Boolean),
        notes: buildNotes.trim() || undefined,
        fetchWebDocs: buildFetchWeb,
      });
      onExpertsChanged();
      if (activeProjectIdRef.current !== targetProjectId) return;
      setBuildField("");
      setBuildName("");
      setBuildSeedUrls("");
      setBuildNotes("");
      populateDrafts(created);
      setDetailTab("playbook");
      setView("detail");
    } catch (err) {
      if (activeProjectIdRef.current === targetProjectId) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setBuildingProjectId((cur) => (cur === targetProjectId ? null : cur));
    }
  };

  const handleCreateBlankExpert = async () => {
    const field = buildField.trim();
    if (!field || building) return;
    const targetProjectId = project.id;
    setBuildingProjectId(targetProjectId);
    setError(null);
    try {
      const name = buildName.trim() || field;
      const created = await api.saveProjectExpert(targetProjectId, {
        name,
        field,
        summary: buildNotes.trim() || `Specialist in ${field}.`,
        category: buildCategory,
        autoConsult: true,
      });
      onExpertsChanged();
      if (activeProjectIdRef.current !== targetProjectId) return;
      setBuildField("");
      setBuildName("");
      setBuildSeedUrls("");
      setBuildNotes("");
      populateDrafts(created);
      setDetailTab("playbook");
      setView("detail");
      setNotice("Created blank expert offline. Edit its playbook or drop reference files anytime.");
    } catch (err) {
      if (activeProjectIdRef.current === targetProjectId) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setBuildingProjectId((cur) => (cur === targetProjectId ? null : cur));
    }
  };

  const handleReindexAll = async () => {
    setReindexing(true);
    setError(null);
    try {
      await api.reindexProjectExperts(project.id);
      onExpertsChanged();
      setNotice("Re-indexed all project expert playbooks, references, and memories.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setReindexing(false);
    }
  };

  const activeBySlug = new Map(experts.map((e) => [e.slug, e]));
  const activeSlugs = new Set(experts.map((e) => e.slug));
  const teamManager = experts.find((e) => e.role === "manager") ?? null;
  const teamSpecialists = experts.filter((e) => e.role !== "manager");

  const starterByteMap = new Map(
    starters.map((tpl) => [tpl.slug, getUtf8ByteLength(tpl.playbook)])
  );
  const outdatedStarterSlugs = experts
    .filter((ex) => {
      if (ex.role === "manager") return false;
      const latestBytes = starterByteMap.get(ex.slug);
      return latestBytes !== undefined && ex.playbookBytes < latestBytes - 100;
    })
    .map((ex) => ex.slug);
  const outdatedStarterSet = new Set(outdatedStarterSlugs);

  const runUpgradeStarters = async (slugs?: string[]) => {
    const targetProjectId = project.id;
    const key = slugs && slugs.length === 1 ? slugs[0] : "__all__";
    if (upgradingSlug) return;
    setUpgradingSlug(key);
    setError(null);
    setNotice(null);
    try {
      const res = await api.upgradeStarterExperts(targetProjectId, slugs);
      onExpertsChanged();
      if (activeProjectIdRef.current !== targetProjectId) return;
      if (selected && res.upgradedSlugs.includes(selected.slug)) {
        const refreshed = await api.getProjectExpert(targetProjectId, selected.slug);
        if (activeProjectIdRef.current === targetProjectId) {
          populateDrafts(refreshed);
        }
      }
      if (res.upgradedCount > 0) {
        setNotice(
          `Upgraded ${res.upgradedCount} playbook${res.upgradedCount === 1 ? "" : "s"} (memory & references preserved).`
        );
      } else {
        setNotice("All installed built-in playbooks are already up to date.");
      }
    } catch (err) {
      if (activeProjectIdRef.current === targetProjectId) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setUpgradingSlug(null);
    }
  };

  const handleUpgradeStarters = (slugs?: string[]) => {
    if (upgradingSlug) return;
    const targetSlugs = slugs ?? outdatedStarterSlugs;
    if (targetSlugs.length === 0) return;
    const count = targetSlugs.length;
    onRequestConfirm({
      title:
        count === 1
          ? `Upgrade @${targetSlugs[0]} playbook?`
          : `Upgrade ${count} built-in playbooks?`,
      body: "This refreshes the outdated built-in playbook markdown and trigger keywords to the latest version. Your project memory, uploaded reference docs, and customized up-to-date playbooks are preserved.",
      confirmLabel: count === 1 ? "Upgrade playbook" : "Upgrade all",
      onConfirm: () => runUpgradeStarters(targetSlugs),
    });
  };

  const storeSpecialists = starters.filter((tpl) => {
    if (tpl.role === "manager") return false;
    const activeFilter = STORE_FILTER_TABS.find((t) => t.key === storeFilter);
    if (activeFilter?.categories && !activeFilter.categories.includes(tpl.category)) {
      return false;
    }
    const q = storeQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      tpl.name.toLowerCase().includes(q) ||
      tpl.slug.toLowerCase().includes(q) ||
      tpl.field.toLowerCase().includes(q) ||
      tpl.summary.toLowerCase().includes(q) ||
      tpl.triggers.some((tr) => tr.toLowerCase().includes(q))
    );
  });

  const innerContent = (
    <>
      {/* Modal header (always shown in modal mode, or in embedded mode when drilled into a subview) */}
      {(!embedded || view !== "list") && (
        <div className={embedded ? "h-12 px-4 border-b border-[var(--border)] bg-[var(--bg-sidebar)] flex items-center justify-between gap-2 shrink-0" : "modal-header"}>
          <div className="flex items-center gap-2 min-w-0">
            {view !== "list" && (
              <button
                type="button"
                aria-label="Back to experts list"
                onClick={() =>
                  confirmDiscardIfDirty(() => {
                    if (selected) populateDrafts(selected);
                    setView("list");
                    setReadingRef(null);
                    setError(null);
                    setNotice(null);
                  })
                }
                className="w-7 h-7 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] flex items-center justify-center cursor-pointer transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            )}
            <span className={embedded ? "text-[14px] font-semibold truncate" : "modal-title truncate"}>
              {view === "list"
                ? `Project Experts (${experts.length})`
                : view === "build"
                  ? "Build Custom Expert"
                  : view === "library"
                    ? `Expert Store (${starters.filter((s) => s.role !== "manager").length})`
                    : selected?.name ?? "Expert"}
            </span>
            {!embedded && (
              <span className="px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] border border-[var(--border)] text-[11px] text-[var(--ink-muted)] truncate max-w-[160px]">
                {project.name}
              </span>
            )}
            {view === "detail" && hasUnsavedChanges && (
              <span
                title="Unsaved changes (Cmd+S to save)"
                className="w-2 h-2 rounded-full bg-[var(--warning)] shrink-0"
              />
            )}
          </div>

          {!embedded && (
            <ModalClose onClose={handleRequestClose} closeLabel="Close experts modal" />
          )}
        </div>
      )}

        {notice && (
          <div
            role="status"
            className="mx-3 mt-2.5 px-3 py-2 rounded-lg bg-[var(--accent-soft)] text-[11.5px] text-[var(--accent-ink)] flex items-center justify-between gap-2"
          >
            <span>{notice}</span>
            <button
              type="button"
              aria-label="Dismiss notice"
              onClick={() => setNotice(null)}
              className="opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="mx-3 mt-2.5 px-3 py-2 rounded-lg bg-[var(--danger-soft)] text-[11.5px] text-[var(--danger)] flex items-center justify-between gap-2"
          >
            <span>{error}</span>
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => setError(null)}
              className="opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* VIEW: LIST */}
        {view === "list" && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="p-2.5 border-b border-[var(--border)] space-y-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setView("build")}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 h-7 px-2.5 rounded-md text-[11.5px] font-medium bg-[var(--action-bg)] hover:opacity-90 text-[var(--action-fg)] cursor-pointer transition-opacity"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Build custom expert</span>
                </button>
                <button
                  type="button"
                  onClick={() => setView("library")}
                  className="relative inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11.5px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink)] cursor-pointer transition-colors"
                >
                  <Store className="w-3 h-3" />
                  <span>Store</span>
                  {outdatedStarterSlugs.length > 0 && (
                    <span
                      title={`${outdatedStarterSlugs.length} playbook updates available`}
                      className="ml-0.5 px-1 rounded-full text-[9.5px] font-mono bg-[var(--accent)] text-[var(--on-accent)] leading-3.5"
                    >
                      {outdatedStarterSlugs.length}
                    </span>
                  )}
                </button>
              </div>

              {/* Live SQLite FTS5 Knowledge Pack Search */}
              <div className="relative">
                <Search className="w-3 h-3 text-[var(--ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  aria-label="Search expert knowledge packs"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search playbooks, docs & memory..."
                  className="w-full h-7 pl-7 pr-6 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[11.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
              {searchQuery.trim().length >= 2 ? (
                <div className="space-y-1.5">
                  <div className="px-1 text-[10.5px] font-medium text-[var(--ink-muted)] flex items-center justify-between">
                    <span>Knowledge search results</span>
                    {searchingKnowledge && <Loader2 className="w-3 h-3 animate-spin" />}
                  </div>
                  {searchResults.length === 0 && !searchingKnowledge ? (
                    <div className="p-4 rounded-lg border border-dashed border-[var(--border)] text-center text-[11.5px] text-[var(--ink-muted)]">
                      No matching passages found in local index.
                    </div>
                  ) : (
                    searchResults.map((hit) => (
                      <button
                        key={hit.id}
                        type="button"
                        onClick={() =>
                          void openExpertDetail(
                            hit.expertSlug,
                            hit.sourceKind === "memory"
                              ? "memory"
                              : hit.sourceKind === "reference"
                                ? "references"
                                : "playbook"
                          )
                        }
                        className="w-full p-2.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-left cursor-pointer space-y-1 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2 text-[10.5px]">
                          <span className="font-mono text-[var(--accent-ink)]">
                            @{hit.expertSlug}
                          </span>
                          <span className="text-[var(--ink-muted)] truncate">{hit.title}</span>
                        </div>
                        <div className="text-[11px] text-[var(--ink-secondary)] line-clamp-2 leading-snug">
                          {hit.excerpt}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              ) : (
                <>
                  {/* Pinned Team Lead: Project Manager */}
                  {teamManager && (
                    <div className="space-y-1">
                      <div className="px-1 text-[10.5px] font-medium text-[var(--ink-muted)] flex items-center justify-between">
                        <span>Team orchestrator</span>
                        <span className="font-mono text-[10px] text-[var(--accent-ink)]">Lead</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void openExpertDetail(teamManager.slug)}
                        className="group w-full p-2.5 rounded-lg bg-[var(--accent-soft)]/50 hover:bg-[var(--accent-soft)] border border-[var(--accent-ring)] text-left cursor-pointer transition-colors flex items-start gap-2.5"
                      >
                        <ExpertCharacter
                          slug={teamManager.slug}
                          color={teamManager.color}
                          avatar={teamManager.avatar}
                          category={teamManager.category}
                          role="manager"
                          size={34}
                          framed
                          className="mt-0.5 group-hover:scale-105"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[12.5px] font-semibold text-[var(--ink)] truncate">
                              {teamManager.name}
                            </span>
                            <span className="text-[10.5px] font-mono text-[var(--accent-ink)] truncate">
                              @{teamManager.slug}
                            </span>
                          </div>
                          <div className="text-[11.5px] text-[var(--ink-secondary)] line-clamp-2 mt-0.5 leading-snug">
                            {teamManager.summary}
                          </div>
                          <div className="flex items-center gap-2.5 mt-1.5 text-[10.5px] font-mono text-[var(--ink-muted)]">
                            <span>{teamManager.referenceCount} docs</span>
                            <span>{formatBytes(teamManager.playbookBytes)} playbook</span>
                          </div>
                        </div>
                      </button>
                    </div>
                  )}

                  {/* Hierarchy connector */}
                  {teamManager && (
                    <div className="flex items-center gap-2 pl-3 text-[10.5px] text-[var(--ink-muted)]">
                      <span className="w-px h-3 bg-[var(--border-strong)]" />
                      <span>
                        Orchestrates {teamSpecialists.length} specialist
                        {teamSpecialists.length === 1 ? "" : "s"}
                      </span>
                    </div>
                  )}

                  {/* Specialists reporting to the Project Manager */}
                  {teamSpecialists.length === 0 ? (
                    <div className="p-4 rounded-lg border border-dashed border-[var(--border-strong)] text-[11.5px] text-[var(--ink-muted)] space-y-1">
                      <p>No specialists on this team yet.</p>
                      <p>Add specialists from the library or build a custom web-grounded expert.</p>
                    </div>
                  ) : (
                    <div className={embedded ? "space-y-1.5" : "grid grid-cols-1 md:grid-cols-2 gap-2"}>
                      {teamSpecialists.map((ex) => (
                        <div
                          key={ex.slug}
                          className="group p-2.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] hover:border-[var(--border-strong)] transition-colors flex items-start gap-2.5"
                        >
                          <button
                            type="button"
                            onClick={() => void openExpertDetail(ex.slug)}
                            aria-label={`Open ${ex.name}`}
                            className="shrink-0 mt-0.5 cursor-pointer"
                          >
                            <ExpertCharacter
                              slug={ex.slug}
                              color={ex.color}
                              avatar={ex.avatar}
                              category={ex.category}
                              role={ex.role}
                              size={30}
                              framed
                              className="group-hover:scale-105"
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => void openExpertDetail(ex.slug)}
                            className="min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="text-[12.5px] font-semibold text-[var(--ink)] truncate">
                                {ex.name}
                              </span>
                              <span className="text-[10.5px] font-mono text-[var(--ink-muted)] truncate">
                                @{ex.slug}
                              </span>
                            </div>
                            <div className="text-[11.5px] text-[var(--ink-secondary)] line-clamp-2 mt-0.5 leading-snug">
                              {ex.summary}
                            </div>
                            <div className="flex items-center gap-2.5 mt-1.5 text-[10.5px] font-mono text-[var(--ink-muted)]">
                              <span>{ex.referenceCount} docs</span>
                              <span>{formatBytes(ex.playbookBytes)} playbook</span>
                            </div>
                          </button>
                          <div className="pt-0.5 shrink-0">
                            <ToggleSwitch
                              checked={ex.autoConsult}
                              onChange={(val) => void handleToggleAutoConsult(ex, val)}
                              ariaLabel={`Auto-consult ${ex.name}`}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Compact storage & index footer */}
            <div className="px-3 py-2 border-t border-[var(--border)] flex items-center justify-between gap-2 text-[11px] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <ToggleSwitch
                  checked={project.storeExpertsInRepo}
                  onChange={(val) => void onToggleStoreInRepo(val)}
                  ariaLabel="Store experts inside project .harness folder"
                />
                <span
                  title="Store expert playbooks and references in .harness/experts inside the repo"
                  className="text-[var(--ink-secondary)] truncate"
                >
                  Save in <code className="font-mono text-[10.5px]">.harness/</code>
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleReindexAll()}
                disabled={reindexing}
                title="Rebuild SQLite FTS5 search index for this project"
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer shrink-0 disabled:opacity-50"
              >
                {reindexing ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Database className="w-3 h-3" />
                )}
                <span>Re-index</span>
              </button>
            </div>

            {loadingDetail && (
              <div className="px-4 py-2 border-t border-[var(--border)] text-xs text-[var(--ink-muted)] flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-ink)]" />
                <span>Loading expert knowledge pack...</span>
              </div>
            )}
          </div>
        )}

        {/* VIEW: BUILD CUSTOM WEB-GROUNDED EXPERT */}
        {view === "build" && (
          <form onSubmit={handleBuildExpert} className="flex-1 overflow-y-auto p-4 space-y-4">
            <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
              Name any specialty. SpruceFable discovers authoritative official docs via your active AI
              provider, saves Markdown snapshots into this expert's references, synthesizes a deep
              playbook, and indexes everything into SQLite FTS5.
            </p>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--ink)]">
                Specialty or field
              </label>
              <input
                type="text"
                required
                value={buildField}
                onChange={(e) => setBuildField(e.target.value)}
                placeholder="e.g. SwiftUI 6 Animations, Tauri v2 IPC, Stripe Billing"
                className="w-full px-3 py-2 rounded-xl text-xs bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[var(--ink)]">
                  Display name
                </label>
                <input
                  type="text"
                  value={buildName}
                  onChange={(e) => setBuildName(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 rounded-xl text-xs bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[var(--ink)]">Category</label>
                <CustomSelect
                  ariaLabel="Expert category"
                  variant="field"
                  placement="down"
                  value={buildCategory}
                  options={CATEGORY_OPTIONS}
                  onChange={(v) => setBuildCategory(v as ExpertCategory)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--ink)]">
                Seed documentation URLs (optional, one per line)
              </label>
              <textarea
                rows={3}
                value={buildSeedUrls}
                onChange={(e) => setBuildSeedUrls(e.target.value)}
                placeholder="https://docs.example.com/guide"
                className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--ink)]">
                Focus notes or constraints (optional)
              </label>
              <textarea
                rows={2}
                value={buildNotes}
                onChange={(e) => setBuildNotes(e.target.value)}
                placeholder="e.g. Focus on macOS 15+ local-only apps and offline reliability"
                className="w-full px-3 py-2 rounded-xl text-xs bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
              />
            </div>

            <div className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-[var(--ink)]">
                  Snapshot live official docs
                </div>
                <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                  Search and save clean Markdown references automatically
                </div>
              </div>
              <ToggleSwitch
                checked={buildFetchWeb}
                onChange={setBuildFetchWeb}
                ariaLabel="Discover and snapshot live official web documentation"
              />
            </div>

            {building && (
              <div
                role="status"
                className="p-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] space-y-2 text-xs"
              >
                <div className="flex items-center gap-2 font-medium text-[var(--ink)]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-ink)]" />
                  <span>
                    {projectBuildProgress?.message ?? "Starting web-grounded expert build..."}
                  </span>
                </div>
                {projectBuildProgress?.urlsFound && projectBuildProgress.urlsFound.length > 0 && (
                  <div className="text-[11px] text-[var(--ink-muted)] space-y-0.5 pl-5">
                    {projectBuildProgress.urlsFound.map((u) => (
                      <div key={u} className="truncate font-mono">
                        {u}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <button
                type="submit"
                disabled={building || !buildField.trim()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] cursor-pointer disabled:opacity-50 transition-colors"
              >
                {building ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Building knowledge pack...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Build web-grounded expert</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={building || !buildField.trim()}
                onClick={() => void handleCreateBlankExpert()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer disabled:opacity-45 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create blank expert offline</span>
              </button>
            </div>
          </form>
        )}

        {/* VIEW: STORE / LIBRARY */}
        {view === "library" && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="p-3 border-b border-[var(--border)] space-y-2.5 shrink-0">
              {outdatedStarterSlugs.length > 0 && (
                <div className="p-2.5 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-ring)] flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold text-[var(--ink)]">
                      {outdatedStarterSlugs.length} built-in playbook
                      {outdatedStarterSlugs.length === 1 ? "" : "s"} can be upgraded
                    </div>
                    <div className="text-[10.5px] text-[var(--ink-secondary)] leading-snug mt-0.5">
                      Refreshes playbooks and triggers while keeping project memory and docs.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={upgradingSlug !== null}
                    onClick={() => handleUpgradeStarters()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                  >
                    {upgradingSlug === "__all__" ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <ArrowUpCircle className="w-3 h-3" />
                    )}
                    <span>Upgrade all</span>
                  </button>
                </div>
              )}

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  aria-label="Search expert store"
                  value={storeQuery}
                  onChange={(e) => setStoreQuery(e.target.value)}
                  placeholder="Search experts by skill, stack, or topic..."
                  className="w-full h-8 pl-8 pr-7 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                />
                {storeQuery && (
                  <button
                    type="button"
                    aria-label="Clear store search"
                    onClick={() => setStoreQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                {STORE_FILTER_TABS.map((tab) => {
                  const active = storeFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setStoreFilter(tab.key)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                        active
                          ? "bg-[var(--action-bg)] text-[var(--action-fg)]"
                          : "bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border)]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-5">
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-[var(--ink-muted)] flex items-center justify-between px-0.5">
                  <span>Built-in specialists</span>
                  <span className="font-mono">
                    {storeSpecialists.length} shown
                  </span>
                </div>
                {storeSpecialists.length === 0 ? (
                  <div className="p-5 rounded-xl border border-dashed border-[var(--border)] text-center text-xs text-[var(--ink-muted)]">
                    No built-in experts match "{storeQuery}". Use Build custom expert to create one.
                  </div>
                ) : (
                  <div className={embedded ? "space-y-2" : "grid grid-cols-1 md:grid-cols-2 gap-2.5"}>
                    {storeSpecialists.map((tpl) => {
                      const installed = activeBySlug.get(tpl.slug);
                      const already = Boolean(installed);
                      const canUpgrade = outdatedStarterSet.has(tpl.slug);
                      const tplBytes = starterByteMap.get(tpl.slug) ?? 0;
                      const isNew = NEW_STORE_SLUGS.has(tpl.slug);
                      return (
                        <div
                          key={tpl.slug}
                          className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] hover:border-[var(--border-strong)] transition-colors flex items-start gap-2.5"
                        >
                          <ExpertCharacter
                            slug={tpl.slug}
                            color={tpl.color}
                            avatar={tpl.avatar}
                            category={tpl.category}
                            role={tpl.role}
                            size={30}
                            framed
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-semibold text-[var(--ink)]">
                                {tpl.name}
                              </span>
                              {isNew && (
                                <span className="px-1.5 py-0.25 rounded text-[9.5px] font-medium bg-[var(--accent-soft)] text-[var(--accent-ink)]">
                                  New
                                </span>
                              )}
                            </div>
                            <div className="text-[10.5px] text-[var(--ink-muted)] truncate mt-0.5">
                              {tpl.field}
                            </div>
                            <div className="text-[11.5px] text-[var(--ink-secondary)] mt-1 leading-snug line-clamp-2">
                              {tpl.summary}
                            </div>
                            <div className="flex items-center gap-2 mt-1.5 text-[10px] font-mono text-[var(--ink-muted)]">
                              <span>{formatBytes(tplBytes)} playbook</span>
                              <span>{tpl.triggers.length} triggers</span>
                            </div>
                          </div>
                          {canUpgrade ? (
                            <button
                              type="button"
                              disabled={upgradingSlug !== null}
                              onClick={() => handleUpgradeStarters([tpl.slug])}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] cursor-pointer shrink-0 disabled:opacity-50 transition-colors"
                            >
                              {upgradingSlug === tpl.slug ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <ArrowUpCircle className="w-3 h-3" />
                              )}
                              <span>Upgrade</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={already}
                              onClick={async () => {
                                try {
                                  setError(null);
                                  await api.installStarterExperts(project.id, [tpl.slug]);
                                  onExpertsChanged();
                                  setNotice(`Added ${tpl.name} to ${project.name}.`);
                                } catch (err) {
                                  setError(err instanceof Error ? err.message : String(err));
                                }
                              }}
                              className="px-3 py-1.5 rounded-lg text-[11.5px] font-medium bg-[var(--bg-subtle-hover)] hover:bg-[var(--border-strong)] text-[var(--ink)] disabled:opacity-40 cursor-pointer shrink-0 transition-colors"
                            >
                              {already ? "Added" : "Add"}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {globalExperts.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-[var(--ink-muted)] px-0.5">
                    Saved global library
                  </div>
                  <div className="space-y-2">
                    {globalExperts.map((ex) => {
                      const already = activeSlugs.has(ex.slug);
                      return (
                        <div
                          key={ex.slug}
                          className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] flex items-start gap-2.5"
                        >
                          <ExpertCharacter
                            slug={ex.slug}
                            color={ex.color}
                            avatar={ex.avatar}
                            category={ex.category}
                            role={ex.role}
                            size={30}
                            framed
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-[var(--ink)]">{ex.name}</div>
                            <div className="text-[11.5px] text-[var(--ink-secondary)] mt-0.5">
                              {ex.summary}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={already}
                              onClick={async () => {
                                try {
                                  setError(null);
                                  await api.importGlobalExpert(project.id, ex.slug);
                                  onExpertsChanged();
                                  setNotice(`Imported ${ex.name} into ${project.name}.`);
                                } catch (err) {
                                  setError(err instanceof Error ? err.message : String(err));
                                }
                              }}
                              className="px-2.5 py-1 rounded-lg text-xs font-medium bg-[var(--bg-subtle-hover)] text-[var(--ink)] disabled:opacity-40 cursor-pointer"
                            >
                              {already ? "Added" : "Import"}
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove ${ex.name} from global library`}
                              title="Delete from global library"
                              onClick={() =>
                                onRequestConfirm({
                                  title: `Remove "${ex.name}" from global library?`,
                                  body: "Projects that already imported this expert keep their local copy.",
                                  confirmLabel: "Remove",
                                  destructive: true,
                                  onConfirm: async () => {
                                    try {
                                      await api.deleteGlobalExpert(ex.slug);
                                      setGlobalExperts((prev) =>
                                        prev.filter((g) => g.slug !== ex.slug)
                                      );
                                    } catch (err) {
                                      setError(err instanceof Error ? err.message : String(err));
                                    }
                                  },
                                })
                              }
                              className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* VIEW: DETAIL */}
        {view === "detail" && selected && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="px-4 pt-3.5 pb-0 border-b border-[var(--border)]">
              <div className="flex items-start justify-between gap-2 pb-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setDetailTab("triggers")}
                    title="Customize expert character & color"
                    className="shrink-0 cursor-pointer hover:scale-105 transition-transform"
                  >
                    <ExpertCharacter
                      slug={selected.slug}
                      color={colorDraft || selected.color}
                      avatar={avatarDraft}
                      category={selected.category}
                      role={selected.role}
                      size={40}
                      framed
                    />
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-mono text-[var(--ink-muted)] truncate">
                        @{selected.slug}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.25 rounded bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
                        {EXPERT_CHARACTERS.find((c) => c.id === avatarDraft)?.label ?? "Bot"}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--ink-secondary)] mt-0.5 truncate">
                      {selected.field}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label="Save to global library"
                    title="Save to global library (strips project memory)"
                    onClick={() => {
                      const runSaveGlobal = async () => {
                        try {
                          setError(null);
                          await api.saveExpertGlobal(project.id, selected.slug);
                          setNotice("Saved reusable copy to global expert library.");
                        } catch (err) {
                          setError(err instanceof Error ? err.message : String(err));
                        }
                      };
                      if (hasUnsavedChanges) {
                        onRequestConfirm({
                          title: "Save current on-disk version to global library?",
                          body: "You have unsaved edits in this modal. Save your edits first (Cmd+S) if you want them included in the global copy.",
                          confirmLabel: "Copy saved version",
                          onConfirm: runSaveGlobal,
                        });
                        return;
                      }
                      void runSaveGlobal();
                    }}
                    className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                  >
                    <BookmarkPlus className="w-4 h-4" />
                  </button>
                  {selected.role !== "manager" && (
                    <button
                      type="button"
                      aria-label="Delete expert"
                      title="Delete expert"
                      onClick={() =>
                        onRequestConfirm({
                          title: `Delete "${selected.name}"?`,
                          body: "This removes the expert playbook, local references, and memory from this project.",
                          confirmLabel: "Delete expert",
                          destructive: true,
                          onConfirm: async () => {
                            try {
                              await api.deleteProjectExpert(project.id, selected.slug);
                              onExpertsChanged();
                              setSelected(null);
                              setView("list");
                            } catch (err) {
                              setError(err instanceof Error ? err.message : String(err));
                            }
                          },
                        })
                      }
                      className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <div
                role="tablist"
                aria-label="Expert sections"
                className="flex items-center gap-4 -mb-px overflow-x-auto"
              >
                {(
                  [
                    { key: "playbook", label: "Playbook", count: null, dirty: playbookDirty },
                    { key: "references", label: "Refs", count: selected.references.length, dirty: false },
                    { key: "memory", label: "Memory", count: null, dirty: memoryDirty },
                    { key: "triggers", label: "Settings", count: null, dirty: settingsDirty },
                  ] as const
                ).map((item) => {
                  const active = detailTab === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setDetailTab(item.key);
                        setReadingRef(null);
                      }}
                      className={`relative pb-2.5 pt-1 inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap cursor-pointer transition-colors shrink-0 ${
                        active
                          ? "text-[var(--ink)]"
                          : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                      }`}
                    >
                      <span>{item.label}</span>
                      {item.count !== null && (
                        <span
                          className={`px-1.5 py-0.25 rounded-full text-[10px] font-mono leading-4 ${
                            active
                              ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                              : "bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
                          }`}
                        >
                          {item.count}
                        </span>
                      )}
                      {item.dirty && (
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--warning)]" />
                      )}
                      {active && (
                        <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[var(--accent)]" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {detailTab === "playbook" && (
              <div className="flex-1 min-h-0 flex flex-col p-4 gap-3">
                <textarea
                  aria-label="Expert playbook markdown"
                  value={playbookDraft}
                  onChange={(e) => setPlaybookDraft(e.target.value)}
                  className="flex-1 w-full p-3.5 rounded-xl text-xs font-mono leading-relaxed bg-[var(--bg-canvas)] border border-[var(--border)] text-[var(--ink)] resize-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono text-[var(--ink-muted)] truncate">
                    {playbookDirty ? "Unsaved changes (Cmd+S)" : selected.storagePath}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleSaveSection("playbook")}
                    disabled={saving || !playbookDirty}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] cursor-pointer disabled:opacity-45 shrink-0"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{saving ? "Saving..." : "Save playbook"}</span>
                  </button>
                </div>
              </div>
            )}

            {detailTab === "references" && (
              <div className="flex-1 min-h-0 flex flex-col p-4 gap-3 overflow-y-auto">
                <form onSubmit={handleAddUrl} className="flex gap-2">
                  <div className="relative flex-1">
                    <Link2 className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-3 top-2.5" />
                    <input
                      type="url"
                      aria-label="Documentation URL to snapshot"
                      value={docUrl}
                      onChange={(e) => setDocUrl(e.target.value)}
                      placeholder="Paste official doc URL to snapshot..."
                      className="w-full pl-8 pr-3 py-2 rounded-xl text-xs bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={addingUrl || !docUrl.trim()}
                    className="px-3.5 py-2 rounded-xl text-xs font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] cursor-pointer disabled:opacity-45 shrink-0"
                  >
                    {addingUrl ? "Fetching..." : "Add URL"}
                  </button>
                </form>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    if (e.dataTransfer.files?.length) {
                      void handleUploadFiles(e.dataTransfer.files);
                    }
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`p-4 rounded-xl border border-dashed text-center cursor-pointer transition-colors ${
                    dragOver
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-[var(--border-strong)] bg-[var(--bg-surface)] hover:border-[var(--accent)]"
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".md,.txt,.pdf,.html,.htm,.json,.ts,.tsx,.swift,.kt,.py,.rs,.yaml,.yml,.csv"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void handleUploadFiles(e.target.files);
                        e.target.value = "";
                      }
                    }}
                  />
                  <div className="flex items-center justify-center gap-2 text-xs text-[var(--ink-secondary)]">
                    {uploading ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-ink)]" />
                    ) : (
                      <Upload className="w-4 h-4 text-[var(--ink-muted)]" />
                    )}
                    <span>
                      {uploading
                        ? "Indexing uploaded files..."
                        : "Drop Markdown, text, specs, or PDFs here"}
                    </span>
                  </div>
                </div>

                {selected.references.some((r) => r.sourceUrl) && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleRefreshDocs}
                      disabled={refreshingDocs}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-[var(--ink-secondary)] hover:text-[var(--ink)] bg-[var(--bg-subtle)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${refreshingDocs ? "animate-spin" : ""}`} />
                      <span>{refreshingDocs ? "Refreshing..." : "Refresh web docs"}</span>
                    </button>
                  </div>
                )}

                {readingRef ? (
                  <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] overflow-hidden">
                    <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--ink)] truncate">
                          {readingRef.title}
                        </div>
                        {isSafeHttpUrl(readingRef.sourceUrl) && (
                          <a
                            href={readingRef.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11px] text-[var(--accent-ink)] hover:underline inline-flex items-center gap-1"
                          >
                            <span className="truncate max-w-[220px]">{readingRef.sourceUrl}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setReadingRef(null)}
                        className="text-xs px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink)] cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                    <pre className="p-3.5 flex-1 overflow-auto text-[11.5px] font-mono leading-relaxed whitespace-pre-wrap text-[var(--ink)] m-0">
                      {readingRef.body}
                    </pre>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {selected.references.length === 0 ? (
                      <div className="py-6 text-center text-xs text-[var(--ink-muted)]">
                        No reference documents yet. Paste an official URL or drop files above.
                      </div>
                    ) : (
                      selected.references.map((ref) => (
                        <div
                          key={ref.fileName}
                          className="p-3 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] flex items-start gap-2.5 transition-colors"
                        >
                          {ref.sourceType === "web" ? (
                            <Globe className="w-3.5 h-3.5 text-[var(--accent-ink)] mt-0.5 shrink-0" />
                          ) : (
                            <FileText className="w-3.5 h-3.5 text-[var(--ink-muted)] mt-0.5 shrink-0" />
                          )}
                          <button
                            type="button"
                            onClick={() => void handleReadReference(ref.fileName)}
                            className="min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <div className="text-xs font-medium text-[var(--ink)] truncate">
                              {ref.title}
                            </div>
                            <div className="text-[11px] text-[var(--ink-muted)] line-clamp-2 mt-0.5">
                              {ref.preview}
                            </div>
                            <div className="text-[10.5px] font-mono text-[var(--ink-muted)] mt-1">
                              {formatBytes(ref.sizeBytes)}
                              {ref.fetchedAt ? `, updated ${ref.fetchedAt.slice(0, 10)}` : ""}
                            </div>
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${ref.title}`}
                            onClick={() => handleDeleteReference(ref.fileName, ref.title)}
                            className="p-1 rounded-lg text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            {detailTab === "memory" && (
              <div className="flex-1 min-h-0 flex flex-col p-4 gap-3">
                <form onSubmit={handleAppendQuickNote} className="flex gap-1.5">
                  <input
                    type="text"
                    aria-label="Add quick project memory note"
                    value={quickNote}
                    onChange={(e) => setQuickNote(e.target.value)}
                    placeholder="Add a project decision or rule..."
                    className="flex-1 px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                  />
                  <button
                    type="submit"
                    disabled={saving || !quickNote.trim()}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-strong)] text-[var(--ink)] cursor-pointer disabled:opacity-45 shrink-0"
                  >
                    Add note
                  </button>
                </form>

                <textarea
                  aria-label="Expert project memory markdown"
                  value={memoryDraft}
                  onChange={(e) => setMemoryDraft(e.target.value)}
                  className="flex-1 w-full p-3.5 rounded-xl text-xs font-mono leading-relaxed bg-[var(--bg-canvas)] border border-[var(--border)] text-[var(--ink)] resize-none"
                />

                <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono text-[var(--ink-muted)]">
                  <span
                    title="Up to 4,000 characters of project memory are injected directly into consultations (preserving top pinned rules plus the latest notes). Full memory stays searchable via FTS5."
                    className={memoryDraft.length > 4000 ? "text-[var(--warning)]" : ""}
                  >
                    {memoryDraft.length.toLocaleString()} / 4,000 direct prompt chars
                    {memoryDraft.length > 4000 ? " (head + latest kept)" : ""}
                  </span>
                  {memoryDirty && <span>Unsaved (Cmd+S)</span>}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleClearMemory}
                    className="text-xs text-[var(--ink-muted)] hover:text-[var(--danger)] cursor-pointer"
                  >
                    Clear memory
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveSection("memory")}
                    disabled={saving || !memoryDirty}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] cursor-pointer disabled:opacity-45"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{saving ? "Saving..." : "Save memory"}</span>
                  </button>
                </div>
              </div>
            )}

            {detailTab === "triggers" && (
              <div className="flex-1 min-h-0 flex flex-col p-4 gap-3.5 overflow-y-auto">
                {/* Character & color customization */}
                <div className="space-y-2 p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)]">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-medium text-[var(--ink)]">
                      Character mascot
                    </label>
                    <span className="text-[10.5px] text-[var(--ink-muted)]">
                      {EXPERT_CHARACTERS.find((c) => c.id === avatarDraft)?.tagline ?? ""}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {EXPERT_CHARACTERS.map((char) => {
                      const active = avatarDraft === char.id;
                      return (
                        <button
                          key={char.id}
                          type="button"
                          onClick={() => setAvatarDraft(char.id)}
                          aria-pressed={active}
                          className={`p-1.5 rounded-lg border flex flex-col items-center gap-1 cursor-pointer transition-colors ${
                            active
                              ? "bg-[var(--accent-soft)] border-[var(--accent-ring)] text-[var(--ink)]"
                              : "bg-[var(--bg-canvas)] border-[var(--border)] text-[var(--ink-muted)] hover:border-[var(--border-strong)] hover:text-[var(--ink)]"
                          }`}
                        >
                          <ExpertCharacter
                            avatar={char.id}
                            color={colorDraft}
                            size={28}
                          />
                          <span className="text-[10px] font-medium leading-none">{char.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="pt-1.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--ink-muted)]">Accent color</span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {EXPERT_COLOR_SWATCHES.map((swatch) => {
                        const selectedSwatch = colorDraft.toLowerCase() === swatch.toLowerCase();
                        return (
                          <button
                            key={swatch}
                            type="button"
                            aria-label={`Color ${swatch}`}
                            aria-pressed={selectedSwatch}
                            onClick={() => setColorDraft(swatch)}
                            style={{ backgroundColor: swatch }}
                            className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                              selectedSwatch
                                ? "ring-2 ring-offset-2 ring-offset-[var(--bg-surface)] ring-[var(--ink)] scale-110"
                                : "opacity-80 hover:opacity-100 hover:scale-110"
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[var(--ink)]">Display name</label>
                  <input
                    type="text"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-xs bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink)]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[var(--ink)]">Field</label>
                  <input
                    type="text"
                    value={fieldDraft}
                    onChange={(e) => setFieldDraft(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-xs bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink)]"
                  />
                </div>
                {selected.role !== "manager" && (
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-[var(--ink)]">Category</label>
                    <CustomSelect
                      ariaLabel="Expert category"
                      variant="field"
                      placement="down"
                      value={categoryDraft}
                      options={CATEGORY_OPTIONS}
                      onChange={(v) => setCategoryDraft(v as ExpertCategory)}
                    />
                  </div>
                )}
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[var(--ink)]">Role summary</label>
                  <textarea
                    rows={2}
                    value={summaryDraft}
                    onChange={(e) => setSummaryDraft(e.target.value)}
                    className="w-full p-2.5 rounded-xl text-xs bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink)]"
                  />
                </div>
                {selected.role !== "manager" && (
                  <div className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-medium text-[var(--ink)]">
                        Auto-consult when relevant
                      </div>
                      <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                        Let the Project Manager automatically consult this specialist when trigger keywords match
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={autoConsultDraft}
                      onChange={setAutoConsultDraft}
                      ariaLabel="Auto-consult this specialist"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-[var(--ink)]">
                      Preferred consultation model
                    </label>
                    <CustomSelect
                      ariaLabel="Preferred consultation model"
                      variant="field"
                      placement="down"
                      searchable={models.length > 6}
                      value={preferredModelDraft}
                      options={[
                        { value: "", label: "Default (fast)" },
                        ...models.map((m) => ({ value: m.value, label: m.name })),
                        ...(preferredModelDraft &&
                        !models.some((m) => m.value === preferredModelDraft)
                          ? [{ value: preferredModelDraft, label: preferredModelDraft }]
                          : []),
                      ]}
                      onChange={setPreferredModelDraft}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-[var(--ink)]">
                      Preferred reasoning effort
                    </label>
                    <CustomSelect
                      ariaLabel="Preferred reasoning effort"
                      variant="field"
                      placement="down"
                      value={preferredThoughtLevelDraft}
                      options={(() => {
                        const baseLevels =
                          thoughtLevels.length > 0
                            ? thoughtLevels.map((l) => ({ value: l.value, label: l.name }))
                            : [
                                { value: "low", label: "Low" },
                                { value: "medium", label: "Medium" },
                                { value: "high", label: "High" },
                              ];
                        const hasSaved =
                          !preferredThoughtLevelDraft ||
                          baseLevels.some((l) => l.value === preferredThoughtLevelDraft);
                        return [
                          { value: "", label: "Default (Low)" },
                          ...baseLevels,
                          ...(!hasSaved
                            ? [{ value: preferredThoughtLevelDraft, label: preferredThoughtLevelDraft }]
                            : []),
                        ];
                      })()}
                      onChange={setPreferredThoughtLevelDraft}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[var(--ink)]">
                    Routing trigger keywords (comma-separated)
                  </label>
                  <textarea
                    rows={4}
                    value={triggersDraft}
                    onChange={(e) => setTriggersDraft(e.target.value)}
                    className="w-full p-2.5 rounded-xl text-xs font-mono bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink)]"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleSaveSection("triggers")}
                    disabled={saving || !settingsDirty}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] cursor-pointer disabled:opacity-45"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>{saving ? "Saving..." : "Save settings"}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
    </>
  );

  if (embedded) {
    return (
      <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg-sidebar)] overflow-hidden">
        {innerContent}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-40 modal-overlay flex items-center justify-center p-4"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          handleRequestClose();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Project experts"
        onClick={(e) => e.stopPropagation()}
        className="studio-modal w-full max-w-[820px] h-[82vh] max-h-[760px] overflow-hidden flex flex-col bg-[var(--bg-canvas)]"
      >
        {innerContent}
      </div>
    </div>
  );
};
