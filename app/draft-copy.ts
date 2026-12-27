// Keeps unsaved diary text in this browser until it is saved, shared or discarded.
// Storage can be full or blocked, so every access may fail without stopping the writer.

export type DraftCopy = {
  body: string;
  // The saved draft that this text was written on top of.
  baseBody: string;
  savedAt: number;
};

const prefix = "tsuzuria-draft";
const copyKey = (userId: string, groupId: string) => `${prefix}:${userId}:${groupId}`;

function isDraftCopy(value: unknown): value is DraftCopy {
  const copy = value as DraftCopy | null;
  return typeof copy === "object" && copy !== null && typeof copy.body === "string"
    && typeof copy.baseBody === "string" && Number.isFinite(copy.savedAt);
}

export function readDraftCopy(userId: string, groupId: string): DraftCopy | null {
  try {
    const copy: unknown = JSON.parse(window.localStorage.getItem(copyKey(userId, groupId)) ?? "null");
    return isDraftCopy(copy) ? copy : null;
  } catch {
    return null;
  }
}

export function writeDraftCopy(userId: string, groupId: string, copy: DraftCopy): boolean {
  try {
    window.localStorage.setItem(copyKey(userId, groupId), JSON.stringify(copy));
    return true;
  } catch {
    return false;
  }
}

export function clearDraftCopy(userId: string, groupId: string) {
  try {
    window.localStorage.removeItem(copyKey(userId, groupId));
  } catch {
    // Nothing could have been stored.
  }
}

function draftCopyKeys(userId: string): string[] {
  try {
    return Object.keys(window.localStorage).filter((key) => key.startsWith(`${prefix}:${userId}:`));
  } catch {
    return [];
  }
}

export function hasDraftCopies(userId: string): boolean {
  return draftCopyKeys(userId).length > 0;
}

export function clearDraftCopies(userId: string) {
  for (const key of draftCopyKeys(userId)) window.localStorage.removeItem(key);
}

export type OpenedDraft = {
  body: string;
  // Set when the text comes from the copy instead of the saved draft.
  restoredAt?: number;
  // Set when the draft was saved elsewhere after the copy was made. The writer has to choose.
  conflict?: DraftCopy;
};

export function openDraft(copy: DraftCopy | null, savedBody: string): OpenedDraft {
  if (!copy || copy.body === savedBody) return { body: savedBody };
  if (savedBody && copy.baseBody !== savedBody) return { body: savedBody, conflict: copy };
  return { body: copy.body, restoredAt: copy.savedAt };
}
