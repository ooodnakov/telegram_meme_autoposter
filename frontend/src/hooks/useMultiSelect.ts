import { useCallback, useEffect, useMemo, useRef, useState } from "react";

function isEditableOrDialogActive(target: EventTarget | null): boolean {
  if (typeof document !== "undefined") {
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
      return true;
    }
  }
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName;
  if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT") {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return Boolean(
    target.closest('[contenteditable="true"], [role="textbox"], [role="combobox"]'),
  );
}

export interface MultiSelectResult<T> {
  selectedKeys: ReadonlySet<string>;
  selectedItems: T[];
  selectedCount: number;
  selectionMode: boolean;
  allSelected: boolean;
  isSelected: (key: string) => boolean;
  toggleSelect: (key: string, shiftKey?: boolean) => void;
  toggleSelectionMode: () => void;
  selectAll: () => void;
  toggleSelectAll: () => void;
  clearSelection: () => void;
}

export function useMultiSelect<T>(
  items: ReadonlyArray<T>,
  getKey: (item: T) => string,
  options?: { handleEscape?: boolean },
): MultiSelectResult<T> {
  const handleEscape = options?.handleEscape ?? true;
  const [rawSelectedKeys, setRawSelectedKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [explicitSelectionMode, setExplicitSelectionMode] = useState(false);
  const anchorKeyRef = useRef<string | null>(null);

  const itemKeys = useMemo(() => items.map(getKey), [items, getKey]);
  const itemKeySet = useMemo(() => new Set(itemKeys), [itemKeys]);

  // Intersect with currently visible items so optimistic removals / page switches never leave stale selections.
  const selectedKeys = useMemo(() => {
    if (rawSelectedKeys.size === 0) {
      return rawSelectedKeys;
    }
    const visibleSelected = new Set<string>();
    for (const key of rawSelectedKeys) {
      if (itemKeySet.has(key)) {
        visibleSelected.add(key);
      }
    }
    return visibleSelected;
  }, [rawSelectedKeys, itemKeySet]);

  const selectedItems = useMemo(
    () => items.filter((item) => selectedKeys.has(getKey(item))),
    [items, selectedKeys, getKey],
  );

  const selectedCount = selectedKeys.size;
  const selectionMode = explicitSelectionMode || selectedCount > 0;
  const allSelected = items.length > 0 && selectedCount === items.length;

  const clearSelection = useCallback(() => {
    setRawSelectedKeys(new Set());
    setExplicitSelectionMode(false);
    anchorKeyRef.current = null;
  }, []);

  const toggleSelect = useCallback(
    (key: string, shiftKey = false) => {
      if (!itemKeySet.has(key)) {
        return;
      }

      const previousAnchor = anchorKeyRef.current;
      anchorKeyRef.current = key;

      setRawSelectedKeys((prev) => {
        const next = new Set<string>();
        for (const existing of prev) {
          if (itemKeySet.has(existing)) {
            next.add(existing);
          }
        }

        if (shiftKey && previousAnchor && itemKeySet.has(previousAnchor)) {
          const anchorIdx = itemKeys.indexOf(previousAnchor);
          const targetIdx = itemKeys.indexOf(key);
          if (anchorIdx !== -1 && targetIdx !== -1) {
            const start = Math.min(anchorIdx, targetIdx);
            const end = Math.max(anchorIdx, targetIdx);
            for (let i = start; i <= end; i += 1) {
              next.add(itemKeys[i]);
            }
          } else {
            next.add(key);
          }
        } else if (next.has(key)) {
          next.delete(key);
        } else {
          next.add(key);
        }

        return next;
      });
    },
    [itemKeys, itemKeySet],
  );

  const toggleSelectionMode = useCallback(() => {
    if (selectionMode) {
      clearSelection();
    } else {
      setExplicitSelectionMode(true);
    }
  }, [clearSelection, selectionMode]);

  const selectAll = useCallback(() => {
    setRawSelectedKeys(new Set(itemKeys));
    setExplicitSelectionMode(itemKeys.length > 0);
  }, [itemKeys]);

  const toggleSelectAll = useCallback(() => {
    if (allSelected) {
      clearSelection();
    } else {
      selectAll();
    }
  }, [allSelected, clearSelection, selectAll]);

  const isSelected = useCallback(
    (key: string) => selectedKeys.has(key),
    [selectedKeys],
  );

  useEffect(() => {
    if (!handleEscape || !selectionMode) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isEditableOrDialogActive(event.target)) {
        return;
      }
      event.preventDefault();
      clearSelection();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [clearSelection, handleEscape, selectionMode]);

  return {
    selectedKeys,
    selectedItems,
    selectedCount,
    selectionMode,
    allSelected,
    isSelected,
    toggleSelect,
    toggleSelectionMode,
    selectAll,
    toggleSelectAll,
    clearSelection,
  };
}
