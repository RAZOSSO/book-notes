import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type {
  ActionItem,
  Book,
  BookStatus,
  Card,
  FinishSummary,
  LibraryData,
  Memo,
  Tag,
} from "../types";
import { createId } from "../utils/id";
import { deletePhotos, removeUnusedPhotos } from "../utils/photoStore";

/** Delete the stored photos of memos/cards being deleted. Idempotent, so safe inside a state updater. */
function dropPhotosOf(items: { photoIds?: string[] }[]): void {
  deletePhotos(items.flatMap((x) => x.photoIds ?? [])).catch(() => {
    // leftovers are swept up by removeUnusedPhotos later
  });
}

/** Ids of every photo that saved memos and cards use. */
export function referencedPhotoIds(data: LibraryData): string[] {
  return [...data.memos, ...data.cards].flatMap((x) => x.photoIds ?? []);
}

const STORAGE_KEY = "book-notes:v1";

function emptyData(): LibraryData {
  return {
    books: [],
    cards: [],
    finishSummaries: [],
    actionItems: [],
    tags: [],
    memos: [],
  };
}

/**
 * A short-lived version stored AI summaries separately (`aiSummaries`).
 * Fold any of those into the book's finish summary so nothing is lost.
 */
function mergeLegacyAiSummaries(
  finishSummaries: FinishSummary[],
  legacy: { bookId: string; text: string; updatedAt?: string }[] | undefined,
): FinishSummary[] {
  if (!legacy?.length) return finishSummaries;
  let result = [...finishSummaries];
  for (const ai of legacy) {
    if (!ai.text?.trim()) continue;
    const existing = result.find((f) => f.bookId === ai.bookId);
    const timestamp = new Date().toISOString();
    if (existing) {
      const current = existing.summary?.trim() ?? "";
      if (current.includes(ai.text.trim())) continue;
      const summary = current ? `${current}\n\n${ai.text.trim()}` : ai.text.trim();
      result = result.map((f) =>
        f.bookId === ai.bookId ? { ...f, summary, updatedAt: timestamp } : f,
      );
    } else {
      result.push({
        bookId: ai.bookId,
        summary: ai.text.trim(),
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    }
  }
  return result;
}

/** Fill in missing collections and upgrade older saved shapes. */
export function normalizeData(input: unknown): LibraryData {
  const parsed = (input ?? {}) as Partial<LibraryData> & {
    aiSummaries?: { bookId: string; text: string; updatedAt?: string }[];
  };
  return {
    books: parsed.books ?? [],
    cards: parsed.cards ?? [],
    finishSummaries: mergeLegacyAiSummaries(parsed.finishSummaries ?? [], parsed.aiSummaries),
    actionItems: parsed.actionItems ?? [],
    tags: parsed.tags ?? [],
    memos: (parsed.memos ?? []).map((m) =>
      "id" in m && m.id ? m : { ...m, id: createId() },
    ),
  };
}

function loadData(): LibraryData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyData();
    return normalizeData(JSON.parse(raw));
  } catch {
    return emptyData();
  }
}

export interface NewBookInput {
  title: string;
  authors: string[];
  totalPages?: number;
  currentPage?: number;
  status: BookStatus;
}

export interface NewCardInput {
  quote: string;
  comment: string;
  page?: number;
  tagNames: string[];
  photoIds?: string[];
}

export interface CardUpdateInput {
  quote: string;
  comment: string;
  page?: number;
  tagNames: string[];
  photoIds?: string[];
}

interface LibraryContextValue {
  data: LibraryData;
  replaceAll: (data: LibraryData) => void;
  addBook: (input: NewBookInput) => Book;
  updateBook: (id: string, patch: Partial<Omit<Book, "id" | "createdAt">>) => void;
  deleteBook: (id: string) => void;
  setBookStatus: (id: string, status: BookStatus) => void;
  addCard: (bookId: string, input: NewCardInput) => Card;
  updateCard: (id: string, input: CardUpdateInput) => void;
  deleteCard: (id: string) => void;
  saveFinishSummary: (bookId: string, summary: string) => void;
  addMemo: (bookId: string, text: string, photoIds?: string[]) => Memo;
  updateMemoText: (id: string, text: string) => void;
  setMemoPhotos: (id: string, photoIds: string[]) => void;
  deleteMemo: (id: string) => void;
  addActionItem: (bookId: string, text: string) => ActionItem;
  toggleActionItem: (id: string) => void;
  updateActionItemText: (id: string, text: string) => void;
  deleteActionItem: (id: string) => void;
  reviewActionItem: (id: string, result: ReviewResult) => void;
}

/** できた → done; もう1週間 → ask again in 7 days; 聞かないで → stop asking. */
export type ReviewResult = "done" | "later" | "stop";

const LibraryContext = createContext<LibraryContextValue | null>(null);

function nowIso(): string {
  return new Date().toISOString();
}

const REVIEW_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

