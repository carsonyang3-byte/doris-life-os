import { useMemo } from 'react';
import type { WereadSnapshot } from '../types';
import { getItem } from '../lib/storage';

const STORAGE_KEY = 'doris_weread_snapshot';

/** 读取 GitHub Actions 同步下来的微信读书完整快照。当前阅读页尚未改版，此 hook 先把数据准备好。 */
export function useWereadSnapshot(): WereadSnapshot | null {
  return useMemo(() => {
    try {
      const raw = getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as WereadSnapshot;
      if (!parsed || parsed.schemaVersion !== 1) return null;
      return parsed;
    } catch {
      return null;
    }
  }, []);
}
