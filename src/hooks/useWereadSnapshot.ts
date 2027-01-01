import { useEffect, useState } from 'react';
import type { WereadSnapshot } from '../types';
import { getItem, supabase } from '../lib/storage';

const STORAGE_KEY = 'doris_weread_snapshot';

function parseSnapshot(raw: string | null): WereadSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as WereadSnapshot;
    if (!parsed || parsed.schemaVersion !== 1) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 读取微信读书完整快照：先用本地缓存，再从 Supabase 拉最新一份。 */
export function useWereadSnapshot(): { snapshot: WereadSnapshot | null; loading: boolean } {
  const [snapshot, setSnapshot] = useState<WereadSnapshot | null>(() => parseSnapshot(getItem(STORAGE_KEY)));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const local = parseSnapshot(getItem(STORAGE_KEY));
      if (local && !cancelled) setSnapshot(local);
      if (!supabase) {
        if (!cancelled) setLoading(false);
        return;
      }
      try {
        const { data, error } = await supabase
          .from('app_data')
          .select('value')
          .eq('key', STORAGE_KEY)
          .maybeSingle();
        if (!error && data?.value) {
          const parsed = parseSnapshot(typeof data.value === 'string' ? data.value : JSON.stringify(data.value));
          if (parsed && !cancelled) {
            setSnapshot(parsed);
            try {
              localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
            } catch {
              /* ignore quota errors */
            }
          }
        }
      } catch (e) {
        console.warn('读取微信读书快照失败', e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  return { snapshot, loading };
}