function inAWeek(): string {
  return new Date(Date.now() + REVIEW_AFTER_MS).toISOString();
}

/** When this action item's review is due (ISO). */
export function reviewDueAt(item: ActionItem): string {
  return item.reviewAt ?? new Date(new Date(item.createdAt).getTime() + REVIEW_AFTER_MS).toISOString();
}

/** Action items whose "did you do it?" review is due now. */
export function dueReviews(items: ActionItem[], now = new Date()): ActionItem[] {
  const nowIsoStr = now.toISOString();
  return items
    .filter((a) => !a.done && !a.reviewedAt && reviewDueAt(a) <= nowIsoStr)
    .sort((a, b) => reviewDueAt(a).localeCompare(reviewDueAt(b)));
}

export function LibraryProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<LibraryData>(() => loadData());

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }, [data]);

  // Photos live in IndexedDB; a few seconds after data settles, delete
  // photos that no memo, card or unsaved draft refers to any more.
  useEffect(() => {
    const timer = setTimeout(() => {
      removeUnusedPhotos(referencedPhotoIds(data)).catch(() => {
        // best-effort cleanup
      });
    }, 3000);
    return () => clearTimeout(timer);
  }, [data]);

  const resolveTagNames = useCallback(
    (names: string[], current: Tag[]): { tagIds: string[]; tags: Tag[] } => {
      const tags = [...current];
      const tagIds: string[] = [];
      for (const raw of names) {
        const name = raw.trim();
        if (!name) continue;
        let tag = tags.find((t) => t.name === name);
        if (!tag) {
          tag = { id: createId(), name, createdAt: nowIso() };
          tags.push(tag);
        }
        if (!tagIds.includes(tag.id)) tagIds.push(tag.id);
      }
      return { tagIds, tags };
    },
    [],
  );

  const replaceAll = useCallback((next: LibraryData) => {
    setData(next);
  }, []);

  const addBook = useCallback((input: NewBookInput): Book => {
    const timestamp = nowIso();
    const book: Book = {
      id: createId(),
      title: input.title.trim(),
      authors: input.authors.map((a) => a.trim()).filter(Boolean),
      totalPages: input.totalPages,
      currentPage: input.currentPage,
      status: input.status,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    setData((prev) => ({ ...prev, books: [...prev.books, book] }));
    return book;
  }, []);

  const updateBook = useCallback(
    (id: string, patch: Partial<Omit<Book, "id" | "createdAt">>) => {
      setData((prev) => ({
        ...prev,
        books: prev.books.map((b) =>
          b.id === id ? { ...b, ...patch, updatedAt: nowIso() } : b,
        ),
      }));
    },
    [],
  );

  const deleteBook = useCallback((id: string) => {
    setData((prev) => {
      dropPhotosOf([...prev.memos, ...prev.cards].filter((x) => x.bookId === id));
      return {
        books: prev.books.filter((b) => b.id !== id),
        cards: prev.cards.filter((c) => c.bookId !== id),
        finishSummaries: prev.finishSummaries.filter((f) => f.bookId !== id),
        actionItems: prev.actionItems.filter((a) => a.bookId !== id),
        memos: prev.memos.filter((m) => m.bookId !== id),
        tags: prev.tags,
      };
    });
  }, []);

  const setBookStatus = useCallback((id: string, status: BookStatus) => {
    setData((prev) => ({
      ...prev,
      books: prev.books.map((b) => {
        if (b.id !== id) return b;
        const shouldSetFinishedAt = status === "finished" && !b.finishedAt;
        return {
          ...b,
          status,
          finishedAt: shouldSetFinishedAt
            ? nowIso().slice(0, 10)
            : b.finishedAt,
          updatedAt: nowIso(),
        };
      }),
    }));
  }, []);

  const addCard = useCallback(
    (bookId: string, input: NewCardInput): Card => {
      const timestamp = nowIso();
      let created!: Card;
      setData((prev) => {
        const { tagIds, tags } = resolveTagNames(input.tagNames, prev.tags);
        const card: Card = {
          id: createId(),
          bookId,
          quote: input.quote.trim(),
          comment: input.comment.trim(),
          page: input.page,
          tagIds,
          photoIds: input.photoIds?.length ? input.photoIds : undefined,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        created = card;
        return { ...prev, cards: [...prev.cards, card], tags };
      });
      return created;
    },
    [resolveTagNames],
  );

  const updateCard = useCallback(
    (id: string, input: CardUpdateInput) => {
      setData((prev) => {
        const { tagIds, tags } = resolveTagNames(input.tagNames, prev.tags);
        return {
          ...prev,
          tags,
          cards: prev.cards.map((c) =>
            c.id === id
              ? {
                  ...c,
                  quote: input.quote.trim(),
                  comment: input.comment.trim(),
                  page: input.page,
                  tagIds,
                  photoIds: input.photoIds?.length ? input.photoIds : undefined,
                  updatedAt: nowIso(),
                }
              : c,
          ),
        };
      });
    },
    [resolveTagNames],
  );

  const deleteCard = useCallback((id: string) => {
    setData((prev) => {
      dropPhotosOf(prev.cards.filter((c) => c.id === id));
      return { ...prev, cards: prev.cards.filter((c) => c.id !== id) };
    });
  }, []);

  const saveFinishSummary = useCallback((bookId: string, summary: string) => {
    setData((prev) => {
      const existing = prev.finishSummaries.find((f) => f.bookId === bookId);
      const timestamp = nowIso();
      if (existing) {
        return {
          ...prev,
          finishSummaries: prev.finishSummaries.map((f) =>
            f.bookId === bookId ? { ...f, summary, updatedAt: timestamp } : f,
          ),
        };
      }
      const created: FinishSummary = {
        bookId,
        summary,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      return { ...prev, finishSummaries: [...prev.finishSummaries, created] };
    });
  }, []);

  const addMemo = useCallback((bookId: string, text: string, photoIds?: string[]): Memo => {
    const timestamp = nowIso();
    const memo: Memo = {
      id: createId(),
      bookId,
      text: text.trim(),
      photoIds: photoIds?.length ? photoIds : undefined,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    setData((prev) => ({ ...prev, memos: [...prev.memos, memo] }));
    return memo;
  }, []);

  const updateMemoText = useCallback((id: string, text: string) => {
    setData((prev) => ({
      ...prev,
      memos: prev.memos.map((m) =>
        m.id === id ? { ...m, text: text.trim(), updatedAt: nowIso() } : m,
      ),
    }));
  }, []);

  const setMemoPhotos = useCallback((id: string, photoIds: string[]) => {
    setData((prev) => ({
      ...prev,
      memos: prev.memos.map((m) =>
        m.id === id ? { ...m, photoIds: photoIds.length ? photoIds : undefined, updatedAt: nowIso() } : m,
      ),
    }));
  }, []);

  const deleteMemo = useCallback((id: string) => {
    setData((prev) => {
      dropPhotosOf(prev.memos.filter((m) => m.id === id));
      return { ...prev, memos: prev.memos.filter((m) => m.id !== id) };
    });
  }, []);

  const addActionItem = useCallback((bookId: string, text: string): ActionItem => {
    const timestamp = nowIso();
    const item: ActionItem = {
      id: createId(),
      bookId,
      text: text.trim(),
      done: false,
      reviewAt: inAWeek(),
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    setData((prev) => ({ ...prev, actionItems: [...prev.actionItems, item] }));
    return item;
  }, []);

  const toggleActionItem = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      actionItems: prev.actionItems.map((a) =>
        a.id === id ? { ...a, done: !a.done, updatedAt: nowIso() } : a,
      ),
    }));
  }, []);

  const updateActionItemText = useCallback((id: string, text: string) => {
    setData((prev) => ({
      ...prev,
      actionItems: prev.actionItems.map((a) =>
        a.id === id ? { ...a, text: text.trim(), updatedAt: nowIso() } : a,
      ),
    }));
  }, []);

  const deleteActionItem = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      actionItems: prev.actionItems.filter((a) => a.id !== id),
    }));
  }, []);

  const reviewActionItem = useCallback((id: string, result: ReviewResult) => {
    setData((prev) => ({
      ...prev,
      actionItems: prev.actionItems.map((a) => {
        if (a.id !== id) return a;
        const timestamp = nowIso();
        if (result === "done") return { ...a, done: true, reviewedAt: timestamp, updatedAt: timestamp };
        if (result === "later") return { ...a, reviewAt: inAWeek(), updatedAt: timestamp };
        return { ...a, reviewedAt: timestamp, updatedAt: timestamp };
      }),
    }));
  }, []);

  const value = useMemo<LibraryContextValue>(
    () => ({
      data,
      replaceAll,
      addBook,
      updateBook,
      deleteBook,
      setBookStatus,
      addCard,
      updateCard,
      deleteCard,
      saveFinishSummary,
      addMemo,
      updateMemoText,
      setMemoPhotos,
      deleteMemo,
      addActionItem,
      toggleActionItem,
      updateActionItemText,
      deleteActionItem,
      reviewActionItem,
    }),
    [
      data,
      replaceAll,
      addBook,
      updateBook,
      deleteBook,
      setBookStatus,
      addCard,
      updateCard,
      deleteCard,
      saveFinishSummary,
      addMemo,
      updateMemoText,
      setMemoPhotos,
      deleteMemo,
      addActionItem,
      toggleActionItem,
      updateActionItemText,
      deleteActionItem,
      reviewActionItem,
    ],
  );

  return (
    <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>
  );
}

export function useLibrary(): LibraryContextValue {
  const ctx = useContext(LibraryContext);
  if (!ctx) throw new Error("useLibrary must be used within LibraryProvider");
  return ctx;
}
