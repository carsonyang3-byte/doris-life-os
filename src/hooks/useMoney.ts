import { useState, useCallback } from 'react';
import type { MoneyRecord } from '../types';
import { getItem, setItem } from '../lib/storage';

const STORAGE_KEY = 'life-os-money';

function loadRecords(): MoneyRecord[] {
  try {
    return JSON.parse(getItem(STORAGE_KEY) || '[]');
  } catch {
    return [];
  }
}

function saveRecords(records: MoneyRecord[]) {
  setItem(STORAGE_KEY, JSON.stringify(records));
}

export function useMoney() {
  const [records, setRecords] = useState<MoneyRecord[]>(() => loadRecords());

  const addRecord = useCallback((record: Omit<MoneyRecord, 'id'>) => {
    const newRecord: MoneyRecord = { ...record, id: Date.now() };
    const updated = [newRecord, ...loadRecords()];
    saveRecords(updated);
    setRecords(updated);
  }, []);

  const clearRecords = useCallback(() => {
    saveRecords([]);
    setRecords([]);
  }, []);

  const deleteRecord = useCallback((id: number) => {
    const updated = loadRecords().filter(r => r.id !== id);
    saveRecords(updated);
    setRecords(updated);
  }, []);

  const removeDemoData = useCallback(() => {
    // 移除所有看起来像演示数据的记录
    const allRecords = loadRecords();
    const now = Date.now();
    const oneWeekAgo = now - 7 * 24 * 60 * 60 * 1000;
    
    // 演示数据通常有特定的模式：id较小，且记录数量多
    // 保留用户手动添加的记录（id较大）和最近一周的记录
    const realRecords = allRecords.filter(record => {
      // 如果记录是最近一周内添加的，保留
      if (record.id > oneWeekAgo) return true;
      
      // 如果记录日期是最近一周的，保留
      const recordDate = new Date(record.date).getTime();
      if (recordDate > oneWeekAgo) return true;
      
      // 否则很可能是旧的演示数据
      return false;
    });
    
    saveRecords(realRecords);
    setRecords(realRecords);
  }, []);

  const getWeeklyData = useCallback(() => {
    const all = loadRecords();
    const today = new Date();
    const weeks: { label: string; income: number; expense: number; net: number }[] = [];
    for (let w = 3; w >= 0; w--) {
      const weekEnd = new Date(today);
      weekEnd.setDate(today.getDate() - w * 7);
      const weekStart = new Date(weekEnd);
      weekStart.setDate(weekEnd.getDate() - 6);
      const weekRecords = all.filter((r) => {
        const d = new Date(r.date);
        return d >= weekStart && d <= weekEnd;
      });
      const income = weekRecords.filter((r) => r.type === 'income').reduce((s, r) => s + r.amount, 0);
      const expense = weekRecords.filter((r) => r.type === 'expense').reduce((s, r) => s + r.amount, 0);
      weeks.push({
        label: `${weekStart.getMonth() + 1}/${weekStart.getDate()}`,
        income,
        expense,
        net: income - expense,
      });
    }
    return weeks;
  }, []);

  return { records, addRecord, clearRecords, deleteRecord, removeDemoData, getWeeklyData };
}
